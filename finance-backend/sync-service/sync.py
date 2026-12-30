import datetime
import json
import logging
import traceback

from plaid.exceptions import ApiException
from plaid.model.accounts_get_request import AccountsGetRequest
from plaid.model.transactions_sync_request import TransactionsSyncRequest
from plaid.model.transactions_sync_request_options import TransactionsSyncRequestOptions

import vault
from categorizer import apply_learned, fill_txn_tags, load_guess_context
from credit_detector import detect_credit_usage
from plaid_client import fetch_institution_metadata, get_plaid_for_item
from supabase_client import get_supabase, now_iso
from transfers import detect_transfers, unlink_groups

logger = logging.getLogger('sync')

STATS_KEYS = (
    'transactions_added', 'transactions_modified',
    'transactions_removed', 'accounts_updated',
)
BALANCE_FRESH_SECONDS = 6 * 3600   # F16: skip accounts_get when balances are younger than this
LOCK_STALE_MINUTES = 15            # F7: matches the migration comment


def _new_stats() -> dict:
    return {k: 0 for k in STATS_KEYS}


# ── Plaid-owned columns (single source of truth) ─────────────────────
# The columns the sync pipeline owns on a transactions row and may overwrite
# freely; everything else (category_id, notes, hidden, exclude_from_totals,
# transfer_*, tags, splits) is user-owned and must never be written by sync
# or the reconciler. The added path, the modified path, and reconcile.py all
# consume this projection — one truth, no field-list drift.
PLAID_OWNED = ('date', 'authorized_date', 'amount', 'merchant_name',
               'description', 'plaid_category', 'plaid_category_detail',
               'pending', 'merchant_city', 'merchant_region', 'merchant_country',
               'merchant_postal_code', 'merchant_store_number', 'merchant_lat',
               'merchant_lon', 'iso_currency_code', 'original_description')


def plaid_txn_fields(txn: dict) -> dict:
    """A Plaid transaction projected onto the PLAID_OWNED columns, in DB
    representation."""
    pfc = txn.get('personal_finance_category') or {}
    loc = txn.get('location') or {}
    return {
        'date': str(txn['date']),
        'authorized_date': str(txn['authorized_date']) if txn.get('authorized_date') else None,
        'amount': float(txn['amount']),
        'merchant_name': txn.get('merchant_name'),
        'description': txn.get('name'),
        'plaid_category': pfc.get('primary'),
        'plaid_category_detail': pfc.get('detailed'),
        'pending': txn['pending'],
        # Merchant location (Plaid `location`); each field is independently
        # optional — Plaid populates whatever it resolved for the merchant.
        'merchant_city': loc.get('city'),
        'merchant_region': loc.get('region'),
        'merchant_country': loc.get('country'),
        'merchant_postal_code': loc.get('postal_code'),
        'merchant_store_number': loc.get('store_number'),
        'merchant_lat': loc.get('lat'),
        'merchant_lon': loc.get('lon'),
        # Settlement currency. Prefer the ISO code; fall back to the
        # unofficial code Plaid uses for crypto / non-ISO currencies.
        'iso_currency_code': txn.get('iso_currency_code') or txn.get('unofficial_currency_code'),
        # Raw bank statement text (Simplifi's "statement name"); requested via
        # include_original_description on every sync call.
        'original_description': txn.get('original_description'),
    }


def txn_sync_request(access_token, cursor=None) -> TransactionsSyncRequest:
    # Don't pass the cursor kwarg at all on a fresh start — the SDK treats
    # absent vs None differently.
    options = TransactionsSyncRequestOptions(include_original_description=True)
    if cursor:
        return TransactionsSyncRequest(access_token=access_token,
                                       cursor=cursor, count=500, options=options)
    return TransactionsSyncRequest(access_token=access_token, count=500, options=options)


def _fill_user_owned_defaults(rows: list) -> list:
    """Fill user-owned NOT NULL columns on brand-new transaction rows before the
    batch upsert.

    `is_reimbursement` is user-owned and NOT NULL (default false); the
    categorizer only ever sets it to True, leaving the key absent otherwise. An
    explicit None must never reach the insert — one 23502 (null in NOT NULL)
    fails the *whole* batch upsert, which stalls a fresh item's initial
    sync/backfill (see rudra's Bilt item, POC). Coalesce defensively so no
    upstream path can reintroduce that crash."""
    for r in rows:
        if r.get('is_reimbursement') is None:
            r['is_reimbursement'] = False
    return rows


