// Keep in sync with categorizer.apply_learned. Unresolved rows stay available for AI and review.
import type { Category, CategoryRule, Transaction, UUID } from '@/types/domain'
import { merchantKey } from '@/types/domain'

// Plaid PFC detailed -> our category names, most specific first: Simplifi's
// subcategory, then its top-level parent for users without the subcategory
// (finer than primary; checked first).
const detailMap: Record<string, string[]> = {
  TRAVEL_FLIGHTS: ['Airfare'],
  GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: ['Shopping'],
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: ['Shopping'],
  FOOD_AND_DRINK_GROCERIES: ['Groceries'],
  FOOD_AND_DRINK_RESTAURANT: ['Restaurants', 'Dining & Drinks'],
  FOOD_AND_DRINK_FAST_FOOD: ['Fast Food', 'Dining & Drinks'],
  FOOD_AND_DRINK_COFFEE: ['Coffee Shops', 'Dining & Drinks'],
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: ['Bars', 'Dining & Drinks'],
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: ['Rideshare', 'Auto & Transport'],
  TRANSPORTATION_PUBLIC_TRANSIT: ['Public Transportation', 'Auto & Transport'],
  TRANSPORTATION_GAS: ['Gas & Fuel', 'Auto & Transport'],
  RENT_AND_UTILITIES_RENT: ['Rent', 'Home'],
}

// Plaid PFC primary -> our category names (first that exists wins).
const plaidMap: Record<string, string[]> = {
  INCOME: ['Personal Income', 'Income'],
  FOOD_AND_DRINK: ['Dining & Drinks'],
  TRANSPORTATION: ['Auto & Transport'],
  TRAVEL: ['Travel'],
  RENT_AND_UTILITIES: ['Utilities'],
}

/** Does a conditional rule fire on this txn? ALL present conditions must pass:
 *  keyword substring (required), then optionally money direction and amount
 *  magnitude. Sign convention: amount POSITIVE = spend/outflow, NEGATIVE =
 *  money-in/inflow, so 'in' ⇔ amount < 0 and 'out' ⇔ amount > 0; the min/max
 *  bounds compare against ABS(amount), inclusive. Mirrors Swift
 *  CategorySuggester.ruleMatches + backend categorizer._rule_matches. */
export function ruleMatches(rule: CategoryRule, txn: Transaction): boolean {
  if (rule.import_status && rule.import_status !== 'active') return false
  if (!rule.keyword?.trim()) return false
  if (rule.match_account_id && rule.match_account_id !== txn.account_id) return false
  const key = rule.keyword.trim().toLowerCase()
  const source = rule.match_source ?? 'keyword'
  if (source === 'keyword') {
    if (!`${txn.merchant_name ?? ''} ${txn.description ?? ''}`.toLowerCase().includes(key))
      return false
  } else {
    const hay =
      source === 'statement'
        ? (txn.original_description || txn.description)?.toLowerCase()
        : merchantKey(txn)
    if (!hay || !key.split(/\s+/).every((term) => hay.includes(term))) return false
  }

  if (rule.direction === 'in' && !(txn.amount < 0)) return false
  if (rule.direction === 'out' && !(txn.amount > 0)) return false

  const mag = Math.abs(txn.amount)
  if (rule.min_amount != null && mag < rule.min_amount) return false
  if (rule.max_amount != null && mag > rule.max_amount) return false
  return true
}

/** The most specific (longest-keyword) rule whose conditions all pass, or null.
 *  This single winner drives both actions (category + reimbursement) so the two
 *  can never disagree about which rule fired. */
export function matchRule(txn: Transaction, rules: CategoryRule[]): CategoryRule | null {
  const sorted = [...rules].sort((a, b) => {
    const x = a.keyword.trim().toLowerCase(),
      y = b.keyword.trim().toLowerCase()
    return (
      Number(!!b.import_record) - Number(!!a.import_record) ||
      y.length - x.length ||
      Number(!!b.match_account_id) - Number(!!a.match_account_id) ||
      (x < y ? -1 : x > y ? 1 : a.id.localeCompare(b.id))
    )
  })
  return sorted.find((r) => ruleMatches(r, txn)) ?? null
}

/** Resolved actions for the apply flows (auto-categorize on sync / bulk): the
 *  category from the standard precedence ladder, plus the reimbursement flag from
 *  the winning rule (an orthogonal action). Mirrors backend apply_learned. */
export interface Categorization {
  categoryId: UUID | null
  setReimbursement: boolean
  exclude?: boolean
}

export function originalPurchase(t: Transaction, purchases: Transaction[]): UUID | null {
  const merchant = merchantKey(t)
  if (merchant.length < 3 || t.amount >= 0) return null
  const exact = new Set<UUID>(),
    partial = new Set<UUID>()
  for (const p of purchases) {
    if (
      p.account_id !== t.account_id ||
      p.pending ||
      p.hidden ||
      p.exclude_from_totals ||
      p.transfer_group_id ||
      p.transaction_splits?.length ||
      !p.category_id ||
      p.categories?.kind === 'income' ||
      merchantKey(p) !== merchant
    )
      continue
    const days = (Date.parse(t.date) - Date.parse(p.date)) / 86400000
    if (!(days >= 0 && days <= 180)) continue
    const diff = Math.round(p.amount * 100) + Math.round(t.amount * 100)
    if (!diff) exact.add(p.category_id)
    else if (diff > 0 && refundText(t)) partial.add(p.category_id)
  }
  const hits = exact.size ? exact : partial
  return hits.size === 1 ? [...hits][0] : null
}

function refundText(t: Transaction) {
  return /\b(refund|return|reversal)\b/i.test(t.description ?? '')
}

