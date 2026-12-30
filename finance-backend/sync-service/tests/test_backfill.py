"""Tests for the backfill-prompt feature:
  - POST /backfill/{item_id} endpoint
  - POST /link/exchange returning item_id + new_account

Same tier as test_onboarding.py — fakes only, no network, no live database.
"""
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

import api
import plaid_client
import vault
from tests.fakes import FakeSupabase

# ── Constants ────────────────────────────────────────────────────────────────

USER = "00000000-0000-0000-0000-000000000001"
OTHER_USER = "00000000-0000-0000-0000-000000000002"
ITEM_UUID = "aaaaaaaa-0000-0000-0000-000000000001"
PLAID_ITEM_ID = "plaid-item-abc123"
CLIENT_ID = "a" * 24
USER_SECRET = "b" * 30


# ── Fixtures ─────────────────────────────────────────────────────────────────

@pytest.fixture(autouse=True)
def _clean_state(monkeypatch):
    """Fresh vault key + empty credential cache for every test."""
    monkeypatch.setenv("CREDENTIALS_ENC_KEY", Fernet.generate_key().decode())
    monkeypatch.delenv("PLAID_CLIENT_ID", raising=False)
    monkeypatch.delenv("PLAID_SECRET", raising=False)
    vault._fernet = None
    plaid_client.invalidate_credentials_cache()
    yield
    vault._fernet = None
    plaid_client.invalidate_credentials_cache()


@pytest.fixture()
def client():
    return TestClient(api.app, raise_server_exceptions=False)


def _make_item(item_id=ITEM_UUID, user_id=USER, plaid_item_id=PLAID_ITEM_ID,
               cursor="some-cursor", is_active=True, backfill_requested=False):
    """Minimal plaid_items row."""
    return {
        "id": item_id,
        "user_id": user_id,
        "plaid_item_id": plaid_item_id,
        "access_token": vault.encrypt("access-production-tok"),
        "plaid_client_id": CLIENT_ID,
        "is_active": is_active,
        "cursor": cursor,
        "backfill_requested": backfill_requested,
    }


def _wire(monkeypatch, db, *, user_id=USER, sync_calls=None):
    """Patch api to use the given FakeSupabase and a fixed user_id.
    sync_calls is an optional list that records (plaid_item_id, code) pairs
    to verify the inline sync was invoked with the right args."""
    monkeypatch.setattr(api, "get_supabase", lambda: db)
    monkeypatch.setattr(api, "_user_id_from_token", lambda t: user_id)

    # The sync always runs inline in the endpoint now — never let it touch the
    # network in these endpoint tests.
    recorded = sync_calls if sync_calls is not None else []
    def fake_sync(plaid_item_id, code):
        recorded.append((plaid_item_id, code))
        return {"items_synced": 1}
    monkeypatch.setattr(api, "run_sync_for_item", fake_sync)


# ── POST /backfill/{item_id} ─────────────────────────────────────────────────

