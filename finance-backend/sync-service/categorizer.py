import datetime
import logging
import re

from supabase_client import get_supabase
from transfers import ONE_SIDED_DETAILS, PFC_TRANSFER, card_payment

logger = logging.getLogger(__name__)

#: Category-name defaults for need/want + fixed/variable auto-classification.
#: Keys are normalized (lowercased, stripped) category names. Categories not
#: listed here leave the tags null — no silent guessing.
CATEGORY_TAG_DEFAULTS: dict[str, tuple[str, str]] = {
    "rent": ("need", "fixed"),
    "mortgage": ("need", "fixed"),
    "groceries": ("need", "variable"),
    "utilities": ("need", "variable"),
    "insurance": ("need", "fixed"),
    "dining": ("want", "variable"),
    "dining & drinks": ("want", "variable"),  # renamed from "Dining"; keep both
    "restaurants": ("want", "variable"),
    "eating out": ("want", "variable"),
    "subscriptions": ("want", "fixed"),
    "shopping": ("want", "variable"),
}

_VALID_NEED_WANT = ("need", "want")
_VALID_SPEND_PATTERN = ("fixed", "variable")

#: Plaid is the fallback after explicit rules and user-taught merchant memory.
#: Mirrors web/src/lib/categorySuggester.ts (detailMap / plaidMap) — keep in
#: lockstep. Transfer primaries (TRANSFER_IN / TRANSFER_OUT / LOAN_PAYMENTS)
#: are deliberately absent: transfer legs are handled by transfers.py and
#: must never be stamped with a spend/income category here.
#: Values are candidate names, most specific first: Simplifi's subcategory,
#: then its top-level parent for users who don't have the subcategory.
PLAID_DETAIL_CATEGORY_MAP: dict[str, tuple[str, ...]] = {
    "TRAVEL_FLIGHTS": ("Airfare",),
    "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES": ("Shopping",),
    "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES": ("Shopping",),
    "FOOD_AND_DRINK_GROCERIES": ("Groceries",),
    "FOOD_AND_DRINK_RESTAURANT": ("Restaurants", "Dining & Drinks"),
    "FOOD_AND_DRINK_FAST_FOOD": ("Fast Food", "Dining & Drinks"),
    "FOOD_AND_DRINK_COFFEE": ("Coffee Shops", "Dining & Drinks"),
    "FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR": ("Bars", "Dining & Drinks"),
    "TRANSPORTATION_TAXIS_AND_RIDE_SHARES": ("Rideshare", "Auto & Transport"),
    "TRANSPORTATION_PUBLIC_TRANSIT": ("Public Transportation", "Auto & Transport"),
    "TRANSPORTATION_GAS": ("Gas & Fuel", "Auto & Transport"),
    "RENT_AND_UTILITIES_RENT": ("Rent", "Home"),
}

INCOME_NAMES = ("Personal Income", "Income")

PLAID_PRIMARY_CATEGORY_MAP: dict[str, tuple[str, ...]] = {
    "INCOME": INCOME_NAMES,
    "FOOD_AND_DRINK": ("Dining & Drinks",),
    "TRANSPORTATION": ("Auto & Transport",),
    "TRAVEL": ("Travel",),
    "RENT_AND_UTILITIES": ("Utilities",),
}


def plaid_category_candidates(txn: dict) -> tuple[str, ...]:
    """Candidate PocketLens category names implied by the bank-provided Plaid
    PFC data (detailed first, then primary), most specific first; empty when
    Plaid offered nothing mappable. Transfer signals never map."""
    if (txn.get('plaid_category') or '') in PFC_TRANSFER:
        return ()
    detail = (txn.get('plaid_category_detail') or '').upper()
    if detail in PLAID_DETAIL_CATEGORY_MAP:
        return PLAID_DETAIL_CATEGORY_MAP[detail]
    primary = (txn.get('plaid_category') or '').upper()
    return PLAID_PRIMARY_CATEGORY_MAP.get(primary, ())


