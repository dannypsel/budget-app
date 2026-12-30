from bonus_monitor import monitor, qualifying, totals
from bonus_push import supported
from tests.test_credit_detector import USER, _bonus, _card, _prefs, _sb, _txn


def run(db):
    monitor(db, USER, '2026-09-29')


def test_refund_crossing_after_receipt_is_deduped_and_can_recover(monkeypatch):
    sent = []
    monkeypatch.setattr('bonus_push.deliver', lambda db, uid: sent.append(uid))
    db = _sb(cards=[_card()], bonuses=[_bonus(status='completed')],
             txns=[_txn('buy', amount=4036.57)])
    run(db)
    db.table('transactions').insert(_txn('refund', amount=-100, pending=True)).execute()
    run(db)
    run(db)
    assert sent == [USER]
    assert db.rows('churn_bonuses')[0]['status'] == 'completed'
    assert db.rows('bonus_monitors')[0]['at_risk']
    assert db.rows('notifications')[0]['data']['remaining'] == 63.43
    db.table('transactions').update({'pending_retired': True}).eq('id', 'refund').execute()
    db.table('transactions').insert(_txn('posted', amount=-100)).execute()
    run(db)
    assert sent == [USER]
    db.table('transactions').insert(_txn('recovery', amount=63.43)).execute()
    run(db)
    assert not db.rows('bonus_monitors')[0]['at_risk']
    db.table('transactions').insert(_txn('second', amount=-0.01)).execute()
    run(db)
    assert sent == [USER, USER]


def test_no_historical_alerts_or_closed_account_and_respect_preferences():
    db = _sb(cards=[_card()], bonuses=[_bonus()], profiles=_prefs(notify_bonus_enabled=False),
             txns=[_txn('buy', amount=4100), _txn('old', amount=-50)])
    db.tables['closed_card_accounts'] = [dict(user_id=USER, account_id='acct-1')]
    run(db)
    assert not db.rows('bonus_monitors')
    db.tables['closed_card_accounts'] = []
    run(db)
    db.table('transactions').insert(_txn('new', amount=-60)).execute()
    run(db)
    assert db.rows('bonus_monitors')[0]['at_risk']
    assert not db.rows('notifications')


def test_late_refund_only_matches_unique_qualifying_purchase():
    rows = [dict(_txn(k, amount=v, merchant_name=m), effective_date=d) for k, v, m, d in [
        ('buy', 100, 'Store', '2026-01-03'), ('refund', -100, 'Store', '2026-02-02'),
        ('unrelated', -100, 'Place', '2026-02-01'), ('late', 500, 'Elsewhere', '2026-03-02')]]
    assert totals(rows, _card(), '2026-01-01', '2026-01-31', '2026-04-01') == (0, {'refund': 10000}, ['refund'])


def test_pocketlens_categories_splits_and_benefits():
    row = _txn('a', amount=100, plaid_category='TRANSFER_OUT')
    assert qualifying(row, 0) == 10000
    assert qualifying(dict(row, transaction_splits=[{'amount': 25}, {'amount': 75, 'categories': {'name': 'Credit Card Payment'}}]), 0) == 2500
    for label in ['AMEX Airline Fee Reimbursement', 'AMEX Wireless Credit', 'Platinum Hotel Credit']:
        assert qualifying(_txn('b', original_description=label), 0) == 0
    assert not supported('https://example.test/wp/123')
    assert supported('https://web.push.apple.com/abc')


def test_device_push_uses_generic_payload_without_network(monkeypatch):
    import base64
    import os

    import requests
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

    from bonus_push import deliver

    def encode(data):
        return base64.urlsafe_b64encode(data).decode().rstrip('=')

    client = ec.generate_private_key(ec.SECP256R1())
    vapid = ec.generate_private_key(ec.SECP256R1())
    key = client.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    db = _sb()
    db.tables['bonus_push_subscriptions'] = [dict(user_id=USER, endpoint='https://web.push.apple.com/test',
                                                 keys={'p256dh': encode(key), 'auth': encode(os.urandom(16))})]
    monkeypatch.setenv('VAPID_PRIVATE_KEY', encode(vapid.private_numbers().private_value.to_bytes(32, 'big')))
    monkeypatch.setenv('VAPID_SUBJECT', 'mailto:alerts@example.org')
    sent = []

    def capture(self, url, **kwargs):
        assert not kwargs['allow_redirects']
        sent.append(kwargs)
        response = requests.Response()
        response.status_code = 201
        return response

    monkeypatch.setattr(requests.Session, 'post', capture)
    deliver(db, USER)
    assert len(sent) == 1
    assert b'bonus_refund' not in sent[0]['data']


def test_more_than_one_page_and_refund_after_deadline():
    db = _sb(cards=[_card()], bonuses=[_bonus(status='completed')],
             txns=[_txn(f'p{i}', amount=4, merchant_name=f'shop{i}') for i in range(1001)])
    run(db)
    assert db.rows('bonus_monitors')[0]['spend_cents'] == 400400
    for index in (1, 2):
        db.table('transactions').insert(_txn(f'r{index}', date='2026-10-11', amount=-4,
                                             merchant_name=f'shop{index}')).execute()
    monitor(db, USER, '2026-10-12')
    alert = db.rows('notifications')[0]
    assert 'Deadline passed' in alert['body']
    assert 'Spend $' not in alert['body']
    assert alert['data']['remaining'] == 4
    assert db.rows('bonus_monitors')[0]['late_ids'] == ['r1', 'r2']
