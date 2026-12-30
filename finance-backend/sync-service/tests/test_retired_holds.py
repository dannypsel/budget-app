import reconcile
from tests.test_reconcile import _db, _db_row, _plaid, _plaid_txn, _item, CTX, USER


def test_ambiguous_holds_retired_but_hidden_active_charge_still_counts():
    db = _db([_db_row(key, pending=True, notes="retain") for key in ("a", "b")] +
             [_db_row("active", pending=True, hidden=True)])
    for _ in range(2):
        reconcile.reconcile_item(_plaid(_plaid_txn("posted"), _plaid_txn("active", pending=True)),
                                 db, _item(db), CTX, USER)
    rows = db.rows("transactions")
    archived = [t for t in rows if t.get("pending_retired")]
    assert len(archived) == 2
    assert all(t["notes"] == "retain" and t["hidden"] for t in archived)
    assert [t["plaid_transaction_id"] for t in rows if t["pending"] and not t.get("pending_retired")] == ["active"]
