import { it, expect } from 'vitest'
import type { ChurnCard, ChurnCredit } from '@/types/domain'
import type { Feed } from './subTrackers'
import { creditGroup, type Charge } from './churnActivity'
import { creditInventory, cardRules, benefitsForCard } from './creditInventory'
const today = '2026-12-28'
const card = (id: string, account: string | null, name = 'Amex Gold Business') =>
  ({
    id,
    account_id: account,
    card_name: name,
    owner_name: id,
    opened_date: '2026-01-01',
  }) as ChurnCard
const feed = (id: string, login = 'one', product = 'Business Gold Card') =>
  ({
    id,
    mask: '1004',
    name: product,
    official_name: product,
    plaid_item_id: login,
    is_active: true,
  }) as Feed
const rule = {
  id: 'rule',
  card_id: 'old',
  credit_name: 'Flexible Business Credit',
  amount: 20,
  frequency: 'monthly',
  auto_detect: true,
  used_amount: 20,
  detected_transaction_id: 'previous',
  detection_source: 'auto',
  reset_date: '2027-01-01',
  period_start_date: '2026-12-01',
  detect_merchant_keywords: ['flexible business credit'],
} as ChurnCredit
const tx = (id: string, account_id: string, extra: Partial<Charge> = {}) =>
  ({
    id,
    account_id,
    amount: -20,
    date: today,
    description: 'FLEXIBLE BUSINESS CREDIT',
    ...extra,
  }) as Charge