function isPayment(t: Transaction, type?: string) {
  if (t.transfer_opt_out) return false
  const detail = t.plaid_category_detail === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'
  const names = [t.description, t.merchant_name].map((n) => n?.trim() || '')
  if (type === 'credit' && t.amount < 0)
    return (
      detail ||
      names.some((n) =>
        /^(?:(?:automatic|autopay|mobile|online) payment *-? *thank(?: you)?|payment thank you-mobile)$/i.test(
          n,
        ),
      )
    )
  if (type === 'depository' && t.amount > 0)
    return (
      detail || names.some((n) => /^(?:amex epayment(?: ach pmt.*)?|chase credit crd)$/i.test(n))
    )
  return false
}

export function resolveCategorization(
  txn: Transaction,
  memory: Record<string, UUID>,
  rules: CategoryRule[],
  categories: Category[],
  accountType?: string,
  purchases: Transaction[] = [],
): Categorization {
  if (
    txn.category_id ||
    txn.transfer_group_id ||
    txn.transaction_splits?.length ||
    txn.hidden ||
    txn.exclude_from_totals
  ) {
    return { categoryId: null, setReimbursement: false }
  }
  const rule = matchRule(txn, rules)
  const payment = isPayment(txn, accountType)
  const system = payment
    ? 'Credit Card Payment'
    : categories.find((c) => c.id === rule?.category_id && c.is_active === false)?.name
  if (
    payment ||
    (system &&
      ['Transfer', 'Credit Card Payment', 'Balance Adjustment', 'Uncategorized'].includes(system))
  ) {
    const id = categories.find((c) => c.name === system && c.is_active === false)?.id
    return id && !txn.transfer_opt_out
      ? { categoryId: id, setReimbursement: false, exclude: system !== 'Uncategorized' }
      : { categoryId: null, setReimbursement: false }
  }
  const benefit =
    accountType === 'credit' &&
    txn.amount < 0 &&
    txn.plaid_category === 'TRANSFER_IN' &&
    !['TRANSFER_IN_SAVINGS', 'TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS'].includes(
      txn.plaid_category_detail ?? '',
    ) &&
    rule?.import_record &&
    categories.some((c) => c.id === rule.category_id && c.kind === 'spend' && c.is_active !== false)
  if (
    !benefit &&
    ['TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS'].includes(
      txn.plaid_category?.toUpperCase() ?? '',
    )
  )
    return { categoryId: null, setReimbursement: false }
  const refund =
    txn.amount < 0 && (accountType === 'credit' || accountType === 'loan' || refundText(txn))
  const setReimbursement = !!rule?.set_reimbursement || refund
  const key = merchantKey(txn)
  const detail = detailMap[txn.plaid_category_detail?.toUpperCase() ?? '']
  const primary = plaidMap[txn.plaid_category?.toUpperCase() ?? '']
  const active = categories.filter((c) => c.is_active !== false)
  const candidates = [
    rule?.category_id,
    refund && originalPurchase(txn, purchases),
    key && memory[key],
    ...[...(detail ?? []), ...(primary ?? [])].map(name => active.find(c => c.name === name)?.id),
  ]
  for (const id of candidates) {
    if (!id) continue
    const cat = active.find((c) => c.id === id)
    if (!cat) continue
    if (
      (cat.kind === 'income' || cat.name === 'Income') &&
      (txn.amount >= 0 || txn.is_reimbursement || setReimbursement)
    )
      continue
    return { categoryId: id, setReimbursement }
  }
  return { categoryId: null, setReimbursement }
}

export function autoMatch(
  txn: Transaction,
  memory: Record<string, UUID>,
  rules: CategoryRule[],
  categories: Category[],
): UUID | null {
  return resolveCategorization(txn, memory, rules, categories).categoryId
}

/** A short money label without forced cents: "$1,500", "$1,500.50". USD (the app's
 *  single currency; matches formatCurrency's default). */
function money(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

/** Human-readable one-line summary of a rule for the rules list, e.g.
 *  `"Ved Rao" · money in · > $1,500 → Rent + reimbursement`. Pure; exported for
 *  testing. `categoryName` is resolved by the caller (null for a reimbursement-only
 *  rule). Mirrors Swift CategoryRule.summary. */
export function describeRule(rule: CategoryRule, categoryName: string | null): string {
  const conditions: string[] = [`"${rule.keyword}"`]
  if (rule.match_source === 'statement') conditions.push('statement · all terms')
  if (rule.match_source === 'payee') conditions.push('payee · all terms')
  if (rule.match_account_id) conditions.push('one account')
  if (rule.direction === 'in') conditions.push('money in')
  else if (rule.direction === 'out') conditions.push('money out')

  const { min_amount: lo, max_amount: hi } = rule
  if (lo != null && hi != null) conditions.push(`${money(lo)}–${money(hi)}`)
  else if (lo != null) conditions.push(`> ${money(lo)}`)
  else if (hi != null) conditions.push(`< ${money(hi)}`)

  const actions: string[] = []
  if (categoryName) actions.push(categoryName)
  if (rule.set_reimbursement) actions.push('reimbursement')

  const left = conditions.join(' · ')
  return actions.length ? `${left} → ${actions.join(' + ')}` : left
}

/** Unknown merchants require an explicit choice in the review queue. */
export function suggest(
  txn: Transaction,
  memory: Record<string, UUID>,
  rules: CategoryRule[],
  categories: Category[],
): Category | null {
  const cid = autoMatch(txn, memory, rules, categories)
  if (cid) {
    const cat = categories.find((c) => c.id === cid)
    if (cat) return cat
  }
  return null
}
