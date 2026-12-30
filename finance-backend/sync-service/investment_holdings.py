"""Optional Plaid holdings snapshot. Independent of transaction cursors and balances."""
import json
import logging
import math
import os
from collections import defaultdict

from plaid.exceptions import ApiException
from plaid.model.investments_holdings_get_request import InvestmentsHoldingsGetRequest
from supabase_client import now_iso

logger = logging.getLogger('investment_holdings')


def _number(value):
    if value is None:
        return None
    value = float(value)
    if not math.isfinite(value):
        raise ValueError('Invalid position')
    return value


def _positions(response, ids):
    """Keep each tax lot intact. The display groups by security and currency."""
    securities = {s['security_id']: s for s in response['securities']}
    result = defaultdict(list)
    covered = {a['account_id'] for a in response['accounts']} & ids
    for row in response['holdings']:
        pid = row['account_id']
        if pid not in covered:
            continue
        s = securities.get(row['security_id'], {})
        result[pid].append({
            'id': row['security_id'],
            'name': s.get('name') or s.get('ticker_symbol') or 'Unnamed security',
            'ticker': s.get('ticker_symbol'),
            'type': s.get('type'),
            'currency': row.get('iso_currency_code') or row.get('unofficial_currency_code'),
            'quantity': _number(row.get('quantity')),
            'price': _number(row.get('institution_price')),
            'value': _number(row.get('institution_value')),
            'basis': _number(row.get('cost_basis')),
            'priced': str(row.get('institution_price_as_of') or '') or None,
        })
    return {pid: result[pid] for pid in covered}


def _status(error):
    try:
        code = json.loads(error.body)['error_code']
    except (TypeError, ValueError, KeyError):
        return 'unavailable'
    if code in ('PRODUCT_NOT_SUPPORTED', 'NO_INVESTMENT_ACCOUNTS', 'INSTITUTION_NOT_SUPPORTED'):
        return 'unsupported'
    if code in ('ACCESS_NOT_GRANTED', 'ADDITIONAL_CONSENT_REQUIRED', 'ITEM_LOGIN_REQUIRED',
                'PRODUCTS_NOT_AUTHORIZED', 'UNAUTHORIZED_ENVIRONMENT'):
        return 'permission'
    return 'unavailable'


def refresh_holdings(plaid, db, token, user_id, account_map, types, item):
    # Activating the product may incur a charge. No product call until enabled.
    if os.getenv('ENABLE_PLAID_HOLDINGS') != '1':
        return
    eligible = {pid: key for pid, key in account_map.items() if types.get(key) == 'investment'}
    if not eligible:
        return
    at = now_iso()
    result = {}
    try:
        consent = item.get('consented_products')
        if consent is not None and 'investments' not in consent:
            status = 'permission'
        else:
            request = InvestmentsHoldingsGetRequest(access_token=token)
            result = _positions(plaid.investments_holdings_get(request).to_dict(), eligible.keys())
            status = 'unavailable'  # No account in response means unknown, never zero.
    except ApiException as error:
        status = _status(error)
    except Exception:
        # Do not log raw provider responses or request bodies.
        status = 'unavailable'
    ok, failed = [], []
    for pid, key in eligible.items():
        row = {'account_id': key, 'user_id': user_id, 'checked_at': at}
        if pid in result:
            ok.append(dict(row, status='ok', captured_at=at, positions=result[pid]))
        else:
            failed.append(dict(row, status=status))
    # Separate shapes ensure PostgREST only updates submitted columns on
    # conflict. Failure records never clear a prior successful snapshot.
    for batch in (ok, failed):
        if batch:
            db.table('investment_holdings_snapshots').upsert(
                batch, on_conflict='account_id'
            ).execute()