def plaid_category_name(txn: dict) -> str | None:
    """The most specific candidate name (see plaid_category_candidates)."""
    names = plaid_category_candidates(txn)
    return names[0] if names else None


def _merchant_key(txn: dict) -> str:
    """Normalized merchant identity. MUST match the app's Transaction.merchantKey
    (lowercased, trimmed merchant_name, falling back to description)."""
    return (txn.get('merchant_name') or txn.get('description') or '').strip().lower()


def resolve_txn_tags(
    category_name: str | None,
    merchant_key: str | None,
    merchant_tags: dict | None,
) -> tuple[str | None, str | None]:
    """(need_want, spend_pattern) for one transaction, or (None, None).

    Resolution order:
      1. merchant_txn_tags memory — a stored row overrides the category
         default, per field (a null/unknown stored value falls back to the
         category default for that field);
      2. CATEGORY_TAG_DEFAULTS by normalized category name;
      3. unknown category and no memory -> (None, None) — never guesses.

    Never raises: garbage in (or a malformed memory row) yields nulls, and any
    unexpected error degrades to (None, None) so the pipeline can't break.
    """
    try:
        name = category_name if isinstance(category_name, str) else ""
        default = CATEGORY_TAG_DEFAULTS.get(name.strip().lower()) or (None, None)

        mem = (merchant_tags or {}).get(merchant_key)
        if not isinstance(mem, dict):
            mem = {}

        need_want = mem.get("need_want")
        if need_want not in _VALID_NEED_WANT:
            need_want = default[0]

        spend_pattern = mem.get("spend_pattern")
        if spend_pattern not in _VALID_SPEND_PATTERN:
            spend_pattern = default[1]

        return need_want, spend_pattern
    except Exception:
        return None, None


def load_guess_context(user_id: str) -> dict:
    """Everything needed to guess categories for one user:
    learned merchant memory, conditional keyword rules, and the
    Income id."""
    sb = get_supabase()

    # PostgREST caps result sets. A truncated merchant list would silently
    # give Plaid precedence for a user's older choices.
    def read_all(table, columns, order):
        result = []
        while True:
            page = (sb.table(table).select(columns).eq('user_id', user_id)
                    .order(order).range(len(result), len(result) + 999).execute().data or [])
            result.extend(page)
            if len(page) < 1000:
                return result

    rule_rows = read_all('category_rules', '*', 'id')
    rule_rows = [dict(r, keyword=r.get('match_terms') or r['keyword']) for r in rule_rows
                 if r.get('import_status', 'active') == 'active']
    # A rule needs a keyword to match on and at least one action (set a category
    # and/or flag a reimbursement). Legacy rows carry only keyword+category_id and
    # keep behaving exactly as before (direction/min/max null = "any").
    rules = [
        r for r in rule_rows
        if (r.get('keyword') or '').strip()
        and (r.get('category_id') or r.get('set_reimbursement'))
    ]

    mem_rows = read_all('merchant_categories', 'merchant_key, category_id', 'merchant_key')
    memory = {r['merchant_key']: r['category_id'] for r in mem_rows}

    cats = sb.table('categories') \
        .select('*') \
        .eq('user_id', user_id) \
        .execute().data or []
    active = [c for c in cats if c.get('is_active', True) is not False]
    top = [c for c in active if not c.get('parent_id')]
    income_id = next(
        (c['id'] for name in INCOME_NAMES for c in top if c['name'] == name),
        next((c['id'] for c in top if c.get('kind') == 'income'), None),
    )
    special = {c['name']: c['id'] for c in cats if c['name'] in
               ('Transfer', 'Credit Card Payment', 'Balance Adjustment', 'Uncategorized')
               and c.get('is_active') is False}
    cats = active

    # Tag context for need_want/spend_pattern: category id -> name for the
    # static defaults, plus merchant_txn_tags memory (merchant overrides win
    # per field). Fails safe to {} on a pre-migration DB so sync never breaks.
    cat_names = {c['id']: c['name'] for c in cats if c.get('id')}
    try:
        tag_rows = sb.table('merchant_txn_tags') \
            .select('merchant_key, need_want, spend_pattern') \
            .eq('user_id', user_id) \
            .execute().data or []
        tag_memory = {r['merchant_key']: r for r in tag_rows if r.get('merchant_key')}
    except Exception:
        logger.exception('load_guess_context: merchant_txn_tags unreadable',
                         extra={'user_id': user_id})
        tag_memory = {}

    churn = churning_ids(active)

    return {'user_id': user_id, 'special': special, 'rules': rules,
            'income_ids': {c['id'] for c in active if c.get('kind') == 'income' or c['name'] in INCOME_NAMES}, 'memory': memory, 'income_id': income_id,
            'churn_id': churn['root'], 'churn_fee_id': churn['annual_fees'],
            'cat_names': cat_names, 'tag_memory': tag_memory,
            'cat_ids_by_name': {c['name']: c['id'] for c in active if c.get('id')}}


