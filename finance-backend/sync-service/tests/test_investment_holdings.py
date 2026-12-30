from unittest.mock import Mock

import pytest
from plaid.exceptions import ApiException
from investment_holdings import refresh_holdings


@pytest.fixture
def refresh(monkeypatch):
    monkeypatch.setenv('ENABLE_PLAID_HOLDINGS','1')
    plaid, db = Mock(), Mock()
    def run(item=None):
        refresh_holdings(plaid, db, 'sandbox', 'owner', {'broker':'uuid','cash':'uuid2'},
                         {'uuid':'investment', 'uuid2':'depository'}, item or {})
    return run, plaid.investments_holdings_get, db.table.return_value.upsert


def test_default_off(refresh, monkeypatch):
    run, request, upsert = refresh
    monkeypatch.delenv('ENABLE_PLAID_HOLDINGS')
    run()
    request.assert_not_called()
    upsert.assert_not_called()


def test_no_permission(refresh):
    run, request, upsert = refresh
    run({'consented_products':['transactions']})
    request.assert_not_called()
    assert upsert.call_args.args[0][0]['status'] == 'permission'


def test_holdings_account_scope(refresh):
    run, request, upsert = refresh
    lot = {'account_id':'broker','security_id':'security','quantity':2, 'cost_basis':0,
           'institution_price':3.25, 'institution_value':6.50, 'iso_currency_code':'USD'}
    request.return_value.to_dict.return_value = {
        'securities':[{'security_id':'security','ticker_symbol':'ABC'}],
        'accounts':[{'account_id':a} for a in ['broker','cash','unknown']],
        'holdings':[lot,lot,dict(lot,account_id='cash'),dict(lot,account_id='unknown')]}
    run()
    rows = upsert.call_args.args[0]
    assert len(rows)==1
    row, = rows
    assert row['status']=='ok' and row['user_id']=='owner' and row['account_id']=='uuid'
    assert len(row['positions'])==2
    assert row['positions'][0]['ticker']=='ABC' and row['positions'][0]['basis']==0


@pytest.mark.parametrize('present', [True,False])
def test_empty_vs_missing_account(refresh, present):
    run, request, upsert = refresh
    request.return_value.to_dict.return_value = {
        'securities':[], 'holdings':[], 'accounts':[{'account_id':'broker'}] if present else []}
    run()
    row, = upsert.call_args.args[0]
    if present:
        assert row['status']=='ok' and row['positions']==[]
    else:
        assert row['status']=='unavailable' and 'positions' not in row


def test_provider_failure_preserves_snapshot(refresh):
    run, request, upsert = refresh
    err = ApiException(status=400)
    err.body = '{"error_code":"PRODUCT_NOT_SUPPORTED"}'
    request.side_effect = err
    run()
    row, = upsert.call_args.args[0]
    assert row['status']=='unsupported'
    assert 'positions' not in row and 'captured_at' not in row
