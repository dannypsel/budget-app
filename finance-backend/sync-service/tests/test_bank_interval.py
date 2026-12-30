import datetime
import pytest
import api
import reconcile
import notify
from refresh_schedule import bank_due
import refresh_schedule
from tests.fakes import FakeSupabase

NOW = datetime.datetime(2026, 12, 28, tzinfo=datetime.UTC)


@pytest.mark.parametrize('interval,days', [('daily', 1), ('weekly', 7), ('monthly', 30)])
def test_due_boundary(interval, days):
    item = {'last_synced_at': NOW.isoformat(), 'refresh_interval': interval}
    assert not bank_due(item, NOW + datetime.timedelta(days=days, seconds=-1))
    assert bank_due(item, NOW + datetime.timedelta(days=days))
    assert bank_due({'refresh_interval': interval}, NOW)


def test_login_filters_own_active_logins_for_sync_and_reconcile(monkeypatch):
    db = FakeSupabase(tables={'plaid_items': [
        {'id': ident, 'user_id': owner, 'is_active': active, 'refresh_interval': interval}
        for ident, owner, active, interval in [('a','u',True,'always'), ('b','u',True,'never'),
                                              ('c','other',True,'always'), ('d','u',False,'always')]]})
    monkeypatch.setattr(refresh_schedule, 'get_supabase', lambda: db)
    calls = []
    monkeypatch.setattr(api, 'run_sync', lambda uid, **kw: calls.append(kw))
    monkeypatch.setattr(reconcile, 'run_reconcile', lambda uid, **kw: calls.append(kw))
    monkeypatch.setattr(notify, 'run_notify', lambda **kw: {})
    api._run_refresh('u', automatic=True)
    api._run_refresh('u')
    assert calls == [{'item_ids': {'a'}, 'defer_log': True}, {'item_ids': {'a'}}, {'defer_log': True}, {}]


def test_incomplete_history_check_finishes_log_as_partial(monkeypatch):
    import sync
    db = FakeSupabase(tables={'sync_log': [{'id': 'log', 'status': 'running'}]})
    monkeypatch.setattr(api, 'get_supabase', lambda: db)
    monkeypatch.setattr(api, 'run_sync', lambda uid, **kw: dict(sync._new_stats(), _log_id='log'))
    monkeypatch.setattr(reconcile, 'run_reconcile', lambda uid: {'incomplete': 1})
    monkeypatch.setattr(notify, 'run_notify', lambda **kw: {})
    result = api._run_refresh('u')
    assert result['status'] == 'partial' and result['reconcile_incomplete'] == 1
    assert db.one('sync_log', id='log')['status'] == 'partial'