def _upsert_new_transactions(supabase, rows: list, item_id, user_id) -> int:
    """Keep successful inserts, but fail the page if any row is rejected.
    Replaying the same page is safe because conflicts preserve user edits."""
    if not rows:
        return 0
    try:
        supabase.table('transactions').upsert(
            rows,
            on_conflict='plaid_transaction_id',
            ignore_duplicates=True,
        ).execute()
        return len(rows)
    except Exception as exc:
        if getattr(exc, 'code', None) in ('PGRST204', '42703'):
            raise
        logger.warning('batch transaction upsert failed; retrying row by row',
                       extra={'item_id': item_id, 'user_id': user_id, 'rows': len(rows)},
                       exc_info=True)
    written = 0
    for row in rows:
        try:
            supabase.table('transactions').upsert(
                [row],
                on_conflict='plaid_transaction_id',
                ignore_duplicates=True,
            ).execute()
            written += 1
        except Exception:
            if 'need_want' in row or 'spend_pattern' in row:
                # Pre-migration DB (tag columns don't exist yet): retry bare so
                # one missing column can't stall the item's sync.
                bare = {k: v for k, v in row.items()
                        if k not in ('need_want', 'spend_pattern')}
                try:
                    supabase.table('transactions').upsert(
                        [bare],
                        on_conflict='plaid_transaction_id',
                        ignore_duplicates=True,
                    ).execute()
                    written += 1
                    continue
                except Exception:
                    pass
            logger.exception('transaction row rejected by the database; retaining page cursor',
                             extra={'item_id': item_id, 'user_id': user_id,
                                    'plaid_transaction_id': row.get('plaid_transaction_id'),
                                    'account_id': row.get('account_id')})
    if written != len(rows):
        raise RuntimeError(f'{len(rows) - written} transaction rows rejected; cursor retained')
    return written


def _report_issue(db, item, issue):
    # Health reporting must not break the sync if migration rollout is delayed.
    try:
        db.table('plaid_items').update({'sync_issue': issue}).eq('id', item['id']).execute()
    except Exception:
        logger.warning('Could not record bank health', extra={'item_id': item['id']})


def _failure_action(exc):
    if isinstance(exc, ApiException):
        try:
            body = json.loads(exc.body or '{}')
        except (ValueError, TypeError):
            return 'retry'
        if isinstance(body, dict) and body.get('error_code') in {
            'ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT', 'ACCESS_NOT_GRANTED',
        }:
            return 'reconnect'
    return 'retry'


def _is_product_not_ready(exc: Exception) -> bool:
    """True if a Plaid call failed with PRODUCT_NOT_READY — the item exists but
    Plaid hasn't finished preparing its transactions yet. Expected right after
    linking (and on an immediate backfill); a later manual refresh retries
    the sync once Plaid is ready, so this is a soft skip, not an error."""
    if not isinstance(exc, ApiException):
        return False
    body = exc.body or '{}'
    try:
        parsed = json.loads(body)
    except (ValueError, TypeError):
        return False
    # A well-formed but non-object body (JSON string/array) has no error_code.
    return isinstance(parsed, dict) and parsed.get('error_code') == 'PRODUCT_NOT_READY'


def amounts_equal(a, b) -> bool:
    """Compare in cents: the DB column is decimal(12,2) while Plaid amounts are
    raw floats that can carry sub-cent precision (FX, pro-rated) — raw float
    equality against the rounded stored value never converges."""
    return round(float(a) * 100) == round(float(b) * 100)


# ── sync_log helpers (F13) ──────────────────────────────
def _log_start(supabase, user_id=None) -> str:
    row = {'status': 'running'}
    if user_id:
        row['user_id'] = user_id   # a global (all-users) run leaves it null
    return supabase.table('sync_log').insert(row).execute().data[0]['id']


def _log_end(supabase, log_id, status, stats=None, error=None):
    supabase.table('sync_log').update({
        'finished_at': now_iso(),
        'status': status,
        **(stats or {}),
        **({'error_message': error} if error else {}),
    }).eq('id', log_id).execute()


# ── per-item lock (F7) ───────────────────────────────────────────────
def _acquire_item_lock(supabase, item_id) -> bool:
    """Claim the item via a conditional update; skip if another sync holds it.
    ponytail: flag + 15-min stale timeout, not pg_advisory_lock — advisory locks
    leak across PostgREST's pooled connections. Timeout frees a crashed sync."""
    stale = (datetime.datetime.now(datetime.UTC)
             - datetime.timedelta(minutes=LOCK_STALE_MINUTES)).isoformat()
    res = supabase.table('plaid_items').update({
        'is_syncing': True, 'sync_started_at': now_iso(),
    }).eq('id', item_id).or_(f'is_syncing.eq.false,sync_started_at.lt.{stale}').execute()
    return len(res.data) == 1


def _release_item_lock(supabase, item_id):
    supabase.table('plaid_items').update({'is_syncing': False}).eq('id', item_id).execute()


def _is_demo_item(item: dict) -> bool:
    """Seeded demo items (seed_demo_user.py: plaid_item_id 'demo-…') carry a
    fake access token and exist only to showcase data — never call Plaid for
    them, and don't count them as sync failures."""
    return (item.get('plaid_item_id') or '').startswith('demo-')


def _balances_stale(item: dict) -> bool:
    last = item.get('last_synced_at')
    if not last:
        return True
    try:
        last_dt = datetime.datetime.fromisoformat(last.replace('Z', '+00:00'))
    except ValueError:
        return True
    if last_dt.tzinfo is None:
        last_dt = last_dt.replace(tzinfo=datetime.UTC)
    age = datetime.datetime.now(datetime.UTC) - last_dt
    return age.total_seconds() > BALANCE_FRESH_SECONDS


