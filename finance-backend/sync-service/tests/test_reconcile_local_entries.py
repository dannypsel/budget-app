"""A bank snapshot cannot prove that a locally created transaction disappeared."""

import pytest
import reconcile
from tests.test_reconcile import CTX, USER, _db, _db_row, _item, _plaid, _plaid_txn


@pytest.mark.parametrize("prefix", ["manual:", "csv:", "simplifi-"])
def test_local_history_survives_repeated_snapshots(prefix, monkeypatch):
    # Place a local row on its own page to catch premature pagination exits.
    monkeypatch.setattr(reconcile, "DB_PAGE", 1)
    local = _db_row(prefix + "acct-check:2026-06-10:1000:shop", id="mine",
                    notes="preserve", reviewed=True, category_id="custom")
    db = _db([local.copy(), _db_row("stable"), _db_row("stale")])
    local = db.one("transactions", id="mine").copy()
    for expected in (1, 0):
        drift = reconcile.reconcile_item(_plaid(_plaid_txn("stable")), db, _item(db), CTX, USER)
        assert drift == {"missing": 0, "mismatched": 0, "stale": expected}
        assert db.one("transactions", id="mine") == local
        assert db.one("transactions", plaid_transaction_id="stale") is None


@pytest.mark.parametrize("prefix", ["manual:", "csv:", "simplifi-"])
def test_posting_fallback_does_not_take_local_pending_row(prefix):
    local = _db_row(prefix + "pending", pending=True, id="local", notes="retain")
    db = _db([local.copy()])
    local = db.one("transactions", id="local").copy()
    reconcile.reconcile_item(_plaid(_plaid_txn("posted")), db, _item(db), CTX, USER)
    assert db.one("transactions", id="local") == local
    assert db.one("transactions", plaid_transaction_id="posted")["pending"] is False


@pytest.mark.parametrize("prefix", ["manual:", "csv:", "simplifi-"])
@pytest.mark.parametrize("event", ["reference", "removal", "modified"])
def test_incremental_updates_preserve_local_pending_entries(prefix, event):
    import sync
    from tests.fakes import FakePlaid

    pid = prefix + "pending"
    db = _db([_db_row(pid, pending=True, id="mine", notes="keep")])
    db.table("accounts").update({"type": "credit"}).eq("id", "acct-check").execute()
    original = db.one("transactions", id="mine").copy()
    posted = _plaid_txn("posted")
    if event == "reference":
        posted["pending_transaction_id"] = pid
    plaid = FakePlaid(accounts=[], pages=[dict(
        added=[posted], modified=[_plaid_txn(pid)] if event == "modified" else [],
        removed=[{"transaction_id": pid}] if event == "removal" else [],
        next_cursor="end", has_more=False)])
    sync.sync_item(plaid, db, _item(db), CTX, sync._new_stats(), USER, refresh_balances=False)
    assert db.one("transactions", id="mine") == original
    assert db.one("transactions", plaid_transaction_id="posted")["pending"] is False
