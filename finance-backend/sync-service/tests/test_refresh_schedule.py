import json

import pytest

import lambda_handler
import refresh_schedule
import sync
from tests.fakes import FakeSupabase
from tests.test_lambda_handler import _function_url_event

USER = '00000000-0000-0000-0000-000000000001'
EVENT = {'operation': 'scheduled-refresh'}


def test_disabled_and_no_http_dispatch(monkeypatch):
    monkeypatch.delenv('SCHEDULED_REFRESH_USER_ID', raising=False)
    assert lambda_handler.handler(EVENT, None)['status'] == 'disabled'
    monkeypatch.setenv('SCHEDULED_REFRESH_USER_ID', USER)
    monkeypatch.setattr(lambda_handler, '_refresh_user', lambda *_a, **_k: pytest.fail('untrusted request'))
    event = _function_url_event('POST', '/schedule')
    event['body'] = json.dumps(EVENT)
    assert lambda_handler.handler(event, None)['statusCode'] == 404


def test_only_configured_user(monkeypatch):
    monkeypatch.setenv('SCHEDULED_REFRESH_USER_ID', USER)
    monkeypatch.setattr(lambda_handler, '_refresh_user', lambda uid, scheduled: (uid, scheduled))
    assert lambda_handler.handler(EVENT, None) == (USER, True)


def test_overlap_and_cooldown(monkeypatch):
    db = FakeSupabase(tables={'refresh_leases': [
        {'user_id': USER, 'available_at': '1970', 'schedule_after': '1970'}]})
    monkeypatch.setattr(refresh_schedule, 'get_supabase', lambda: db)
    monkeypatch.setenv('SCHEDULED_REFRESH_USER_ID', USER)
    calls = []

    def run(uid):
        calls.append(uid)
        assert refresh_schedule.refresh(uid, run)['status'] == 'busy'
        assert refresh_schedule.refresh(uid, run, scheduled=True)['status'] == 'busy'
        raise TimeoutError

    with pytest.raises(TimeoutError):
        refresh_schedule.refresh(USER, run, scheduled=True)
    assert refresh_schedule.refresh(USER, run, scheduled=True)['status'] == 'busy'
    assert calls == [USER]
    assert refresh_schedule.refresh(USER, lambda uid: 'manual') == 'manual'
    monkeypatch.delenv('SCHEDULED_REFRESH_USER_ID')
    assert refresh_schedule.refresh(USER, run, scheduled=True)['status'] == 'disabled'
    assert refresh_schedule.refresh(USER, lambda uid: 'ok') == 'ok'


def test_failed_connection_isolated_and_busy_not_success(monkeypatch):
    db = FakeSupabase(tables={'plaid_items': [
        {'id': key, 'user_id': USER, 'institution_name': 'Bank', 'is_active': True,
         'plaid_item_id': key} for key in ('fail', 'busy', 'ok')]})
    monkeypatch.setattr(sync, 'get_supabase', lambda: db)
    monkeypatch.setattr(sync, '_log_start', lambda *_: 'log')
    monkeypatch.setattr(sync, '_log_end', lambda *a, **k: None)
    monkeypatch.setattr(sync, '_ensure_institution_branding', lambda *a: None)
    monkeypatch.setattr(sync, '_finalize_user', lambda *a, **k: {})
    monkeypatch.setattr(sync, 'load_guess_context', lambda uid: {})
    monkeypatch.setattr(sync, 'get_plaid_for_item', lambda *a: object())

    def simulate(plaid, db, item, *args, **kwargs):
        if item['id'] == 'fail':
            exc = sync.ApiException(status=400)
            exc.body = json.dumps({'error_code': 'ITEM_LOGIN_REQUIRED'})
            raise exc
        return 'busy' if item['id'] == 'busy' else None

    monkeypatch.setattr(sync, 'sync_item', simulate)
    result = sync.run_sync(USER)
    assert result['items_synced'] == result['items_failed'] == result['items_skipped'] == 1
    assert db.one('plaid_items', id='fail')['sync_issue'] == 'reconnect'