def _finalize_user(supabase, user_id, full) -> dict:
    """Post-sync per-user aggregates: link transfers, materialize recurring
    contributions, and auto-detect card statement credits.

    Returns {'categorized', 'credits_detected'} aggregates so callers can
    surface them in the refresh summary. A caller-provided mock may return
    something else (or None) — run_sync guards with isinstance."""
    stats = {'categorized': 0, 'credits_detected': 0}
    detect_transfers(supabase, user_id, full=full)
    materialize_recurring_contributions(supabase, user_id)
    # Credit auto-detection rides along on every sync, so a freshly posted
    # statement credit is marked used without a separate pass.
    # It must never break the sync pipeline: failures are logged, not raised.
    try:
        credit_stats = detect_credit_usage(supabase, user_id) or {}
        stats['credits_detected'] = int(credit_stats.get('detected', 0))
    except Exception:
        logger.exception('credit auto-detection failed', extra={'user_id': user_id})
    # AI categorization rides along too: rules already ran at ingestion, so
    # this only classifies what rules/memory couldn't. Same never-break-sync
    # contract — failures are logged and counted, never raised.
    try:
        from ai_categorize.pipeline import run_ai_categorization
        ai_stats = run_ai_categorization(supabase, user_id) or {}
        stats['categorized'] = (int(ai_stats.get('ai_applied', 0))
                                + int(ai_stats.get('from_cache', 0))
                                + int(ai_stats.get('rules_applied', 0)))
    except Exception:
        logger.exception('ai categorization failed', extra={'user_id': user_id})
    try:
        from bonus_monitor import monitor
        monitor(supabase, user_id)
    except Exception:
        logger.exception('Bonus monitoring failed', extra={'user_id': user_id})
    return stats


def _ensure_institution_branding(plaid, supabase, item):
    """Self-heal missing Plaid branding (logo/color/url) on existing items —
    covers items linked before branding shipped and link-time fetch failures.
    ponytail: institutions with no metadata at all re-fetch every sync (the
    best-effort {} result leaves no marker); any stored url/logo stops it."""
    if item.get('institution_logo') or item.get('institution_url') \
            or not item.get('institution_id'):
        return
    meta = fetch_institution_metadata(plaid, item['institution_id'])
    if meta:
        supabase.table('plaid_items').update(meta).eq('id', item['id']).execute()
        logger.info('backfilled institution branding',
                    extra={'institution': item.get('institution_name')})


def run_sync(user_id: str = None, *, item_ids=None, defer_log=False):
    """Full sync. user_id=None syncs every user's items; a user_id
    (app-triggered manual refresh) syncs only that user's items.

    Returns a result dict with the STATS_KEYS totals plus 'items_synced',
    'items_skipped' (PRODUCT_NOT_READY soft skips — Plaid still preparing the
    item's history, retried on the next manual refresh), 'items_failed',
    'categorized' and 'credits_detected' aggregates."""
    supabase = get_supabase()

    log_id = _log_start(supabase, user_id)
    stats = _new_stats()
    result = {**stats, 'items_synced': 0, 'items_skipped': 0, 'items_failed': 0,
              'categorized': 0, 'credits_detected': 0}

    try:
        q = supabase.table('plaid_items').select('*').eq('is_active', True)
        if user_id:
            q = q.eq('user_id', user_id)
        items = q.execute().data
        if item_ids is not None:
            items = [item for item in items if item["id"] in item_ids]

        # One bad credential set (e.g. a user's trial account got closed) must
        # not take down everyone else's sync — isolate failures per item.
        item_errors = []
        ctx_by_user = {}
        for item in items:
            uid = item['user_id']
            if _is_demo_item(item):
                logger.info('skipping demo item (fake token, showcase data)', extra={
                    'institution': item['institution_name'],
                    'plaid_item_id': item['plaid_item_id'], 'user_id': uid,
                })
                continue
            if uid not in ctx_by_user:
                ctx_by_user[uid] = load_guess_context(uid)
            logger.info('syncing item', extra={
                'institution': item['institution_name'], 'user_id': uid,
            })
            try:
                plaid = get_plaid_for_item(supabase, item)
                _ensure_institution_branding(plaid, supabase, item)
                outcome = sync_item(plaid, supabase, item, ctx_by_user[uid], stats, uid, refresh_balances=True)
                if outcome in ('skipped_not_ready', 'busy', 'missing_account'):
                    result['items_skipped'] += 1
                else:
                    result['items_synced'] += 1
            except Exception as exc:
                _report_issue(supabase, item, _failure_action(exc))
                err = traceback.format_exc()
                item_errors.append(f"{item.get('institution_name')} ({item.get('plaid_item_id')}):\n{err}")
                logger.exception('item sync failed', extra={
                    'institution': item.get('institution_name'),
                    'plaid_item_id': item.get('plaid_item_id'), 'user_id': uid,
                })
        result['items_failed'] = len(item_errors)

        # Per-user aggregates (net worth mixes users if computed globally).
        # Transfers detect per-user, after every item synced, so a pair whose
        # legs live at two institutions (checking at Chase, card at Amex) links.
        # A first-ever item sync (no cursor) ingests full history, so detection
        # must scan full history too, not just the incremental lookback.
        first_history = {i['user_id'] for i in items
                         if not i.get('cursor') or i.get('backfill_requested')}
        if user_id:
            user_ids = {user_id}
        else:
            # Sweep over every user with Plaid items, PLUS users whose only
            # data is manual: a recurring contribution must materialize on
            # schedule even when the user has no Plaid item to drive a sync, so
            # the item-derived set alone skipped manual-only users entirely.
            # Union in the owners of active recurring flows (service role → all
            # users; RLS is bypassed).
            user_ids = {i['user_id'] for i in items}
            manual_flow_users = supabase.table('recurring_contributions') \
                .select('user_id') \
                .eq('is_active', True) \
                .execute().data
            user_ids |= {r['user_id'] for r in manual_flow_users}
        for uid in user_ids:
            finalize_stats = _finalize_user(supabase, uid, full=uid in first_history) or {}
            # Tests (and reconcile.py) may substitute _finalize_user with a
            # stub returning something else — only fold dict stats in.
            if isinstance(finalize_stats, dict):
                result['categorized'] += int(finalize_stats.get('categorized', 0))
                result['credits_detected'] += int(finalize_stats.get('credits_detected', 0))

        # Copy the counter totals into the result (sync_log rows take STATS_KEYS only).
        for k in STATS_KEYS:
            result[k] = stats[k]

        if item_errors:
            _log_end(supabase, log_id, 'error', stats, error='\n\n'.join(item_errors))
            logger.warning('sync finished with failed items',
                           extra={'failed_items': len(item_errors), **stats})
        elif defer_log:
            # Do not let clients polling after a timeout see premature success.
            result['_log_id'] = log_id
        else:
            _log_end(supabase, log_id, 'success', stats)
            logger.info('sync complete', extra=stats)

    except Exception:
        result['items_failed'] = max(1, result['items_failed'])
        error_msg = traceback.format_exc()
        logger.exception('sync run failed', extra={'user_id': user_id})
        _log_end(supabase, log_id, 'error', error=error_msg)
    return result


