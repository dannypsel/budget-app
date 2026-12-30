"""Compare purchases only within one user's matching institution and card product."""
from collections import defaultdict
from datetime import date
from decimal import Decimal
import re


def normalize(text):
    return re.sub('[^a-z0-9]', '', (text or '').lower())


def identity(card):
    return (card.get('type'), card.get('subtype'), card.get('mask'),
            normalize(card.get('official_name') or card.get('name')))


def purchases(rows):
    seen = set()
    for row in rows:
        amount = Decimal(str(row['amount']))
        text = row.get('description') or row.get('name') or ''
        primary = row.get('plaid_category') or (row.get('personal_finance_category') or {}).get('primary')
        if (row.get('pending') or row.get('hidden') or row.get('transfer_group_id')
                or amount <= 0 or primary in ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'BANK_FEES')
                or re.search('payment|autopay|membership fee|interest charge|balance transfer|adjustment|redist', text, re.I)):
            continue
        name = normalize(text)
        if len(name) < 4:
            continue
        day = date.fromisoformat(str(row.get('authorized_date') or row['date']))
        seen.add((amount, day, name))
    return sorted(seen, key=lambda x: (x[0] == int(x[0]), -x[1].toordinal(), x[2], x[0]))


def score(sample, prior):
    # One vote per distinct descriptor, independent of the result of matching.
    chosen = {}
    for amount, day, name in purchases(sample):
        chosen.setdefault(name, (amount, day))
        if len(chosen) == 10:
            break
    index = defaultdict(list)
    for amount, day, name in purchases(prior):
        index[name, amount].append(day)
    hits = sum(any(abs((d - day).days) <= 3 for d in index[name, amount])
               for name, (amount, day) in chosen.items())
    return hits, len(chosen)


def decide(options):
    possible = [o for o in options if o.get('sparse') or o['tested'] < 5 or o['hits'] * 10 >= o['tested'] * 4]
    if not possible:
        return 'new'
    if len(possible) == 1:
        best = possible[0]
        if not best.get('sparse') and best['tested'] >= 5 and best['hits'] * 10 >= best['tested'] * 7:
            return best['id']
    return None


def history(db, uid, account):
    rows = []
    while True:
        page = (db.table('transactions')
                .select('amount,description,date,authorized_date,hidden,pending,plaid_category,transfer_group_id')
                .eq('user_id', uid).eq('account_id', account).order('id')
                .range(len(rows), len(rows)+499).execute().data)
        rows.extend(page)
        if len(page) < 500:
            return rows


def review(db, uid, item, client, token, choices):
    from plaid.model.accounts_get_request import AccountsGetRequest
    from reconcile import _fetch_plaid_snapshot
    from sync import _is_product_not_ready
    from fastapi import HTTPException

    response = client.accounts_get(AccountsGetRequest(access_token=token)).to_dict()
    inst = response['item']['institution_id']
    if not inst or response['item']['item_id'] != item['plaid_item_id']:
        raise HTTPException(409, 'Cannot verify institution')
    if inst != item['institution_id']:
        db.table('plaid_items').update({'institution_id': inst}).eq('id', item['id']).eq('user_id', uid).execute()
    logins = db.table('plaid_items').select('id').eq('user_id', uid).eq('institution_id', inst).eq('is_active', True).execute().data
    previous = (db.table('accounts').select('id,name,official_name,mask,type,subtype,plaid_item_id')
                .eq('user_id', uid).eq('is_active', True).in_('plaid_item_id', [l['id'] for l in logins])
                .execute().data) if logins else []
    groups = {}
    for card in response['accounts']:
        if card['type'] != 'credit' or not card.get('mask'):
            continue
        candidates = [old for old in previous if identity(old) == identity(card)]
        if candidates:
            groups[card['account_id']] = (card, candidates)

    incoming = defaultdict(list)
    if groups:
        try:
            snapshot = _fetch_plaid_snapshot(client, token)
        except Exception as exc:
            if _is_product_not_ready(exc):
                return {'status': 'preparing'}
            raise
        for txn in snapshot.values():
            incoming[txn['account_id']].append(txn)
    prompts, matches, cache = [], {}, {}
    for pid, (card, candidates) in groups.items():
        options = []
        for old in candidates:
            key = old['id']
            if key not in cache:
                cache[key] = history(db, uid, key)
            hits, tested = score(incoming[pid], cache[key])
            options.append(dict(id=key, label=old['name'], hits=hits, tested=tested,
                                sparse=len(purchases(cache[key])) < 5))
        selected = decide(options)
        if selected is None:
            selected = choices.get(pid)
            if selected not in ['new', *[o['id'] for o in options]]:
                prompts.append(dict(key=pid, label=card['name']+' •'+card['mask'], options=options))
                continue
        if selected != 'new':
            if selected in matches:
                return {'status': 'conflict'}
            matches[selected] = pid
    if prompts:
        return {'status': 'review', 'cards': prompts}
    owners = {a['plaid_item_id'] for a in previous if a['id'] in matches}
    if len(owners) > 1 or any(a['plaid_item_id'] in owners and a['id'] not in matches for a in previous):
        return {'status': 'conflict'}
    db.rpc('finish_card_link', dict(owner_id=uid, incoming=item['id'], matches=matches)).execute()
    return {'item_id': item['id'], 'institution': item['institution_name'], 'new_account': True}
