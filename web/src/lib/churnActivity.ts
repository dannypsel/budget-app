import { calendarRule } from './creditPeriods'
import type { ChurnCard, ChurnBonus, ChurnCredit, Transaction } from '@/types/domain'
import { isAnnualFeeCharge, isCardBillPayment, nonPurchaseCategory } from './churning'
import { parseLocalDate, toISODate } from './dates'

export type Charge = Pick<
  Transaction,
  | 'id'
  | 'account_id'
  | 'merchant_name'
  | 'description'
  | 'original_description'
  | 'effective_date'
  | 'date'
  | 'amount'
  | 'pending'
  | 'exclude_from_totals'
  | 'transfer_group_id'
  | 'hidden'
> & {
  categories?: { name: string } | null
  transaction_splits?: { id: string; amount: number; categories?: { name: string } | null }[] | null
  transfer_kind?: Transaction['transfer_kind']
  transfer_reference?: Transaction['transfer_reference']
  pending_retired?: boolean
}
export function day90(start: string | null) {
  if (!start) return null
  const d = parseLocalDate(start)
  d.setDate(d.getDate() + 90)
  return toISODate(d)
}
export function renewal(c: ChurnCard) {
  if (c.cancel_by_date || c.annual_fee_date) return c.cancel_by_date || c.annual_fee_date
  if (!c.opened_date) return null
  return shift(c.opened_date, 12)
}
function shift(date: string, months: number) {
  const d = parseLocalDate(date),
    day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + months)
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  return toISODate(d)
}
export const byOpening = (a: ChurnCard, b: ChurnCard) =>
  (b.opened_date || '').localeCompare(a.opened_date || '') || a.card_name.localeCompare(b.card_name)
export const product = (c: ChurnCard) => c.card_name.split(' — ')[0]
export const holder = (c: ChurnCard) => c.owner_name?.trim() || 'Unassigned'
export function latestBonus(bonuses: ChurnBonus[], c: ChurnCard, today: string) {
  const rank = (b: ChurnBonus) =>
    b.status !== 'in_progress' ? 2 : b.spend_by_date >= today ? 0 : 1
  return bonuses
    .filter((b) => b.card_id === c.id)
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (rank(a) === 0
          ? a.spend_by_date.localeCompare(b.spend_by_date)
          : b.spend_by_date.localeCompare(a.spend_by_date)),
    )[0]
}
export function creditGroup(c: ChurnCard) {
  const name = product(c)
    .replace(/[®™]/g, '')
    .replace(/ #\d+$/, '')
    .replace(/ Card$/i, '')
    .trim()
  const normalized = name
    .replace(/^(?:american express|amex) /i, '')
    .replace(/^Hilton Honors /i, 'Hilton ')
    .toLowerCase()
  const aliases: Record<string, string> = {
    'business gold': 'Amex Business Gold',
    'gold business': 'Amex Business Gold',
    'business platinum': 'Business Platinum',
    'platinum business': 'Business Platinum',
    'delta gold business': 'Amex Delta Gold Business',
    'delta business gold': 'Amex Delta Gold Business',
    'hilton aspire': 'Amex Hilton Aspire',
    'hilton surpass': 'Amex Hilton Surpass',
    gold: 'Amex Gold',
    platinum: 'Amex Platinum',
  }
  return Object.hasOwn(aliases, normalized) ? aliases[normalized] : name
}
export const optionalBenefit = (name: string) =>
  /\b(?:clear plus|global entry|tsa precheck)\b/i.test(name)
export function creditCards(cards: ChurnCard[], rules: ChurnCredit[], showOptional = false) {
  const active = new Set(
    rules
      .filter((r) => !r.is_hidden && (showOptional || !optionalBenefit(r.credit_name)))
      .map((r) => r.card_id),
  )
  return cards.filter((c) => active.has(c.id)).sort(byOpening)
}
// Benefit evidence is independent of budget categorization. Simplifi sometimes
// imports an issuer credit as a one-sided payment with no corresponding debit.
const statementCredit =
  /^(?:(?:amex|american express|platinum|business platinum) (?!.*(?:refund|reversal|chargeback|payment received)).+ credit(?: benefit)?|(?:amex|american express) airline fee reimbursement|(?:flexible business|chatgpt business|dell statement|hilton statement) credit(?: benefit)?)$/i
function importedStatementCredit(t: Charge) {
  return (
    t.transfer_kind === 'one_sided' &&
    t.transfer_reference?.source === 'Simplifi' &&
    t.transfer_reference.neutral === 'Credit Card Payment' &&
    statementCredit.test(t.original_description?.trim() || '')
  )
}
function benefitPayment(t: Charge) {
  return (
    Number(t.amount) < 0 &&
    !/refund|reversal|returned|chargeback/i.test(merchant(t)) &&
    [t.original_description, t.description, t.merchant_name].some((v) =>
      statementCredit.test(v?.trim() || ''),
    )
  )
}
export function spendBreakdown(
  rows: Charge[],
  start: string,
  end: string,
  fee?: number | string | null,
  lateIds: string[] = [],
) {
  const inWindow = rows.filter(
    (t) =>
      !t.pending_retired &&
      t.effective_date >= start &&
      (t.effective_date <= end || (Number(t.amount) < 0 && lateIds.includes(t.id))),
  )
  function reason(t: Charge) {
    if (t.transfer_group_id || t.exclude_from_totals || t.hidden) return 'Excluded'
    const excluded = nonPurchaseCategory(t)
    if (excluded) return excluded
    if (isAnnualFeeCharge(t, fee)) return 'Fee'
    if (Number(t.amount) < 0 && isCardBillPayment(t)) return 'Payment'
    if (benefitPayment(t)) return t.pending ? 'Pending benefit' : 'Benefit credit'
    return t.pending ? 'Pending' : Number(t.amount) < 0 ? 'Refund / credit' : 'Purchase'
  }
  // Use the same decision for each displayed line and its contribution to totals.
  // Splits replace the parent amount and carry their own PocketLens categories.
  const lines = inWindow.flatMap((row) => {
    const parts = row.transaction_splits?.length
      ? row.transaction_splits.map((part) => ({
          ...row,
          id: part.id,
          amount: part.amount,
          categories: part.categories,
        }))
      : [row]
    return parts.map((t) => ({ t, label: reason(t) }))
  })
  let posted = 0,
    pending = 0,
    benefits = 0
  for (const { t, label } of lines) {
    const cents = Math.round(Number(t.amount) * 100)
    if (label === 'Purchase' || label === 'Refund / credit') posted += cents
    if (label === 'Pending') pending += cents
    if (label === 'Benefit credit') benefits -= cents
  }
  return {
    posted: Math.max(0, posted) / 100,
    pending: pending / 100,
    qualifying: Math.max(0, posted + pending) / 100,
    benefitTotal: benefits / 100,
    lines,
  }
}

export function periodStart(r: ChurnCredit, today: string) {
  r = calendarRule(r, today)
  if (r.period_start_date) return r.period_start_date
  const months = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12, quadrennial: 48 }[
    r.frequency
  ]
  if (r.reset_date) return shift(r.reset_date, -months)
  return r.frequency === 'quadrennial' ? shift(today, -48) : null
}
export function cycleRows(r: ChurnCredit, rows: Charge[], today: string) {
  r = calendarRule(r, today)
  const start = periodStart(r, today)
  return rows.filter(
    (t) =>
      start &&
      t.date >= start &&
      t.date <= today &&
      (!r.reset_date || t.date < r.reset_date) &&
      !t.pending &&
      !r.detection_dismissed_transaction_ids?.includes(t.id),
  )
}
const merchant = (t: Charge) =>
  [t.merchant_name, t.description].filter(Boolean).join(' ').toLowerCase()