def sync_item(plaid, supabase, item: dict, ctx: dict, stats: dict, user_id: str, refresh_balances: bool = True):
    item_id = item['id']
    if not _acquire_item_lock(supabase, item_id):
        logger.info('skipping item, sync already in progress',
                    extra={'institution': item.get('institution_name')})
        return 'busy'
    try:
        # Re-read cursor under the lock: another sync may have advanced it
        # between our select and acquiring the lock.
        fresh = supabase.table('plaid_items') \
            .select('cursor, last_synced_at, backfill_requested, is_active') \
            .eq('id', item_id).single().execute().data
        item = {**item, **fresh}
        if item.get('is_active') is False:
            return 'busy'

        # If a backfill was requested (POST /backfill/{item_id}) while another
        # sync held the lock, that sync may have saved a cursor after the
        # backfill cleared it. Honour the flag: reset cursor to None so this
        # run fetches full history, then clear the flag atomically.
        if item.get('backfill_requested'):
            item['cursor'] = None
            supabase.table('plaid_items').update({
                'cursor': None,
                'backfill_requested': False,
            }).eq('id', item_id).execute()

        outcome = _sync_item_locked(plaid, supabase, item, ctx, stats, user_id, refresh_balances)
        _report_issue(supabase, item, outcome)
        return outcome
    except ApiException as exc:
        # A just-linked (or just-backfilled) item whose history Plaid hasn't
        # finished preparing. Not a failure: skip quietly and let a later
        # manual refresh re-drive the sync when Plaid is ready, so we don't
        # log an error or fire a spurious sync_failed alert. Return a sentinel
        # so callers don't count the skip as a completed sync.
        if _is_product_not_ready(exc):
            logger.info('item not ready yet (Plaid still preparing history); '
                        'the next manual refresh retries',
                        extra={'institution': item.get('institution_name'),
                               'item_id': item_id})
            _report_issue(supabase, item, 'preparing')
            return 'skipped_not_ready'
        raise
    finally:
        _release_item_lock(supabase, item_id)


def _posting_candidate(old, new):
    def normalize(value):
        return ' '.join((value or '').casefold().split())

    merchant = normalize(old.get('merchant_name') or old.get('description'))
    if not merchant or merchant != normalize(new.get('merchant_name') or new.get('name')):
        return False
    if not amounts_equal(old['amount'], new['amount']) or not old.get('date'):
        return False
    currency = new.get('iso_currency_code') or new.get('unofficial_currency_code')
    if currency != old.get('iso_currency_code'):
        return False
    date = datetime.date.fromisoformat
    return 0 <= (date(str(new['date'])) - date(str(old['date']))).days <= 3


