import type { ChurnCard, ChurnCredit } from '@/types/domain'
import type { Feed } from './subTrackers'
import { benefitKey, creditGroup, holder, byOpening, benefits, type Charge } from './churnActivity'
import { calendarPeriod, calendarRule } from './creditPeriods'

// A bank feed has a stable identity even before anyone creates a signup tracker.
// An inferred holder labels the column only. It never authorizes an account link.
export function creditInventory(cards: ChurnCard[], feeds: Feed[]) {
  const result: ChurnCard[] = []
  const active = feeds.filter((f) => f.plaid_item_id)
  const byAccount = new Map(cards.filter((c) => c.account_id).map((c) => [c.account_id, c]))
  for (const feed of active) {
    const linked = byAccount.get(feed.id)
    if (linked) {
      result.push({ ...linked, last4: feed.mask || linked.last4 })
      continue
    }
    const owners = new Set(
      active
        .filter((f) => f.plaid_item_id === feed.plaid_item_id)
        .flatMap((f) => {
          const c = byAccount.get(f.id)
          return c?.owner_name ? [holder(c)] : []
        }),
    )
    result.push({
      id: 'feed:' + feed.id,
      account_id: feed.id,
      card_name: feed.official_name || feed.name,
      owner_name: owners.size === 1 ? [...owners][0] : null,
      last4: feed.mask,
      last5: null,
      issuer: null,
      annual_fee: null,
      opened_date: null,
      annual_fee_date: null,
      cancel_by_date: null,
      notes: null,
    })
  }
  return result.sort(
    (a, b) =>
      holder(a).localeCompare(holder(b)) ||
      (a.last4 || '').localeCompare(b.last4 || '') ||
      byOpening(a, b),
  )
}

export const feedOnly = (c: ChurnCard) => c.id.startsWith('feed:')
export const inferredRule = (r: ChurnCredit) => r.id.startsWith('inferred:')

// Reuse the product's benefit definition, never another card's usage or evidence.
// Only share calendar cycles. A card-specific anniversary cannot be inferred.
export function cardRules(
  card: ChurnCard,
  cards: ChurnCard[],
  rules: ChurnCredit[],
  today: string,
) {
  const group = creditGroup(card)
  const siblings = new Set(cards.filter((c) => creditGroup(c) === group).map((c) => c.id))
  const platinum = group === 'Business Platinum' || group === 'Amex Platinum'
  // Legacy imports recorded the $300 half-year lodging allowance as annual.
  // https://global.americanexpress.com/card-benefits/detail/lodging-credit/business-platinum
  const scoped = rules
    .filter((r) => siblings.has(r.card_id) || r.card_id === card.id)
    .map((r) => {
      if (
        platinum &&
        r.frequency === 'annual' &&
        Number(r.amount) === 300 &&
        /^Fine Hotels.*Collection Credit$/i.test(r.credit_name) &&
        r.auto_detect &&
        r.detection_source !== 'manual'
      ) {
        return calendarRule(
          {
            ...r,
            frequency: 'semiannual',
            period_start_date:
              r.period_start_date ||
              (r.reset_date && String(Number(r.reset_date.slice(0, 4)) - 1) + '-01-01'),
          },
          today,
        )
      }
      return calendarRule(r, today)
    })
  const own = scoped.filter((r) => r.card_id === card.id)
  const key = (r: ChurnCredit) => benefitKey(r.credit_name)
  const templates = new Map<string, ChurnCredit[]>()
  for (const r of scoped) {
    if (
      !siblings.has(r.card_id) ||
      r.is_hidden ||
      !r.auto_detect ||
      own.some((x) => key(x) === key(r))
    )
      continue
    templates.set(key(r), [...(templates.get(key(r)) || []), r])
  }
  // US Amex calendar caps. Individual settings (including hidden
  // and manual rules) always take priority. Enrollment is not inferred.
  // https://global.americanexpress.com/card-benefits/terms/business-platinum
  const inferred: ChurnCredit[] = []
  for (const options of templates.values()) {
    const r = options[0]
    const period = calendarPeriod(r.frequency, today)
    if (
      !period ||
      options.some(
        (x) =>
          x.frequency !== r.frequency ||
          x.reset_date !== period.reset_date ||
          Number(x.amount) !== Number(r.amount),
      )
    )
      continue
    inferred.push({
      id: 'inferred:' + card.id + ':' + key(r),
      card_id: card.id,
      credit_name: r.credit_name,
      amount: r.amount,
      frequency: r.frequency,
      auto_detect: true,
      ...period,
      used_amount: 0,
      used_at: null,
      detect_amount: r.detect_amount,
      detect_tolerance: r.detect_tolerance,
      detect_merchant_keywords: r.detect_merchant_keywords,
      detection_source: null,
      detected_transaction_id: null,
      detected_transaction_ids: [],
      detection_dismissed_transaction_ids: [],
      is_hidden: false,
      remind_days_before: 0,
      notes: null,
      program_label: r.program_label,
    })
  }
  const defaults: [string, number, Exclude<ChurnCredit['frequency'], 'quadrennial'>][] = []
  if (group === 'Amex Business Gold') defaults.push(['Flexible Business Credit', 20, 'monthly'])
  if (group === 'Business Platinum')
    defaults.push(['Airline Fee Credit', 200, 'annual'], ['Wireless Credit', 10, 'monthly'])
  if (group === 'Amex Platinum')
    defaults.push(
      ['Digital Entertainment Credit', 25, 'monthly'],
      ['Oura Ring Credit', 200, 'annual'],
    )
  if (group === 'Amex Business Gold' || group === 'Business Platinum')
    defaults.push(['ChatGPT Business Credit', 300, 'annual'])
  for (const [name, amount, frequency] of defaults) {
    const label = benefitKey(name)
    if (own.some((r) => key(r) === label) || templates.has(label)) continue
    inferred.push({
      id: 'inferred:product:' + card.id + ':' + label,
      card_id: card.id,
      credit_name: name,
      amount,
      frequency,
      auto_detect: true,
      ...calendarPeriod(frequency, today)!,
      used_amount: 0,
      used_at: null,
      detect_amount: null,
      detect_tolerance: 0.01,
      detect_merchant_keywords: [],
      detection_source: null,
      detected_transaction_id: null,
      detected_transaction_ids: [],
      detection_dismissed_transaction_ids: [],
      is_hidden: false,
      remind_days_before: 0,
      notes: null,
      program_label: 'Amex',
    })
  }
  return [...own, ...inferred]
}

// Enforce scope even when the caller supplies rows from a shared cache.
export function benefitsForCard(
  card: ChurnCard,
  rules: ChurnCredit[],
  rows: Charge[],
  today: string,
  patterns: Record<string, string> = {},
) {
  return benefits(
    rules.filter((r) => r.card_id === card.id),
    rows.filter(
      (t) =>
        !!card.account_id &&
        t.account_id === card.account_id &&
        (!card.opened_date || t.date >= card.opened_date),
    ),
    today,
    patterns,
  )
}