// The server owns confirmed usage. Estimate only against unambiguous merchant
// purchases, within the original card's cycle, net of inferred refunds.
export function estimateCredits(
  credits: ChurnCredit[],
  rows: Charge[],
  today: string,
  patterns: Record<string, string>,
) {
  credits = credits.map((r) => calendarRule(r, today))
  const hits = new Map<string, Charge[]>()
  for (const r of credits) {
    if (
      !r.auto_detect ||
      r.is_hidden ||
      r.detection_source === 'manual' ||
      (r.reset_date && r.reset_date <= today)
    )
      continue
    const words =
      patterns[r.id] !== undefined
        ? patterns[r.id].split(',').map((x) => x.trim().toLowerCase())
        : r.detect_merchant_keywords || []
    const keys = words
      .map((x) => x.toLowerCase())
      .filter((x) => x.length >= 3 && !/credit|reimburs/.test(x))
    if (!keys.length) continue
    const matches = cycleRows(r, rows, today).filter(
      (t) =>
        !t.transfer_group_id &&
        !t.hidden &&
        !t.exclude_from_totals &&
        !isCardBillPayment(t) &&
        !isAnnualFeeCharge(t) &&
        keys.some((k) => merchant(t).includes(k)),
    )
    hits.set(r.id, matches)
  }
  const unique = new Map<string, number>()
  for (const group of hits.values())
    for (const t of group) unique.set(t.id, (unique.get(t.id) || 0) + 1)
  const result = new Map<string, { expected: number; items: Charge[] }>()
  for (const r of credits) {
    const items = (hits.get(r.id) || []).filter((t) => unique.get(t.id) === 1)
    const spent = items
      .filter(
        (t) => !r.detected_transaction_ids?.includes(t.id) && t.id !== r.detected_transaction_id,
      )
      .reduce((n, t) => n + Math.round(Number(t.amount) * 100), 0)
    const expected =
      Math.max(
        0,
        Math.min(Math.round(Number(r.amount) * 100), spent) -
          Math.round(Number(r.used_amount) * 100),
      ) / 100
    result.set(r.id, { expected, items })
  }
  return result
}
// Compare issuer descriptors with configured names, independently of the
// merchant purchase keywords. An equal amount alone is never proof.
export function benefitKey(label: string) {
  return label
    .toLowerCase()
    .replace(/^(?:amex|american express|business platinum|platinum) /, '')
    .replace(/(?: statement)? credit(?: benefit)?$/, '')
    .replace(/^fine hotels.*$|^lodging$/, 'hotel')
    .replace(/^hilton resort$/, 'hilton')
    .replace('global entry or tsa precheck', 'global entry tsa precheck')
    .replace('airline incidental fee', 'airline fee')
    .replace(/[^a-z0-9]/g, '')
}
function issuerLabel(t: Charge, rules: ChurnCredit[]) {
  if (/refund|reversal|returned|chargeback|payment received/i.test(merchant(t))) return
  for (const value of [t.original_description, t.description, t.merchant_name]) {
    const label = value
      ?.trim()
      .replace(/^(?:amex|american express) airline fee reimbursement$/i, 'AMEX Airline Fee Credit')
    if (!label || !/ credit(?: benefit)?$/i.test(label)) continue
    const key = benefitKey(label)
    if (!key || key === 'travelpaywithpoints') continue
    if (
      !rules.some((r) => benefitKey(r.credit_name) === key) &&
      !/^(?:amex |american express |platinum |business platinum |flexible business credit$|dell statement credit|chatgpt business credit$|.+ statement credit(?: benefit)?$)/i.test(
        label,
      )
    )
      continue
    return label
      .replace(/^(?:amex|american express|business platinum|platinum) /i, '')
      .replace(/(?: statement)? credit(?: benefit)?$/i, '')
      .toLowerCase()
      .replace(/^./, (c) => c.toUpperCase())
      .replace(/^Chatgpt business$/i, 'ChatGPT Business')
  }
}
export type Benefit = {
  name: string
  rule?: ChurnCredit
  used: number
  expected: number
  items: Charge[]
}
export function benefits(
  rules: ChurnCredit[],
  rows: Charge[],
  today: string,
  patterns: Record<string, string>,
) {
  rules = rules.map((r) => calendarRule(r, today))
  const estimates = estimateCredits(rules, rows, today, patterns)
  const result: Benefit[] = rules
    .filter((r) => !r.is_hidden)
    .map((rule) => {
      const estimate = estimates.get(rule.id)!
      const ids = new Set([
        rule.detected_transaction_id,
        ...(rule.detected_transaction_ids || []),
        ...estimate.items.map((t) => t.id),
      ])
      return {
        rule,
        name: rule.credit_name
          .replace(/Fine Hotels.*Collection/i, 'Hotel')
          .replace(/ credit$/i, ''),
        used: Number(rule.used_amount),
        expected: estimate.expected,
        items: cycleRows(rule, rows, today).filter((t) => ids.has(t.id)),
      }
    })
  const known = new Set(
    rules.flatMap((r) => [
      r.detected_transaction_id,
      ...(r.detected_transaction_ids || []),
      ...(r.detection_dismissed_transaction_ids || []),
    ]),
  )
  for (const t of rows) {
    if (
      t.pending ||
      t.pending_retired ||
      t.hidden ||
      (t.transfer_group_id && !importedStatementCredit(t)) ||
      Number(t.amount) >= 0 ||
      t.date > today ||
      known.has(t.id)
    )
      continue
    const label = issuerLabel(t, rules)
    if (!label) continue
    const key = benefitKey(label)
    const matching = rules.filter((r) => benefitKey(r.credit_name) === key)
    const cents = Math.round(-Number(t.amount) * 100)
    if (matching.length) {
      if (matching.length !== 1) continue
      const rule = matching[0]
      if (
        rule.is_hidden ||
        !rule.auto_detect ||
        rule.detection_source === 'manual' ||
        !cycleRows(rule, [t], today).length
      )
        continue
      if (
        rule.detect_amount != null &&
        Math.abs(cents - Math.round(Number(rule.detect_amount) * 100)) >
          Math.round(Number(rule.detect_tolerance ?? 0.01) * 100)
      )
        continue
      const target = result.find((x) => x.rule === rule)!
      target.used = Math.min(Number(rule.amount), (Math.round(target.used * 100) + cents) / 100)
      target.expected = Math.max(0, Math.round(target.expected * 100) - cents) / 100
      if (!target.items.some((x) => x.id === t.id)) target.items.push(t)
    } else {
      // No configured cap or cadence. Show observed year-to-date activity separately.
      if (t.date.slice(0, 4) !== today.slice(0, 4)) continue
      let target = result.find((x) => !x.rule && benefitKey(x.name) === key)
      if (!target) {
        target = { name: label, used: 0, expected: 0, items: [] }
        result.push(target)
      }
      target.items.push(t)
      target.used = (Math.round(target.used * 100) + cents) / 100
    }
    known.add(t.id)
  }
  return result
}