def is_local_transaction_id(pid: str) -> bool:
    """Manual, CSV and legacy Simplifi IDs are outside the bank snapshot."""
    return pid.startswith(('manual:', 'csv:', 'simplifi-', 'relink:'))


def promote_postings(db, accounts, incoming, removed, pending):
    """Promote in place. Explicit references reserve their matches before
    considering unique, same-account replacements for removed authorizations."""
    from collections import Counter
    pending = {pid: row for pid, row in pending.items() if not is_local_transaction_id(pid)}
    posted = {pid: t for pid, t in incoming.items()
              if not t['pending'] and t['account_id'] in accounts and pid not in removed}
    choices = {}
    for pid, txn in posted.items():
        ref = txn.get('pending_transaction_id')
        if ref in pending and pending[ref]['account_id'] == accounts[txn['account_id']]:
            choices[pid] = [ref]
    reserved = {refs[0] for refs in choices.values()}
    pool = (removed & pending.keys()) - reserved
    for pid, txn in posted.items():
        if not pool or txn.get('pending_transaction_id'):
            continue
        choices[pid] = [ref for ref in pool
                        if pending[ref]['account_id'] == accounts[txn['account_id']]
                        and _posting_candidate(pending[ref], txn)]
    uses = Counter(ref for refs in choices.values() for ref in refs)
    promoted, review, ambiguous = {}, set(), set()
    for pid, refs in choices.items():
        if not refs:
            continue
        if len(refs) != 1 or uses[refs[0]] != 1:
            ambiguous.update(refs)
            review.add(pid)
            continue
        ref = refs[0]
        old = pending[ref]
        txn = posted[pid]
        fields = plaid_txn_fields(txn)
        if not amounts_equal(old['amount'], txn['amount']):
            if old.get('transfer_kind') == 'auto':
                unlink_groups(db, [old['transfer_group_id']])
            if not old.get('user_flag') and db.table('transaction_splits').select('id').eq(
                    'transaction_id', old['id']).limit(1).execute().data:
                fields.update(user_flag='YELLOW', user_flag_note='Posted amount changed. Review splits.')
        result = db.table('transactions').update({
            **fields, 'plaid_transaction_id': pid, 'updated_at': now_iso(),
        }).eq('account_id', old['account_id']).eq('plaid_transaction_id', ref).eq(
            'pending', True).execute()
        if not result.data:
            raise RuntimeError('Pending transaction changed during sync')
        promoted[pid] = ref
    # Retain ambiguous originals (including splits and notes) outside totals.
    if ambiguous:
        def retire(fields):
            db.table('transactions').update(fields).in_(
                'plaid_transaction_id', list(ambiguous)).eq('pending', True).execute()

        flags = {'hidden': True, 'exclude_from_totals': True}
        try:
            retire({**flags, 'pending_retired': True})
        except Exception as exc:
            if getattr(exc, 'code', None) not in ('42703', 'PGRST204'):
                raise
            logger.warning('pending_retired missing during schema rollout')
            retire(flags)
    return promoted, review, ambiguous


def posting_flags(pid, review):
    if pid in review:
        return {'user_flag': 'YELLOW', 'user_flag_note': 'Multiple possible pending matches. Review this payment.'}
    return {'user_flag': None, 'user_flag_note': None} if review else {}