def churning_ids(categories: list[dict]) -> dict:
    """The user's Churning category and its Annual Fees / Card Credits
    subcategories (None when absent) — see web/src/lib/churningMoney.ts."""
    root = next((c for c in categories if not c.get('parent_id')
                 and (c.get('name') or '').strip().lower() == 'churning'), None)

    def sub(name: str):
        return next((c['id'] for c in categories if root and c.get('parent_id') == root['id']
                     and (c.get('name') or '').strip().lower() == name), None)

    return {'root': root['id'] if root else None,
            'annual_fees': sub('annual fees'), 'card_credits': sub('card credits')}


def fill_txn_tags(rows: list[dict], ctx: dict) -> list[dict]:
    """Set need_want/spend_pattern on rows apply_learned already categorized.

    Freshly synced rows that get a category at insert time never enter the
    Jev pipeline (it only fetches category_id IS NULL), so without this they
    would stay untagged until recategorized. Only non-None tags are written;
    unknown categories stay null (never guesses). Never raises.
    """
    try:
        cat_names = (ctx or {}).get('cat_names') or {}
        tag_memory = (ctx or {}).get('tag_memory') or {}
        for r in rows or []:
            if not r.get('category_id'):
                continue
            if r.get('need_want') is not None or r.get('spend_pattern') is not None:
                continue
            need_want, spend_pattern = resolve_txn_tags(
                cat_names.get(r['category_id']), _merchant_key(r), tag_memory)
            if need_want is not None:
                r['need_want'] = need_want
            if spend_pattern is not None:
                r['spend_pattern'] = spend_pattern
    except Exception:
        logger.exception('fill_txn_tags failed; leaving rows untagged')
    return rows


def _rule_order(rule: dict):
    keyword = rule['keyword'].strip().lower()
    return (not bool(rule.get('import_record')), -len(keyword), not rule.get('match_account_id'), keyword, rule.get('id', ''))


def _rule_matches(rule: dict, txn: dict) -> bool:
    """Does a conditional rule fire on this transaction? ALL present conditions
    must pass: keyword substring (required), then optionally money direction and
    amount magnitude. Sign convention: amount POSITIVE = spend/outflow, NEGATIVE =
    money-in/inflow, so direction 'in' <=> amount < 0 and 'out' <=> amount > 0;
    the min/max bounds compare against ABS(amount) (inclusive). Mirrors
    web categorySuggester.ruleMatches + Swift CategorySuggester.ruleMatches."""
    keyword = (rule.get('keyword') or '').strip().lower()
    if not keyword:
        return False
    if rule.get('match_account_id') and rule['match_account_id'] != txn.get('account_id'):
        return False
    if rule.get('import_status', 'active') != 'active':
        return False
    source = rule.get('match_source', 'keyword')
    if source == 'keyword':
        hay = ((txn.get('merchant_name') or '') + ' ' + (txn.get('description') or '')).lower()
        if keyword not in hay:
            return False
    elif source in ('statement', 'payee'):
        hay = (txn.get('original_description') or txn.get('description') or '').lower() if source == 'statement' else _merchant_key(txn)
        if not all(term in hay for term in keyword.split()):
            return False
    else:
        return False

    amount = txn.get('amount') or 0
    direction = rule.get('direction')
    if direction == 'in' and not amount < 0:
        return False
    if direction == 'out' and not amount > 0:
        return False

    mag = abs(amount)
    lo, hi = rule.get('min_amount'), rule.get('max_amount')
    if lo is not None and mag < lo:
        return False
    if hi is not None and mag > hi:
        return False
    return True


