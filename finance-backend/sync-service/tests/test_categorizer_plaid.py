"""Explicit rules before learned merchant choices before Plaid."""
from categorizer import apply_learned, plaid_category_name

CTX = {
    "memory": {"starbucks": "cat-dining"},
    "rules": [{"keyword": "starbucks", "category_id": "cat-shopping"}],
    "income_id": "cat-income",
    "cat_ids_by_name": {
        "Groceries": "cat-groceries",
        "Dining & Drinks": "cat-dining",
        "Auto & Transport": "cat-auto",
        "Rent": "cat-rent",
        "Utilities": "cat-utilities",
        "Travel": "cat-travel",
        "Income": "cat-income",
    },
}


def test_explicit_rule_beats_memory_and_plaid_detail():
    txns = [{
        "merchant_name": "Starbucks", "description": "", "amount": 6.0,
        "plaid_category": "FOOD_AND_DRINK",
        "plaid_category_detail": "FOOD_AND_DRINK_GROCERIES",
    }]
    apply_learned(txns, CTX)
    assert txns[0]["category_id"] == "cat-shopping"
    txns[0]["category_id"] = None
    apply_learned(txns, dict(CTX, rules=[]))
    assert txns[0]["category_id"] == "cat-dining"
    txns[0]["category_id"] = None
    apply_learned(txns, dict(CTX, rules=[], memory={}))
    assert txns[0]["category_id"] == "cat-groceries"


def test_plaid_primary_used_when_no_detail_match():
    txns = [{
        "merchant_name": "Some Airline", "description": "", "amount": 300.0,
        "plaid_category": "TRAVEL", "plaid_category_detail": "TRAVEL_FLIGHTS",
    }]
    apply_learned(txns, CTX)
    assert txns[0]["category_id"] == "cat-travel"


def test_rule_wins_when_plaid_unmapped():
    txns = [{
        "merchant_name": "Starbucks", "description": "", "amount": 6.0,
        "plaid_category": "GENERAL_MERCHANDISE",
        "plaid_category_detail": "GENERAL_MERCHANDISE_SUPERSTORES",
    }]
    apply_learned(txns, CTX)
    assert txns[0]["category_id"] == "cat-shopping"


def test_transfer_signals_never_map():
    txns = [
        {"merchant_name": "Transfer In", "description": "", "amount": -500.0,
         "plaid_category": "TRANSFER_IN"},
        {"merchant_name": "Card Payment", "description": "", "amount": -500.0,
         "plaid_category": "LOAN_PAYMENTS"},
    ]
    apply_learned(txns, CTX)
    assert txns[0].get("category_id") is None
    assert txns[1].get("category_id") is None
    assert plaid_category_name({"plaid_category": "TRANSFER_OUT"}) is None


def test_card_refund_never_stamped_income_by_plaid():
    txns = [{
        "account_id": "card-1", "merchant_name": "Statement Credit",
        "description": "", "amount": -25.0, "plaid_category": "INCOME",
    }]
    apply_learned(txns, CTX, {"card-1": "credit"})
    assert txns[0].get("category_id") is None
    assert txns[0].get("is_reimbursement") is True


def test_plaid_income_for_money_in():
    txns = [{
        "merchant_name": "Employer", "description": "", "amount": -4200.0,
        "plaid_category": "INCOME",
        "plaid_category_detail": "INCOME_WAGES",
    }]
    apply_learned(txns, CTX)
    assert txns[0]["category_id"] == "cat-income"


def test_statement_terms_and_account_scope_cannot_be_broadened():
    rule = dict(keyword='coffee market', match_source='statement', match_account_id='card',
                category_id='cat-shopping')
    rows = [dict(account_id='card', original_description='MARKET * COFFEE'),
            dict(account_id='other', original_description='coffee market'),
            dict(account_id='card', original_description='Coffee', merchant_name='Coffee Market')]
    apply_learned(rows, dict(CTX, rules=[rule]))
    assert [t.get('category_id') for t in rows] == ['cat-shopping', None, None]


def test_original_charge_outranks_merchant_memory_and_partial_requires_evidence():
    purchase = dict(date='2026-10-10', account_id='card', merchant_name='Store',
                    amount=50, category_id='original')
    refund = dict(date='2026-11-01', account_id='card', merchant_name='Store', amount=-50)
    ctx = dict(CTX, purchases=[purchase, dict(purchase, account_id='other', category_id='wrong')],
               memory={'store': 'learned'})
    rows = [refund, dict(refund, amount=-15, description='Refund'),
            dict(refund, amount=-10), dict(refund, date='2026-03-01')]
    apply_learned(rows, ctx, {'card': 'credit'})
    assert [r['category_id'] for r in rows] == ['original', 'original', 'learned', 'learned']
    assert all(r['is_reimbursement'] for r in rows)