def _sync_item_locked(plaid, supabase, item, ctx, stats, user_id, refresh_balances):
    access_token = vault.decrypt(item['access_token'])   # legacy plaintext passes through
    item_id = item['id']

    # ── Accounts & balances ──────────────────────────────────────────
    # F16: with fresh balances, skip the Plaid accounts_get + balance rewrite
    # and just load the id map from the DB.
    if refresh_balances:
        acct_map, acct_types = _refresh_accounts_and_balances(plaid, supabase, access_token, item_id, user_id, stats)
    else:
        acct_map, acct_types = _load_account_map(supabase, item_id)

    # ── Transactions (cursor-based, incremental) ──────────────────────
    cursor = item.get('cursor') or None  # None = full history on first run
    # Plaid can put a removal on an earlier page than its replacement.
    pages = []
    while True:
        page = plaid.transactions_sync(txn_sync_request(access_token, cursor)).to_dict()
        pages.append(page)
        cursor = page['next_cursor']
        if not page['has_more']:
            break

    incoming = {t['transaction_id']: t for page in pages for t in page.get('added', [])}
    removed = {t['transaction_id'] for page in pages for t in page.get('removed', [])
               if not is_local_transaction_id(t['transaction_id'])}
    review = set()
    promoted = {}
    if acct_map and incoming and (removed or any(t.get('pending_transaction_id') for t in incoming.values())):
        pending = {}
        start = 0
        while True:
            # Select the full row so this also works before pending_retired
            # exists. Retired holds cannot be candidates for another posting.
            rows = (supabase.table('transactions').select('*')
                    .in_('account_id', list(acct_map.values())).eq('pending', True)
                    .order('id').range(start, start + 499).execute().data)
            pending.update((r['plaid_transaction_id'], r) for r in rows
                           if not r.get('pending_retired'))
            if len(rows) < 500:
                break
            start += len(rows)
        if pending:
            # Exact posted IDs win on a cursor reset or retry.
            ids = list(incoming)
            for i in range(0, len(ids), 80):
                for row in supabase.table('transactions').select('plaid_transaction_id').in_(
                        'plaid_transaction_id', ids[i:i+80]).execute().data:
                    incoming.pop(row['plaid_transaction_id'], None)
            promoted, review, ambiguous = promote_postings(supabase, acct_map, incoming, removed, pending)
            stats['transactions_modified'] += len(promoted)
            removed.difference_update(promoted.values(), ambiguous)

    missing_account = False
    for response in pages:
        # Added — resolve account_id from the in-memory map (F1), no per-txn query.
        new_txns = []
        # One accounts_get refreshes every account. Bound retries to one per
        # page so a missing account cannot cause hundreds of balance rewrites.
        refreshed_for_miss = False
        for txn in response.get('added', []):
            if txn['transaction_id'] in promoted:
                continue
            acct_uuid = acct_map.get(txn['account_id'])
            if acct_uuid is None and not refreshed_for_miss:
                refreshed_for_miss = True
                # A brand-new account appeared in transactions but not the map
                # (skipped accounts_get, or created since). Refresh once.
                acct_map, acct_types = _refresh_accounts_and_balances(plaid, supabase, access_token, item_id, user_id, stats)
                acct_uuid = acct_map.get(txn['account_id'])
            if acct_uuid is None:
                # Still unknown after a refresh: Plaid streamed a transaction for
                # an account /accounts/get does not return (seen with newly
                # issued products, e.g. a Wealthsimple credit card). A bare
                # KeyError here used to abort the whole item — every other
                # account's rows on this page were dropped and the cursor never
                # advanced, so the item re-failed on every run. Skip the row and
                # keep going; reconcile.py re-offers it once the account exists.
                missing_account = True
                logger.warning('transaction references an account Plaid did not '
                               'return from accounts_get; skipping row',
                               extra={'item_id': item_id, 'user_id': user_id,
                                      'plaid_account_id': txn['account_id'],
                                      'plaid_transaction_id': txn['transaction_id']})
                continue
            new_txns.append({
                'user_id': user_id,
                'plaid_transaction_id': txn['transaction_id'],
                'account_id': acct_uuid,
                'category_id': None,
                'is_reimbursement': False,
                **posting_flags(txn['transaction_id'], review),
                **plaid_txn_fields(txn),
            })

        # Rows categorized here never enter the Jev pipeline (it only fetches
        # category_id IS NULL), so fill need_want/spend_pattern now — the
        # pipeline refreshes tags when it later recategorizes a row.
        new_txns = _fill_user_owned_defaults(
            fill_txn_tags(apply_learned(new_txns, ctx, acct_types), ctx))

        if new_txns:
            # DO NOTHING on conflict: an added event can replay over an existing
            # row (crash-replay of a page, or a row reconcile.py healed ahead of
            # the cursor) — merge semantics would reset category_id and clobber
            # user edits. Pending replacements were handled above.
            stats['transactions_added'] += _upsert_new_transactions(
                supabase, new_txns, item_id, user_id)

        # Modified (don't overwrite user's category).
        # ponytail: per-row UPDATE — each row has distinct values; batch only if
        # a bank ever streams large modified sets.
        modified = [t for t in response.get('modified', [])
                    if not is_local_transaction_id(t['transaction_id'])]
        # An amount change breaks an auto-detected pair's net-zero invariant —
        # unlink so this run's detect pass re-evaluates. Manual links are the
        # user's assertion; leave them alone. One batched pre-read, not per-row.
        if modified:
            prev_by_id = {r['plaid_transaction_id']: r for r in supabase
                          .table('transactions')
                          .select('id, plaid_transaction_id, amount, transfer_group_id, transfer_kind')
                          .in_('plaid_transaction_id', [t['transaction_id'] for t in modified])
                          .execute().data}
            amount_changed = [p for t in modified
                              if (p := prev_by_id.get(t['transaction_id']))
                              and not amounts_equal(p['amount'], t['amount'])]
            broken = [p['transfer_group_id'] for p in amount_changed
                      if p.get('transfer_kind') == 'auto']
            unlink_groups(supabase, broken)
        for txn in modified:
            supabase.table('transactions').update({
                **plaid_txn_fields(txn),
                'updated_at': now_iso(),
            }).eq('plaid_transaction_id', txn['transaction_id']).execute()
            stats['transactions_modified'] += 1

        # Removed — one batched delete (F4).
        removed_ids = [t['transaction_id'] for t in response.get('removed', []) if t['transaction_id'] in removed]
        if removed_ids:
            # A deleted leg (usually a pending row replaced by its posted twin)
            # would orphan its transfer partner: unlink those groups after the
            # delete so survivors re-pair on this run's detect pass. Manual
            # groups too — the pair is physically gone, and unlink_groups sets
            # no opt-out, so the replacement resurfaces via suggestions.
            linked = supabase.table('transactions') \
                .select('transfer_group_id, pending, hidden, plaid_transaction_id') \
                .in_('plaid_transaction_id', removed_ids) \
                .execute().data
            linked = [r for r in linked if not (r.get('hidden') and r.get('pending'))]
            removed_ids = [r['plaid_transaction_id'] for r in linked]
            if removed_ids:
                supabase.table('transactions') \
                    .delete() \
                    .in_('plaid_transaction_id', removed_ids) \
                    .execute()
                unlink_groups(supabase, {r['transfer_group_id'] for r in linked})
                stats['transactions_removed'] += len(removed_ids)

        cursor = response['next_cursor']

        # Checkpoint the cursor after every page: a backfill longer than the
        # Lambda 15-min cap would otherwise restart from the stale cursor on
        # the next refresh and re-pull the same pages forever. One cheap
        # UPDATE per page makes long backfills resumable. last_synced_at still
        # writes only once at the end of a completed run.
        supabase.table('plaid_items').update({'cursor': cursor}) \
            .eq('id', item_id).execute()

    if missing_account:
        return 'missing_account'
    supabase.table('plaid_items').update({
        'cursor': cursor,
        'last_synced_at': now_iso(),
    }).eq('id', item_id).execute()


