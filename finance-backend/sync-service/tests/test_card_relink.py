import pytest

from card_relink import decide, identity, score
from sync import is_local_transaction_id


@pytest.mark.parametrize('hits,tested,expected', [
    (7, 10, 'existing'), (6, 10, None), (4, 10, None), (3, 10, 'new'),
    (4, 4, None), (0, 0, None), (7, 8, 'existing'),
])
def test_decision(hits, tested, expected):
    assert decide([dict(id='existing', hits=hits, tested=tested)]) == expected


def test_uncertain_matches_require_review():
    high = dict(id='a', hits=9, tested=10)
    assert decide([high, dict(high, id='b', hits=4)]) is None
    assert decide([dict(high, hits=1, sparse=True)]) is None
    assert decide([high, dict(high, id='b', hits=2)]) == 'a'


def test_distinct_posted_purchases():
    row = dict(name='Coffee Shop', amount=7.23, date='2026-01-01')
    prior = dict(description='COFFEE-SHOP', amount='7.23', date='2026-01-04')
    excluded = [dict(row, name='BANK PAYMENT'), dict(row, pending=True),
                dict(row, hidden=True), dict(row, amount=-7.23),
                dict(row, transfer_group_id='g'), dict(row, plaid_category='TRANSFER_OUT')]
    assert score(excluded, [prior]) == (0, 0)
    assert score([row, row], [prior]) == (1, 1)
    assert score([row], [dict(prior, amount=7.24)]) == (0, 1)
    assert score([row], [dict(prior, date='2026-01-05')]) == (0, 1)
    assert score([dict(row, name=f'Merchant {i}') for i in range(20)], []) == (0, 10)


def test_renames_and_history():
    card = dict(name='Nickname', official_name='Gold Card', mask='1000', type='credit')
    assert identity(card) == identity(dict(card, name='Bank Name'))
    assert identity(card) != identity(dict(card, official_name='Platinum'))
    assert identity(card) != identity(dict(card, mask='11000'))
    assert is_local_transaction_id('relink:protected')