def _is_card_refund(txn: dict, acct_types: dict) -> bool:
    """A credit (amount < 0) on a credit/loan account that isn't a Plaid transfer
    is a refund / return / statement credit — a contra-expense that nets down
    spend, NOT income (a bank reports a card refund as negative spend). Card
    payoffs carry PFC `LOAN_PAYMENTS`, which `PFC_TRANSFER` already excludes, so
    they never get mistaken for a refund. Depository credits (real payroll, Zelle
    in) are intentionally NOT covered — only card/loan accounts."""
    if (txn.get('amount') or 0) >= 0:
        return False
    if (acct_types or {}).get(txn.get('account_id')) not in ('credit', 'loan'):
        return False
    return (txn.get('plaid_category') or '') not in PFC_TRANSFER


# Card annual fees by statement text ("Annual Fee", "Annual Membership Fee",
# "Membership Fee Xxxx1007"…) — same pattern as web/src/lib/churningMoney.ts.
_ANNUAL_FEE = re.compile(
    r'\b(annual|membership|renewal)\s+(membership\s+)?fee\b|\bannual\s+card\s*member\s+fee\b', re.I)


def _is_card_annual_fee(txn: dict, acct_types: dict) -> bool:
    if (acct_types or {}).get(txn.get('account_id')) != 'credit':
        return False
    text = ' '.join(filter(None, (txn.get('original_description'), txn.get('description'),
                                  txn.get('merchant_name'))))
    return bool(_ANNUAL_FEE.search(text))


def skip_category(txn: dict) -> bool:
    """These rows are already resolved, excluded, or handled by transfer matching."""
    return bool(txn.get('category_id') or txn.get('transfer_group_id') or
                txn.get('transaction_splits') or txn.get('hidden') or
                txn.get('exclude_from_totals') or
                (txn.get('plaid_category') or '').upper() in PFC_TRANSFER)


def original_spend(txn, ctx):
    """Match only a prior posted purchase at this merchant on this account.
    Partial returns need an explicit refund signal and one unambiguous category."""
    key = _merchant_key(txn)
    day = txn.get('date') or txn.get('effective_date')
    if not day or not txn.get('account_id') or len(key) < 3:
        return None
    day = datetime.date.fromisoformat(str(day)[:10])
    start = day - datetime.timedelta(days=180)
    if 'purchases' not in ctx and ctx.get('user_id'):
        # Cache a bounded window per account for this sync, not one query per credit.
        cache = ctx.setdefault('purchase_windows', {})
        bucket = (txn['account_id'], day.year, day.month)
        if bucket not in cache:
            first = day.replace(day=1)
            rows = []
            try:
                while True:
                    page = (get_supabase().table('transactions')
                            .select('date,amount,merchant_name,description,category_id,transaction_splits(id)')
                            .eq('user_id', ctx['user_id']).eq('account_id', txn['account_id'])
                            .gt('amount', 0).eq('pending', False).eq('hidden', False)
                            .eq('exclude_from_totals', False).is_('transfer_group_id', 'null')
                            .gte('date', str(first - datetime.timedelta(days=180)))
                            .lte('date', str(first + datetime.timedelta(days=31)))
                            .order('id').range(len(rows), len(rows)+999).execute().data or [])
                    rows.extend(page)
                    if len(page) < 1000:
                        break
            except Exception:
                logger.exception('Purchase history unavailable for refund matching')
                rows = []
            cache[bucket] = rows
        purchases = cache[bucket]
    else:
        purchases = ctx.get('purchases', [])
    exact, partial = set(), set()
    for p in purchases:
        cid = p.get('category_id')
        if (not cid or cid in ctx.get('income_ids', set()) or p.get('transaction_splits')
                or p.get('account_id', txn['account_id']) != txn['account_id']
                or _merchant_key(p) != key or not p.get('date')
                or not str(start) <= str(p['date']) <= str(day)):
            continue
        diff = round(float(p['amount'])*100) + round(float(txn['amount'])*100)
        if diff == 0:
            exact.add(cid)
        elif diff > 0:
            partial.add(cid)
    hits = exact or (partial if refund_text(txn) else set())
    return next(iter(hits)) if len(hits) == 1 else None