def _refresh_accounts_and_balances(plaid, supabase, access_token, item_id, user_id, stats) -> tuple:
    """Fetch accounts+balances from Plaid, batch-upsert both, deactivate accounts
    Plaid no longer returns (F12), and return ({plaid_account_id: uuid},
    {uuid: account_type}) (F1/F2/F3)."""
    accounts_response = plaid.accounts_get(
        AccountsGetRequest(access_token=access_token)
    ).to_dict()
    today = datetime.date.today().isoformat()

    account_rows = []
    balances_by_plaid_id = {}
    for acct in accounts_response['accounts']:
        pid = acct['account_id']
        account_rows.append({
            'user_id': user_id,
            'plaid_account_id': pid,
            'plaid_item_id': item_id,
            'name': acct['name'],
            'official_name': acct.get('official_name'),
            'type': acct['type'],
            'subtype': acct.get('subtype', ''),
            'mask': acct.get('mask'),
            'is_active': True,
        })
        balances_by_plaid_id[pid] = acct['balances']

    # The `name` column is client-owned (Settings → Accounts → rename): Plaid's
    # name only seeds brand-new accounts. Without this guard the
    # merge-duplicates upsert below would silently revert user renames on
    # every sync.
    if account_rows:
        existing_names = {
            r['plaid_account_id']: r['name']
            for r in supabase.table('accounts')
                .select('plaid_account_id, name')
                .eq('user_id', user_id)
                .in_('plaid_account_id', [a['plaid_account_id'] for a in account_rows])
                .execute().data
        }
        for row in account_rows:
            if row['plaid_account_id'] in existing_names:
                row['name'] = existing_names[row['plaid_account_id']]

    # F2/F3: one batch upsert; the returned rows carry the generated ids → map.
    upserted = supabase.table('accounts').upsert(
        account_rows, on_conflict='plaid_account_id'
    ).execute().data
    acct_map = {r['plaid_account_id']: r['id'] for r in upserted}
    acct_types = {r['id']: r['type'] for r in upserted}
    stats['accounts_updated'] += len(acct_map)

    # F3: batch balance-history rows.
    balance_rows = []
    for pid, balance in balances_by_plaid_id.items():
        current = balance.get('current')
        if current is None:
            continue
        available = balance.get('available')
        balance_rows.append({
            'user_id': user_id,
            'account_id': acct_map[pid],
            'date': today,
            'current_balance': float(current),
            'available_balance': float(available) if available is not None else None,
        })
    if balance_rows:
        supabase.table('account_balance_history').upsert(
            balance_rows, on_conflict='account_id,date'
        ).execute()

    # F12: deactivate this item's accounts that Plaid no longer returns.
    seen = list(acct_map.keys())
    if seen:
        supabase.table('accounts').update({'is_active': False}) \
            .eq('user_id', user_id) \
            .eq('plaid_item_id', item_id) \
            .not_.in_('plaid_account_id', seen) \
            .execute()

    # Holdings are optional. Keep their failure separate from transaction sync.
    if 'investment' in acct_types.values():
        try:
            from investment_holdings import refresh_holdings
            refresh_holdings(plaid, supabase, access_token, user_id, acct_map,
                             acct_types, accounts_response.get('item') or {})
        except Exception:
            logger.warning('Investment snapshot write unavailable')

    return acct_map, acct_types


def _load_account_map(supabase, item_id) -> tuple:
    """Return ({plaid_account_id: uuid}, {uuid: account_type}) from the DB — the
    no-Plaid-call path used when balances are still fresh."""
    rows = supabase.table('accounts') \
        .select('id, plaid_account_id, type') \
        .eq('plaid_item_id', item_id) \
        .eq('is_active', True) \
        .execute().data
    acct_map = {r['plaid_account_id']: r['id'] for r in rows}
    acct_types = {r['id']: r['type'] for r in rows}
    return acct_map, acct_types