def test_imported_card_benefit_and_real_payment_take_different_paths():
    rules = [dict(keyword='flexible business credit', match_source='statement',
                  import_record={'category': 'Dining'}, category_id='food'),
             dict(keyword='credit', category_id='wrong', import_status='conflict')]
    ctx = dict(CTX, rules=rules, cat_names={'food': 'Dining', 'wrong': 'Other'},
               special={'Credit Card Payment': 'payment'})
    rows = [dict(account_id='card', description=name, amount=-50, plaid_category='TRANSFER_IN')
            for name in ['FLEXIBLE BUSINESS CREDIT', 'AUTOMATIC PAYMENT - THANK', 'Other Credit']]
    apply_learned(rows, ctx, {'card': 'credit'})
    assert rows[0]['category_id'] == 'food' and rows[0]['is_reimbursement']
    assert rows[1]['category_id'] == 'payment' and rows[1]['exclude_from_totals']
    assert not rows[1].get('is_reimbursement')
    assert not rows[2].get('category_id')

# ── Simplifi subcategories first, top-level parent as fallback ──────────────

def test_plaid_detail_prefers_simplifi_subcategory():
    ctx = {**CTX, "cat_ids_by_name": {**CTX["cat_ids_by_name"],
                                      "Restaurants": "cat-restaurants", "Gas & Fuel": "cat-gas"}}
    txns = [
        {"merchant_name": "Doordash", "description": "", "amount": 31.0,
         "plaid_category": "FOOD_AND_DRINK", "plaid_category_detail": "FOOD_AND_DRINK_RESTAURANT"},
        {"merchant_name": "Shell", "description": "", "amount": 40.0,
         "plaid_category": "TRANSPORTATION", "plaid_category_detail": "TRANSPORTATION_GAS"},
        {"merchant_name": "Blue Bottle", "description": "", "amount": 6.0,
         "plaid_category": "FOOD_AND_DRINK", "plaid_category_detail": "FOOD_AND_DRINK_COFFEE"},
    ]
    apply_learned(txns, ctx)
    assert [t["category_id"] for t in txns] == ["cat-restaurants", "cat-gas", "cat-dining"]


def test_plaid_income_maps_to_personal_income():
    ctx = {**CTX, "cat_ids_by_name": {"Personal Income": "cat-personal-income"}}
    txns = [{"merchant_name": "Employer", "description": "", "amount": -3000.0,
             "plaid_category": "INCOME", "plaid_category_detail": "INCOME_WAGES"}]
    apply_learned(txns, ctx)
    assert txns[0]["category_id"] == "cat-personal-income"


def test_plaid_category_name_returns_most_specific_candidate():
    assert plaid_category_name({"plaid_category": "FOOD_AND_DRINK",
                                "plaid_category_detail": "FOOD_AND_DRINK_FAST_FOOD"}) == "Fast Food"


def test_card_annual_fee_goes_to_churning_once_set_up():
    ctx = {**CTX, "churn_fee_id": "cat-churn-fees"}
    fee = {"account_id": "card-1", "merchant_name": None, "description": "Annual Membership Fee",
           "amount": 695.0, "plaid_category": "BANK_FEES", "plaid_category_detail": "BANK_FEES_OTHER_BANK_FEES"}
    late = {**fee, "description": "Late Fee"}
    checking = {**fee, "account_id": "chk-1"}
    txns = [fee, late, checking]
    apply_learned(txns, ctx, {"card-1": "credit", "chk-1": "depository"})
    assert fee["category_id"] == "cat-churn-fees"
    assert late.get("category_id") != "cat-churn-fees"
    assert checking.get("category_id") != "cat-churn-fees"
    # Without the Churning category the usual signals apply.
    plain = {**fee, "category_id": None}
    apply_learned([plain], {**ctx, "churn_fee_id": None}, {"card-1": "credit"})
    assert plain.get("category_id") != "cat-churn-fees"


def test_ai_never_offered_churning_categories():
    from ai_categorize.pipeline import _without_churning
    cats = [
        {"id": "ch", "name": "Churning", "parent_id": None},
        {"id": "fee", "name": "Annual Fees", "parent_id": "ch"},
        {"id": "din", "name": "Dining & Drinks", "parent_id": None},
        {"id": "rest", "name": "Restaurants", "parent_id": "din"},
    ]
    assert [c["id"] for c in _without_churning(cats)] == ["din", "rest"]


def test_bank_fees_go_to_churning_once_set_up():
    from categorizer import churning_ids
    cats = [{"id": "ch", "name": "Churning", "parent_id": None},
            {"id": "af", "name": "Annual Fees", "parent_id": "ch"},
            {"id": "cc", "name": "Card Credits", "parent_id": "ch"}]
    ids = churning_ids(cats)
    assert ids == {"root": "ch", "annual_fees": "af", "card_credits": "cc"}
    ctx = {**CTX, "churn_id": "ch", "churn_fee_id": "af"}
    late = {"account_id": "card-1", "merchant_name": None, "description": "Late Fee",
            "amount": 39.0, "plaid_category": "BANK_FEES"}
    annual = {**late, "description": "Annual Fee"}
    dinner = {**late, "description": "Dinner", "plaid_category": "FOOD_AND_DRINK"}
    apply_learned([late, annual, dinner], ctx, {"card-1": "credit"})
    assert (late["category_id"], annual["category_id"], dinner["category_id"]) == ("ch", "af", "cat-dining")
    assert churning_ids([])["root"] is None