def refund_text(txn):
    return re.search(r'\b(refund|return|reversal)\b', txn.get('description') or '', re.I)


def apply_learned(transactions: list[dict], ctx: dict, acct_types: dict = None) -> list[dict]:
    """Apply explicit rules, then learned merchant choices, then Plaid.
    Unresolved rows stay null for the confidence-gated AI pass and manual review.
    A credit's sign alone cannot distinguish payroll, a transfer and a refund.
    """
    active = ctx.get('cat_names')
    income_ids = ctx.get('income_ids', {ctx.get('income_id')})
    by_name = {'Income': ctx.get('income_id'), **(ctx.get('cat_ids_by_name') or {})}
    if by_name.get('Personal Income'):
        by_name['Income'] = by_name['Personal Income']
    special = ctx.get('special', {})
    rules = sorted(ctx['rules'], key=_rule_order)
    for txn in transactions:
        if txn.get('category_id') or txn.get('transfer_group_id') or txn.get('hidden') or txn.get('transaction_splits') or txn.get('exclude_from_totals'):
            continue
        winner = next((r for r in rules if _rule_matches(r, txn)), {})
        kind = (acct_types or {}).get(txn.get('account_id'))
        payment = card_payment(txn, kind)
        action = next((k for k,v in special.items() if v == winner.get('category_id')), None)
        if payment or action:
            label = 'Credit Card Payment' if payment else action
            if label in special and not txn.get('transfer_opt_out'):
                txn['category_id'] = special[label]
                if label != 'Uncategorized':
                    txn['exclude_from_totals'] = True
            continue
        benefit = (kind == 'credit' and (txn.get('amount') or 0) < 0
                   and txn.get('plaid_category') == 'TRANSFER_IN'
                   and txn.get('plaid_category_detail') not in ONE_SIDED_DETAILS
                   and winner.get('import_record') and winner.get('category_id') in (active or {})
                   and winner.get('category_id') not in income_ids)
        if skip_category(txn) and not benefit:
            continue
        refund = bool(benefit) or _is_card_refund(txn, acct_types) or (
            (txn.get('amount') or 0) < 0 and bool(refund_text(txn)))
        original = original_spend(txn, ctx) if refund and not winner.get('category_id') else None
        if winner.get('set_reimbursement') or refund:
            txn['is_reimbursement'] = True

        key = _merchant_key(txn)
        fee = ctx.get('churn_fee_id') if _is_card_annual_fee(txn, acct_types) else None
        if not fee and txn.get('plaid_category') == 'BANK_FEES':
            fee = ctx.get('churn_id')
        names = plaid_category_candidates(txn) + PLAID_PRIMARY_CATEGORY_MAP.get(
            (txn.get('plaid_category') or '').upper(), ())
        for cid in (winner.get('category_id'), original, fee, ctx['memory'].get(key) if key else None,
                    *(by_name.get(name) for name in names)):
            if not cid or (active is not None and cid not in active):
                continue
            if cid in income_ids and (txn.get('is_reimbursement') or (txn.get('amount') or 0) >= 0):
                continue
            txn['category_id'] = cid
            break
    if any('exclude_from_totals' in t for t in transactions):
        for t in transactions:
            t.setdefault('exclude_from_totals', False)
    return transactions
