"""Sync-time signup spend. Keep in parity with web/src/lib/churnActivity.ts."""
import datetime
import logging
import re
from decimal import ROUND_HALF_UP, Decimal

from card_status import closed_account_ids

log = logging.getLogger(__name__)
NON_SPEND = {
    'credit card payment', 'credit card payments', 'loan payment', 'loan principal',
    'transfer', 'transfers', 'balance transfer', 'cash advance', 'annual fee',
    'membership fee', 'late fee', 'finance charge', 'atm fee', 'loan interest',
    'credit card interest', 'interest charge',
}
PAYMENT = re.compile(r'epayment|e-payment|auto[\s-]?pay|online payment|bill pay|payment received|payment - thank you', re.I)
BENEFIT = re.compile(
    r'(?:(?:amex|american express|platinum|business platinum) .+ credit(?: benefit)?|'
    r'(?:amex|american express) airline fee reimbursement|'
    r'(?:flexible business|chatgpt business|dell statement|hilton statement) credit(?: benefit)?)', re.I)


def cents(amount):
    return int((Decimal(str(amount or 0)) * 100).quantize(Decimal('1'), rounding=ROUND_HALF_UP))


def qualifying(row, fee):
    if any(row.get(k) for k in ('transfer_group_id', 'exclude_from_totals', 'hidden', 'pending_retired')):
        return 0
    text = ' '.join(row.get(k) or '' for k in ('merchant_name', 'description')).lower()
    total = 0
    for part in row.get('transaction_splits') or [row]:
        category = ((part.get('categories') or {}).get('name') or '').lower().strip()
        amount = cents(part.get('amount'))
        if category in NON_SPEND:
            continue
        if not category or category == 'fees & charges':
            if re.search(r'annual[\s-]?fee|membership fee', text) or (amount == fee > 0 and 'fee' in text):
                continue
        if amount < 0:
            if not category and PAYMENT.search(text):
                continue
            if not re.search('refund|reversal|returned|chargeback', text) and any(
                BENEFIT.fullmatch((row.get(k) or '').strip())
                for k in ('original_description', 'description', 'merchant_name')
            ):
                continue
        total += amount
    return total


def activity(db, card, start, end):
    result = []
    while True:
        q = db.table('transactions').select(
            'id,date,effective_date,amount,description,original_description,merchant_name,'
            'pending_retired,hidden,exclude_from_totals,transfer_group_id,categories(name),'
            'transaction_splits(amount,categories(name))'
        ).eq('account_id', card['account_id']).eq('user_id', card['user_id'])
        # Include changed effective dates and never let PostgREST truncate the spend window.
        page = q.gte('effective_date', start).lte('effective_date', end).order('id').range(
            len(result), len(result) + 499).execute().data or []
        result.extend(page)
        if len(page) < 500:
            return result


def totals(rows, card, start, end, today):
    # Later purchases cannot rescue an expired offer. A late refund is evidence
    # only with one unambiguous prior same-merchant, same-amount purchase.
    paid = {}
    consumed = set()
    refunds = {}
    late = []
    spend = 0
    fee = cents(card.get('annual_fee'))
    for row in sorted(rows, key=lambda x: (x['effective_date'], x['id'])):
        day = row['effective_date']
        if not start <= day <= today:
            continue
        value = qualifying(row, fee)
        merchant = (row.get('merchant_name') or row.get('description') or '').casefold().strip()
        if value > 0 and merchant:
            paid.setdefault((merchant, value), []).append((row['id'], day))
        if value < 0:
            candidates = paid.get((merchant, -value), [])
            if day > end:
                if len(candidates) != 1 or candidates[0][1] > end or candidates[0][0] in consumed:
                    continue
                late.append(row['id'])
            consumed.update(k for k, _ in candidates)
            refunds[row['id']] = -value
        if day <= end or value < 0:
            spend += value
    return max(0, spend), refunds, late


def check_bonus(db, card, bonus, previous, today, enabled):
    start = bonus.get('spend_start_date') or card.get('opened_date')
    end = bonus['spend_by_date']
    target = cents(bonus['spend_required'])
    if not start or not target or start > today or start > end:
        return
    identity = dict(account_id=card['account_id'], start_date=start, end_date=end, target_cents=target)
    if any(previous.get(k) != v for k, v in identity.items()):
        previous = {}
    spent, refunds, late = totals(activity(db, card, start, today), card, start, end, today)
    old = previous.get('refunds', {})
    delta = {key: value - old.get(key, 0) for key, value in refunds.items() if value > old.get(key, 0)}
    dropped = previous.get('spend_cents', 0) >= target > spent
    # Seed existing cards silently. Never replay historical refunds on initial sync.
    risk = spent < target and (previous.get('at_risk', False) or dropped)
    episode = previous.get('episode', 0) + int(dropped)
    uid = card['user_id']
    stamp = datetime.datetime.now(datetime.UTC).isoformat()
    if dropped and enabled and delta:
        name = ' · '.join(filter(None, [card.get('owner_name'), card.get('card_name'),
                                        '•' + card['last4'] if card.get('last4') else None]))
        short = (target - spent) / 100
        total = sum(delta.values()) / 100
        after = today > end
        body = (f'{name} · Refunds of ${total:,.2f}. ' +
                (f'Estimated shortfall ${short:,.2f}. Deadline passed. Review with issuer.'
                 if after else f'Spend ${short:,.2f} more by {end}.'))
        alert = {'user_id': uid, 'type': 'bonus_refund', 'title': 'Signup bonus at risk',
                 'body': body, 'created_at': stamp, 'is_read': False,
                 'data': {'card_id': card['id'], 'bonus_id': bonus['id'], 'remaining': short,
                          'refund_ids': sorted(delta), 'deadline': end},
                 'dedup_key': f"bonus-refund:{bonus['id']}:{start}:{episode}"}
        inserted = db.table('notifications').upsert(
            [alert], on_conflict='user_id,dedup_key', ignore_duplicates=True).execute().data
        if inserted:
            try:
                from bonus_push import deliver
                deliver(db, uid)
            except Exception:
                log.warning('Bonus push unavailable. In-app notification saved.')
    snapshot = dict(identity, user_id=uid, bonus_id=bonus['id'], spend_cents=spent,
                    refunds=refunds, late_ids=late, at_risk=risk, episode=episode)
    if any(previous.get(k) != v for k, v in snapshot.items()):
        db.table('bonus_monitors').upsert(dict(snapshot, updated_at=stamp), on_conflict='bonus_id').execute()


def monitor(db, uid, today=None):
    from notify import _profile_prefs
    today = today or datetime.date.today().isoformat()
    bonuses = db.table('churn_bonuses').select('*').eq('user_id', uid).in_(
        'status', ['in_progress', 'completed']).execute().data or []
    if not bonuses:
        return
    closed = closed_account_ids(db, uid)
    cards = {c['id']: c for c in db.table('churn_cards').select('*').eq('user_id', uid).execute().data
             if c.get('account_id') and c['account_id'] not in closed}
    saved = {r['bonus_id']: r for r in db.table('bonus_monitors').select('*').eq('user_id', uid).execute().data}
    enabled = _profile_prefs(db, uid)['notify_bonus_enabled']
    for bonus in bonuses:
        card = cards.get(bonus.get('card_id'))
        if card:
            try:
                check_bonus(db, card, bonus, saved.get(bonus['id'], {}), today, enabled)
            except Exception:
                log.exception('Bonus monitor failed', extra={'bonus_id': bonus['id']})