it('tracks five distinct accounts independent of bonuses, shared masks and detached rules', () => {
  const cards = [card('old', null), card('A', '1', 'Amex Business Gold'), card('B', '4')]
  const feeds = [
    feed('1'),
    { ...feed('2'), is_active: false },
    feed('3'),
    feed('4', 'two'),
    feed('5', 'two'),
    { ...feed('unlinked'), plaid_item_id: null },
  ]
  const ledger = creditInventory(cards, feeds)
  expect(ledger.map((c) => c.owner_name)).toEqual(['A', 'A', 'A', 'B', 'B'])
  expect(new Set(ledger.map((c) => creditGroup(c)))).toEqual(new Set(['Amex Business Gold']))
  const rows = feeds.map((f) => tx('credit' + f.id, f.id))
  rows.push(
    tx('other', '1', { description: 'ChatGPT Business Credit' }),
    tx('refund', '1', { description: 'Merchant refund' }),
  )
  const totals = ledger.map((c) => {
    const rules = cardRules(c, cards, [rule], today)
    expect(rules[0]).toMatchObject({ used_amount: 0, detected_transaction_id: null, card_id: c.id })
    const p = benefitsForCard(c, rules, rows, today).find((p) => p.name === 'Flexible Business')!
    expect(p.items.map((t) => t.id)).toEqual(['credit' + c.account_id])
    return p.used
  })
  expect(totals).toEqual([20, 20, 20, 20, 20])
})
it('keeps Delta, consumer and business products apart and supports other issuers', () => {
  const c = card('x', '1', 'Other Travel Card')
  const old = card('old', null, 'Other Travel Card')
  const other = { ...rule, credit_name: 'Transit Credit' }
  const rules = cardRules(c, [old, c], [other], today)
  expect(
    benefitsForCard(c, rules, [tx('1', '1', { description: 'TRANSIT CREDIT' })], today)[0].used,
  ).toBe(20)
  for (const name of ['Amex Delta Gold Business', 'Amex Gold', 'Business Platinum Card®']) {
    expect(
      cardRules(card('x', '1', name), [card('old', null)], [rule], today).map((r) => r.credit_name),
    ).not.toContain('Flexible Business Credit')
  }
})
it('honors partial credits, ignores duplicate ids, refunds and pending rows, and resets monthly', () => {
  const c = card('new', '1')
  const rules = cardRules(c, [card('old', null)], [rule], today)
  const rows = [
    tx('a', '1', { amount: -5 }),
    tx('a', '1', { amount: -5 }),
    tx('b', '1', { amount: -7.15 }),
    tx('c', '1', { pending: true }),
    tx('d', '1', { date: '2026-11-30' }),
    tx('e', '1', { description: 'Store refund' }),
    tx('f', '2'),
  ]
  expect(benefitsForCard(c, rules, rows, today)[0].used).toBe(12.15)
  const next = cardRules(c, [card('old', null)], [rule], '2027-01-04')
  expect(benefitsForCard(c, next, rows, '2027-01-04')[0].used).toBe(0)
})
it('keeps local settings and respects dismissed, hidden and manually recorded credits', () => {
  const c = card('new', '1')
  const local = { ...rule, id: 'mine', card_id: 'new', used_amount: 0 }
  for (const override of [
    { is_hidden: true },
    { detection_source: 'manual' as const },
    { detection_dismissed_transaction_ids: ['a'] },
    { auto_detect: false },
  ]) {
    const rules = cardRules(c, [card('old', null), c], [rule, { ...local, ...override }], today)
    expect(rules.filter((r) => r.credit_name === rule.credit_name)).toHaveLength(1)
    expect(
      benefitsForCard(c, rules, [tx('a', '1')], today).find((p) => p.rule?.id === 'mine')?.used ||
        0,
    ).toBe(0)
  }
})
it('includes five Business Platinum cards even with no postings and reconciles annual reimbursement vs monthly credits', () => {
  const cards = ['1', '2', '3', '4', '5'].map((id) => card(id, id, 'Amex Platinum Business'))
  const rows = [
    ...['a', 'b'].map((id) =>
      tx(id, '1', {
        description: 'Airline',
        original_description: 'AMEX Airline Fee Reimbursement',
        date: '2026-09-10',
        amount: -45,
      }),
    ),
    ...['2', '3', '4', '5'].map((id) =>
      tx('air' + id, id, { description: 'AMEX Airline Fee Credit', amount: -200 }),
    ),
    ...['1', '2', '3'].map((id) =>
      tx('wire' + id, id, { description: 'AMEX Wireless Credit', amount: -10 }),
    ),
    tx('prior', '4', { description: 'AMEX Wireless Credit', date: '2026-11-30', amount: -10 }),
    tx('charge', '5', { description: 'Mint Mobile', amount: 10.5 }),
  ]
  const perks = cards.map((c) => benefitsForCard(c, cardRules(c, cards, [], today), rows, today))
  expect(perks.map((p) => p.find((i) => i.name === 'Airline Fee')?.used)).toEqual([
    90, 200, 200, 200, 200,
  ])
  expect(perks.map((p) => p.find((i) => i.name === 'Wireless')?.used)).toEqual([10, 10, 10, 0, 0])
})
it.each([
  ['monthly', '2024-02-29', '2024-02-01', '2024-03-01', '2024-01-31'],
  ['quarterly', '2026-03-31', '2026-01-01', '2026-04-01', '2025-12-31'],
  ['quarterly', '2026-04-01', '2026-04-01', '2026-07-01', '2026-03-31'],
  ['quarterly', '2026-10-02', '2026-10-01', '2027-01-01', '2026-09-30'],
  ['semiannual', '2026-06-30', '2026-01-01', '2026-07-01', '2025-12-31'],
  ['semiannual', '2026-07-01', '2026-07-01', '2027-01-01', '2026-06-30'],
  ['annual', '2027-01-01', '2027-01-01', '2028-01-01', '2026-12-31'],
  ['annual', '2026-12-31', '2026-01-01', '2027-01-01', '2025-12-31'],
] as const)(
  'scopes %s usage on %s to fixed calendar boundaries',
  (frequency, now, start, end, prior) => {
    const c = { ...card('old', '1', 'Example'), opened_date: null }
    const saved = { ...rule, frequency, period_start_date: '2020-01-01', reset_date: '2021-01-01' }
    const rules = cardRules(c, [c], [saved], now)
    expect(rules[0]).toMatchObject({ period_start_date: start, reset_date: end, used_amount: 0 })
    const rows = [prior, start, now, end].map((date, i) => tx(String(i), '1', { date, amount: -3 }))
    const benefit = benefitsForCard(c, rules, rows, now)[0]
    expect(benefit.used).toBe(6)
    expect(benefit.items.map((t) => t.id)).toEqual(['1', '2'])
  },
)
it('recalculates imported Platinum lodging usage at July 1', () => {
  const c = card('old', '1', 'Amex Business Platinum')
  const hotel = {
    ...rule,
    frequency: 'annual' as const,
    credit_name: 'Fine Hotels + Resorts / Hotel Collection Credit',
    amount: 300,
    used_amount: 300,
    period_start_date: '2026-01-01',
  }
  const rows = [
    tx('previous', '1', { date: '2026-06-30', description: 'Platinum Hotel Credit', amount: -300 }),
    tx('new', '1', { date: '2026-07-01', description: 'Platinum Lodging Credit', amount: -100 }),
  ]
  const p = benefitsForCard(c, cardRules(c, [c], [hotel], today), rows, today)[0]
  expect(p.rule?.frequency).toBe('semiannual')
  expect(p.used).toBe(100)
  expect(p.items.map((t) => t.id)).toEqual(['new'])
})
it('discards rolling quarter dates and their stale detected usage', () => {
  const c = card('old', '1', 'Example')
  const rolling = {
    ...rule,
    frequency: 'quarterly' as const,
    period_start_date: '2026-02-14',
    reset_date: '2026-05-14',
  }
  const now = '2026-04-14'
  const rules = cardRules(c, [c], [rolling], now)
  expect(rules[0]).toMatchObject({
    period_start_date: '2026-04-01',
    reset_date: '2026-07-01',
    used_amount: 0,
  })
  const p = benefitsForCard(
    c,
    rules,
    [tx('previous', '1', { date: '2026-03-30' }), tx('future', '1', { date: '2026-04-15' })],
    now,
  )[0]
  expect(p.items).toEqual([])
  expect(p.used).toBe(0)
})
it('recovers explicit issuer credits imported as one-sided Simplifi payments without counting real transfers', () => {
  const c = card('plat', '1', 'Amex Business Platinum')
  const ref = { source: 'Simplifi', neutral: 'Credit Card Payment' } as Charge['transfer_reference']
  const imported = {
    transfer_kind: 'one_sided' as const,
    transfer_group_id: 'group',
    transfer_reference: ref,
    exclude_from_totals: true,
    description: 'Credit Card Payment',
    categories: { name: 'Credit Card Payment' },
  }
  const airline = { ...imported, original_description: 'AMEX Airline Fee Credit', amount: -100 }
  const wireless = { ...imported, original_description: 'AMEX Wireless Credit', amount: -10 }
  const rows = [
    tx('a', '1', airline),
    tx('b', '1', airline),
    tx('c', '1', wireless),
    tx('manual', '1', { ...airline, transfer_kind: 'manual' }),
    tx('real', '1', { ...imported, original_description: 'PAYMENT THANK YOU' }),
    tx('pending', '1', { ...wireless, pending: true }),
  ]
  const result = benefitsForCard(c, cardRules(c, [c], [], today), rows, today)
  expect(result.find((p) => p.name === 'Airline Fee')?.items.map((t) => t.id)).toEqual(['a', 'b'])
  expect(result.find((p) => p.name === 'Wireless')?.items.map((t) => t.id)).toEqual(['c'])
})