def test_backfill_returns_ok_for_owner(monkeypatch, client):
    """200 {"status": "ok", "sync": {...}} when the item belongs to the calling user."""
    db = FakeSupabase(tables={"plaid_items": [_make_item()]})
    _wire(monkeypatch, db)

    resp = client.post(f"/backfill/{ITEM_UUID}",
                       headers={"Authorization": "Bearer tok"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert isinstance(body["sync"], dict)


def test_backfill_sets_cursor_none_and_flag(monkeypatch, client):
    """After a successful call, cursor is None and backfill_requested is True."""
    db = FakeSupabase(tables={"plaid_items": [_make_item(cursor="old-cursor")]})
    _wire(monkeypatch, db)

    client.post(f"/backfill/{ITEM_UUID}",
                headers={"Authorization": "Bearer tok"})

    row = db.one("plaid_items", id=ITEM_UUID)
    assert row["cursor"] is None
    assert row["backfill_requested"] is True


def test_backfill_runs_sync_inline(monkeypatch, client):
    """The endpoint runs run_sync_for_item with HISTORICAL_UPDATE inline (no
    background tasks on Lambda) and returns its stats in the response."""
    sync_calls = []
    db = FakeSupabase(tables={"plaid_items": [_make_item()]})
    _wire(monkeypatch, db, sync_calls=sync_calls)

    resp = client.post(f"/backfill/{ITEM_UUID}",
                       headers={"Authorization": "Bearer tok"})

    assert len(sync_calls) == 1
    assert sync_calls[0] == (PLAID_ITEM_ID, "HISTORICAL_UPDATE")
    assert resp.json()["sync"] is not None


def test_backfill_404_when_item_not_found(monkeypatch, client):
    """404 when the item_id doesn't exist in the database at all."""
    db = FakeSupabase(tables={"plaid_items": []})
    _wire(monkeypatch, db)

    resp = client.post("/backfill/nonexistent-id",
                       headers={"Authorization": "Bearer tok"})
    assert resp.status_code == 404


def test_backfill_404_when_item_belongs_to_other_user(monkeypatch, client):
    """404 when the item exists but belongs to a different user (ownership check)."""
    # Item owned by OTHER_USER; the calling user is USER
    db = FakeSupabase(tables={"plaid_items": [_make_item(user_id=OTHER_USER)]})
    _wire(monkeypatch, db, user_id=USER)  # caller is USER

    resp = client.post(f"/backfill/{ITEM_UUID}",
                       headers={"Authorization": "Bearer tok"})
    assert resp.status_code == 404


def test_backfill_404_when_item_inactive(monkeypatch, client):
    """404 when the item exists but is not active (is_active=False)."""
    db = FakeSupabase(tables={"plaid_items": [_make_item(is_active=False)]})
    _wire(monkeypatch, db)

    resp = client.post(f"/backfill/{ITEM_UUID}",
                       headers={"Authorization": "Bearer tok"})
    assert resp.status_code == 404


def test_backfill_401_without_authorization_header(monkeypatch, client):
    """401 when no Authorization header is provided."""
    db = FakeSupabase(tables={"plaid_items": [_make_item()]})
    # Do NOT patch _user_id_from_token — let the real one run (it raises 401
    # immediately for an empty/missing token before touching the DB).
    monkeypatch.setattr(api, "get_supabase", lambda: db)

    resp = client.post(f"/backfill/{ITEM_UUID}")
    assert resp.status_code == 401


# ── POST /link/exchange ───────────────────────────────────────────────────────

class _FakePlaidExchange:
    """Minimal fake of the Plaid client surface used by link_exchange."""
    def item_public_token_exchange(self, req):
        class _R:
            def to_dict(self_inner):
                return {
                    "item_id": PLAID_ITEM_ID,
                    "access_token": "access-production-tok",
                }
        return _R()


class _FakeInstitutionFetch:
    """Returns empty metadata (colour/logo) so link_exchange doesn't need a real Plaid call."""
    def __init__(self):
        pass


def _wire_exchange(monkeypatch, db):
    """Wire up all the collaborators link_exchange calls."""
    monkeypatch.setattr(api, "get_supabase", lambda: db)
    monkeypatch.setattr(api, "_user_id_from_token", lambda t: USER)
    monkeypatch.setattr(api, "credentials_for_user", lambda sb, uid: {
        "plaid_client_id": CLIENT_ID,
        "secret": USER_SECRET,
        "env": "production",
        "source": "user",
    })
    monkeypatch.setattr(api, "get_plaid_for_creds", lambda creds: _FakePlaidExchange())
    monkeypatch.setattr(api, "fetch_institution_metadata", lambda plaid, inst_id: {})


def test_link_exchange_returns_item_id_and_new_account(monkeypatch, client):
    """POST /link/exchange must include item_id and new_account:true in response."""
    db = FakeSupabase(tables={"plaid_items": []})
    _wire_exchange(monkeypatch, db)

    resp = client.post("/link/exchange", json={
        "public_token": "public-sandbox-tok",
        "access_token": "Bearer user-jwt",
        "metadata": {
            "institution": {"institution_id": "ins_1", "name": "Chase"},
        },
    })
    assert resp.status_code == 200
    data = resp.json()
    assert data["institution"] == "Chase"
    assert data["new_account"] is True
    # item_id must be the UUID of the row that was just upserted
    row = db.one("plaid_items", plaid_item_id=PLAID_ITEM_ID)
    assert row is not None
    assert data["item_id"] == str(row["id"])


def test_link_exchange_item_id_is_string(monkeypatch, client):
    """item_id in the response is always a string (str(uuid))."""
    db = FakeSupabase(tables={"plaid_items": []})
    _wire_exchange(monkeypatch, db)

    resp = client.post("/link/exchange", json={
        "public_token": "public-sandbox-tok",
        "access_token": "Bearer user-jwt",
        "metadata": {},
    })
    assert resp.status_code == 200
    assert isinstance(resp.json()["item_id"], str)


# ── POST /link/claim (update-mode reconnect) ──────────────────────────────────

def _make_item_named(institution_name="Chase", **kw):
    """plaid_items row carrying an institution_name for the claim banner."""
    row = _make_item(**kw)
    row["institution_name"] = institution_name
    return row


def test_link_claim_404_when_item_not_found(monkeypatch, client):
    """404 when the item_id doesn't exist at all."""
    db = FakeSupabase(tables={"plaid_items": []})
    _wire(monkeypatch, db)

    resp = client.post("/link/claim",
                       json={"item_id": "nonexistent-id", "access_token": "jwt"})
    assert resp.status_code == 404


def test_link_claim_404_when_item_belongs_to_other_user(monkeypatch, client):
    """404 when the item exists but belongs to a different user (ownership check)."""
    db = FakeSupabase(tables={"plaid_items": [_make_item_named(user_id=OTHER_USER)]})
    _wire(monkeypatch, db, user_id=USER)  # caller is USER

    resp = client.post("/link/claim",
                       json={"item_id": ITEM_UUID, "access_token": "jwt"})
    assert resp.status_code == 404


def test_link_claim_400_without_item_id(monkeypatch, client):
    """400 when item_id is missing from the body."""
    db = FakeSupabase(tables={"plaid_items": [_make_item_named()]})
    _wire(monkeypatch, db)

    resp = client.post("/link/claim", json={"access_token": "jwt"})
    assert resp.status_code == 400


def test_link_claim_happy_path_backfills_and_returns_institution(monkeypatch, client):
    """Owner reconnect: resets cursor + backfill flag, runs a HISTORICAL_UPDATE
    re-pull inline, and returns the institution name for the success banner
    plus the sync stats. No token is exchanged — the item's access_token is
    untouched."""
    sync_calls = []
    db = FakeSupabase(tables={"plaid_items": [
        _make_item_named(institution_name="Chase", cursor="old-cursor"),
    ]})
    _wire(monkeypatch, db, sync_calls=sync_calls)

    resp = client.post("/link/claim",
                       json={"item_id": ITEM_UUID, "access_token": "jwt"})

    assert resp.status_code == 200
    body = resp.json()
    assert body["institution"] == "Chase"
    assert body["item_id"] == str(ITEM_UUID)
    assert isinstance(body["sync"], dict)

    # Full re-pull armed on the reconnected item.
    row = db.one("plaid_items", id=ITEM_UUID)
    assert row["cursor"] is None
    assert row["backfill_requested"] is True

    # Sync ran inline with the Plaid item id, historical code.
    assert sync_calls == [(PLAID_ITEM_ID, "HISTORICAL_UPDATE")]


def test_link_claim_falls_back_to_account_when_name_missing(monkeypatch, client):
    """A row with no institution_name yields the 'account' banner fallback."""
    db = FakeSupabase(tables={"plaid_items": [_make_item_named(institution_name=None)]})
    _wire(monkeypatch, db)

    resp = client.post("/link/claim",
                       json={"item_id": ITEM_UUID, "access_token": "jwt"})
    assert resp.status_code == 200
    assert resp.json()["institution"] == "account"


def test_same_bank_waits_for_review(monkeypatch, client):
    old = _make_item_named()
    old.update(institution_id='ins_1', plaid_item_id='original', is_active=True)
    db = FakeSupabase(tables={'plaid_items': [old]})
    _wire_exchange(monkeypatch, db)
    result = client.post('/link/exchange', json={
        'public_token': 'public-test', 'access_token': 'mock',
        'metadata': {'institution': {'institution_id': 'ins_1'}},
    })
    assert result.json()['status'] == 'compare'
    fresh = db.one('plaid_items', plaid_item_id=PLAID_ITEM_ID)
    assert fresh['link_review_pending'] and not fresh['is_active']
    assert db.one('plaid_items', plaid_item_id='original')['is_active']


def test_confirm_card_reuses_id_and_ignores_unknown_choices(monkeypatch, client):
    from unittest.mock import MagicMock
    import reconcile
    old = _make_item_named()
    old.update(institution_id='ins_1', plaid_item_id='old', is_active=True)
    fresh = dict(old, id='incoming', plaid_item_id='fresh', link_review_pending=True,
                 access_token='test', is_active=False)
    card = dict(type='credit', subtype='credit card', mask='1000',
                name='Renamed', official_name='Aspire')
    db = FakeSupabase(tables={'plaid_items': [old, fresh], 'transactions': [],
                             'accounts': [dict(card, user_id=USER, is_active=True,
                                               id='original', plaid_item_id=old['id'])]})
    db.rpc = MagicMock()
    _wire_exchange(monkeypatch, db)
    plaid = MagicMock()
    plaid.accounts_get.return_value.to_dict.return_value = {
        'item': {'institution_id': 'ins_1', 'item_id': 'fresh'},
        'accounts': [dict(card, name='Aspire', account_id='provider')],
    }
    monkeypatch.setattr(api, 'get_plaid_for_item', lambda *args: plaid)
    monkeypatch.setattr(reconcile, '_fetch_plaid_snapshot', lambda *args: {})
    data = dict(item_id='incoming', access_token='test', choices={'provider': 'unknown'})
    assert client.post('/link/compare', json=data).json()['status'] == 'review'
    db.rpc.assert_not_called()
    data['choices']['provider'] = 'original'
    assert client.post('/link/compare', json=data).json()['item_id'] == 'incoming'
    db.rpc.assert_called_once_with('finish_card_link', dict(
        owner_id=USER, incoming='incoming', matches={'original': 'provider'}))
