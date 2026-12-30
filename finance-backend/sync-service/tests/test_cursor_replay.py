"""Cross-page posting with an unrelated rejected insert, no bank or live DB."""
import pytest

import sync
from tests.fakes import FakePlaid, FakeSupabase


class RejectUntilFixed(FakeSupabase):
    reject = True

    def table(self, name):
        query = super().table(name)
        if name == 'transactions' and self.reject:
            upsert = query.upsert

            def checked(payload, **kwargs):
                rows = payload if isinstance(payload, list) else [payload]
                if any(row['plaid_transaction_id'] == 'rejected' for row in rows):
                    raise RuntimeError('Synthetic constraint violation')
                return upsert(payload, **kwargs)

            query.upsert = checked
        return query


class RecordedPlaid(FakePlaid):
    def transactions_sync(self, req):
        self.cursors.append(req.cursor)
        return super().transactions_sync(req)


def test_cross_page_posting_survives_rejected_insert_and_cursor_replay():
    db = RejectUntilFixed({
        'plaid_items': [{'id': 'bank', 'access_token': 'fake', 'cursor': 'start',
                         'user_id': 'user', 'is_syncing': False, 'last_synced_at': 'prior'}],
        'accounts': [{'plaid_item_id': 'bank', 'plaid_account_id': 'card', 'id': 'a',
                      'type': 'credit', 'is_active': True}],
        'transactions': [{'id': 'original', 'account_id': 'a', 'plaid_transaction_id': 'auth',
                          'amount': 20, 'pending': True, 'category_id': 'dining', 'notes': 'keep'}],
        'transaction_splits': [{'id': 's', 'transaction_id': 'original', 'amount': 20}],
    })
    txn = {'name': 'Cafe', 'amount': 25, 'account_id': 'card', 'pending': False, 'date': '2026-12-20'}
    first = {'removed': [{'transaction_id': 'auth'}], 'has_more': True, 'next_cursor': 'checkpoint'}
    second = {'added': [
        {**txn, 'transaction_id': 'posted', 'pending_transaction_id': 'auth'},
        {**txn, 'transaction_id': 'accepted'},
        {**txn, 'transaction_id': 'rejected'},
    ], 'has_more': False, 'next_cursor': 'done'}
    plaid = RecordedPlaid([], [first, second, second])
    plaid.cursors = []
    item = db.one('plaid_items', id='bank')
    stale = dict(item)
    ctx = {'memory': {}, 'rules': [], 'income_id': None}

    with pytest.raises(RuntimeError, match='cursor retained'):
        sync.sync_item(plaid, db, stale, ctx, sync._new_stats(), 'user', refresh_balances=False)
    assert item['cursor'] == 'checkpoint'
    assert item['last_synced_at'] == 'prior' and not item['is_syncing']
    assert len(db.rows('transactions')) == 2
    db.one('transactions', plaid_transaction_id='accepted')['category_id'] = 'edited'

    db.reject = False
    sync.sync_item(plaid, db, stale, ctx, sync._new_stats(), 'user', refresh_balances=False)
    assert plaid.cursors == ['start', 'checkpoint', 'checkpoint']
    assert item['cursor'] == 'done' and item['last_synced_at'] != 'prior' and not item['is_syncing']
    assert sorted(r['plaid_transaction_id'] for r in db.rows('transactions')) == ['accepted', 'posted', 'rejected']
    posted = db.one('transactions', id='original')
    assert posted['plaid_transaction_id'] == 'posted' and not posted['pending']
    assert posted['category_id'] == 'dining' and posted['notes'] == 'keep'
    assert posted['amount'] == 25 and posted['user_flag'] == 'YELLOW'
    assert db.one('transaction_splits', id='s')['transaction_id'] == 'original'
    assert db.one('transactions', plaid_transaction_id='accepted')['category_id'] == 'edited'