def run_sync_for_item(plaid_item_id: str, webhook_code: str = None):
    """Sync a single item (called from the manual-refresh endpoints).
    Cursor-based, idempotent. Returns a stats dict like run_sync.

    webhook_code is a leftover from the removed webhook path: it only drives
    the balance-refresh and first-history heuristics (INITIAL_UPDATE /
    HISTORICAL_UPDATE); /link/claim and /backfill/{item_id} pass
    'HISTORICAL_UPDATE' to force a full re-pull."""
    supabase = get_supabase()

    rows = supabase.table('plaid_items') \
        .select('*') \
        .eq('plaid_item_id', plaid_item_id) \
        .eq('is_active', True) \
        .limit(1) \
        .execute().data
    if not rows:
        return {'status': 'skipped', 'items_synced': 0, 'items_skipped': 0,
                'items_failed': 0, **_new_stats(), 'categorized': 0,
                'credits_detected': 0}
    item = rows[0]
    user_id = item['user_id']
    if _is_demo_item(item):
        logger.info('skipping demo item (fake token, showcase data)', extra={
            'plaid_item_id': plaid_item_id, 'user_id': user_id,
        })
        return {'status': 'skipped', 'items_synced': 0, 'items_skipped': 0,
                'items_failed': 0, **_new_stats(), 'categorized': 0,
                'credits_detected': 0}

    log_id = _log_start(supabase, user_id)
    stats = _new_stats()
    result = {**stats, 'items_synced': 0, 'items_skipped': 0, 'items_failed': 0,
              'categorized': 0, 'credits_detected': 0}
    try:
        plaid = get_plaid_for_item(supabase, item)
        # Only pull balances on first-history events or when they're stale.
        refresh = webhook_code in (None, 'INITIAL_UPDATE', 'HISTORICAL_UPDATE') or _balances_stale(item)
        outcome = sync_item(plaid, supabase, item, load_guess_context(user_id), stats, user_id, refresh_balances=refresh)
        if outcome in ('skipped_not_ready', 'busy', 'missing_account'):
            result['items_skipped'] = 1
        else:
            result['items_synced'] = 1
        # First-history events ingest transactions far beyond the incremental
        # lookback — scan full history so old transfers get linked/excluded too.
        full = webhook_code in ('INITIAL_UPDATE', 'HISTORICAL_UPDATE') or not item.get('cursor')
        finalize_stats = _finalize_user(supabase, user_id, full=full) or {}
        if isinstance(finalize_stats, dict):
            result['categorized'] = int(finalize_stats.get('categorized', 0))
            result['credits_detected'] = int(finalize_stats.get('credits_detected', 0))
        for k in STATS_KEYS:
            result[k] = stats[k]
        _log_end(supabase, log_id, 'success', stats)
        logger.info('item sync complete',
                    extra={'plaid_item_id': plaid_item_id, **stats})
    except Exception as exc:
        _report_issue(supabase, item, _failure_action(exc))
        error_msg = traceback.format_exc()
        logger.exception('item sync failed',
                         extra={'plaid_item_id': plaid_item_id, 'user_id': user_id})
        result['items_failed'] = 1
        _log_end(supabase, log_id, 'error', error=error_msg)
    return result


def materialize_recurring_contributions(supabase, user_id):
    """Insert a separate_account_values delta for each elapsed period of every
    active recurring contribution, then advance last_applied_date."""
    today = datetime.date.today()

    flows = supabase.table('recurring_contributions') \
        .select('*') \
        .eq('user_id', user_id) \
        .eq('is_active', True) \
        .execute().data

    for flow in flows:
        freq = int(flow['frequency_in_days'])
        if freq <= 0:
            continue

        anchor = datetime.date.fromisoformat(flow['anchor_date'])
        last = flow.get('last_applied_date')
        last = datetime.date.fromisoformat(last) if last else None

        next_date = anchor if last is None else last + datetime.timedelta(days=freq)

        rows = []
        new_last = last
        while next_date <= today:
            rows.append({
                'user_id': user_id,
                'separate_account_id': flow['separate_account_id'],
                'recurring_contribution_id': flow['id'],
                'date': next_date.isoformat(),
                'amount': float(flow['delta_balance']),
                'note': 'Recurring contribution',
            })
            new_last = next_date
            next_date = next_date + datetime.timedelta(days=freq)

        if rows:
            # Idempotent against overlapping syncs: the unique
            # (recurring_contribution_id, date) index means a period a racing sync
            # already materialized is skipped instead of double-posted.
            supabase.table('separate_account_values').upsert(
                rows,
                on_conflict='recurring_contribution_id,date',
                ignore_duplicates=True,
            ).execute()
            supabase.table('recurring_contributions').update({
                'last_applied_date': new_last.isoformat(),
            }).eq('id', flow['id']).execute()
            logger.info('materialized recurring contributions', extra={
                'count': len(rows), 'separate_account_id': flow['separate_account_id'],
            })


if __name__ == '__main__':
    from logging_setup import setup_logging
    setup_logging()
    run_sync()
