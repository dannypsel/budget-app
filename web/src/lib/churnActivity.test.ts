import { it, expect } from 'vitest'
import {
  benefits,
  creditCards,
  creditGroup,
  byOpening,
  day90,
  renewal,
  spendBreakdown,
  type Charge,
} from './churnActivity'
import type { ChurnCard, ChurnCredit } from '@/types/domain'
const today = '2026-12-28'
const tx = (id: string, amount: number, extra: Partial<Charge> = {}) =>
  ({
    id,
    amount,
    merchant_name: 'Example Hotel',
    date: today,
    effective_date: today,
    pending: false,
    ...extra,
  }) as Charge
const rule = {
  id: 'a',
  credit_name: 'Fine Hotels + Resorts Credit',
  amount: 100,
  used_amount: 0,
  auto_detect: true,
  frequency: 'monthly',
  reset_date: '2027-01-01',
  detect_merchant_keywords: ['example', 'hotel credit reimbursement'],
} as ChurnCredit
it('separates pending and excludes fees, transfers, hidden purchases and out of window charges', () => {
  const result = spendBreakdown(
    [
      tx('a', 101.25),
      tx('b', -10),
      tx('c', 10.5, { pending: true }),
      tx('d', 500, { merchant_name: 'Annual Fee' }),
      tx('e', 50, { hidden: true }),
      tx('f', -300, { categories: { name: 'Credit Card Payment' } }),
      tx('g', 240, { effective_date: '2027-01-01' }),
      tx('h', 10, { transfer_group_id: 'transfer' }),
    ],
    today,
    today,
  )
  expect(result).toMatchObject({ posted: 91.25, pending: 10.5, qualifying: 101.75 })
})
it('uses local calendar dates through leap years', () => {
  expect(day90('2026-09-11')).toBe('2026-12-10')
  expect(renewal({ opened_date: '2024-02-29' } as ChurnCard)).toBe('2025-02-28')
  expect(day90(null)).toBeNull()
})
it('keeps unknown dates last', () => {
  const cards = [
    { id: 'x', card_name: 'Business Platinum', opened_date: null },
    { id: 'y', card_name: 'Gold', opened_date: '2026-11-30' },
  ] as ChurnCard[]
  expect(cards.sort(byOpening)[0].id).toBe('y')
})
it('nets refunds, caps expected amounts and ignores pending and old purchases', () => {
  const rows = [
    tx('1', 100),
    tx('2', -30),
    tx('3', 90, { pending: true }),
    tx('4', 200, { date: '2026-11-30' }),
  ]
  expect(benefits([{ ...rule, used_amount: 20 }], rows, today, {})[0].expected).toBe(50)
  expect(benefits([rule], [tx('1', 500)], today, {})[0].expected).toBe(100)
  expect(benefits([rule], rows, today, { a: '' })[0].expected).toBe(0)
  expect(benefits([rule, { ...rule, id: 'b' }], rows, today, {})[0].expected).toBe(0)
})
it('never duplicates a confirmed posting or revives dismissed, manual or hidden credits', () => {
  const rows = [tx('1', -60, { merchant_name: 'Platinum Hotel Credit' })]
  expect(benefits([rule], rows, today, {})[0].used).toBe(60)
  expect(
    benefits([{ ...rule, used_amount: 60, detected_transaction_ids: ['1'] }], rows, today, {})[0]
      .used,
  ).toBe(60)
  expect(
    benefits([{ ...rule, detection_dismissed_transaction_ids: ['1'] }], rows, today, {})[0].used,
  ).toBe(0)
  expect(benefits([{ ...rule, detection_source: 'manual' }], rows, today, {})[0].used).toBe(0)
  expect(benefits([{ ...rule, is_hidden: true }], rows, today, {})).toHaveLength(0)
})
it('keeps unconfigured statement credits separate and skips pending postings', () => {
  expect(
    benefits(
      [],
      [
        tx('1', -10, { merchant_name: 'AMEX Wireless Credit' }),
        tx('2', -30, { merchant_name: 'AMEX Wireless Credit', pending: true }),
      ],
      today,
      {},
    ),
  ).toMatchObject([{ used: 10, name: 'Wireless' }])
})
it('shows the impact of issuer credits separately from ordinary refunds', () => {
  const x = spendBreakdown(
    [tx('a', 500), tx('b', -45), tx('c', -150, { merchant_name: 'Dell Statement Credit Benefit' })],
    today,
    today,
  )
  expect(x.posted).toBe(455)
  expect(x.benefitTotal).toBe(150)
})
it('preserves qualifying purchases for recognized issuer benefits only', () => {
  const x = spendBreakdown(
    [
      tx('1', 200),
      tx('2', -200, { description: 'AMEX Airline Fee Credit' }),
      tx('3', -12, { description: 'Hotel credit' }),
      tx('4', -100, { description: 'Platinum Hotel Credit', pending: true }),
      tx('5', -5, { description: 'Dell refund' }),
    ],
    today,
    today,
  )
  expect(x).toMatchObject({ posted: 183, benefitTotal: 200, qualifying: 183, pending: 0 })
  expect(x.lines[1].label).toBe('Benefit credit')
})
it('keeps separate physical cards for one owner and hides optional benefits by default', () => {
  const cards = ['01', '02', '03', '04'].map(
    (id) =>
      ({
        id,
        owner_name: 'Alex',
        card_name: 'Amex Platinum Business',
        opened_date: '2026-' + id + '-01',
      }) as ChurnCard,
  )
  const rs = cards.map((c) => ({
    ...rule,
    card_id: c.id,
    credit_name: c.id === '04' ? 'CLEAR Plus Credit' : 'Dell Credit',
  }))
  rs.push({ ...rule, card_id: '04', credit_name: 'Global Entry / TSA PreCheck' })
  expect(
    creditCards(cards, rs)
      .filter((c) => creditGroup(c) === 'Business Platinum')
      .map((c) => c.id),
  ).toEqual(['03', '02', '01'])
  expect(creditCards(cards, rs, true)).toHaveLength(4)
})

it('uses the edited PocketLens category even with conflicting bank data', () => {
  const payment = {
    ...tx('1', 11500, { pending: true }),
    plaid_category_detail: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
  }
  const calculate = (name: string) =>
    spendBreakdown(
      [
        tx('2', 8333.7),
        { ...payment, categories: { name } },
        tx('3', 212.75, { pending: true, categories: { name: 'Federal Tax' } }),
      ],
      today,
      today,
    )
  expect(calculate('Credit Card Payment').pending).toBe(212.75)
  expect(calculate('Federal Tax')).toMatchObject({
    posted: 8333.7,
    pending: 11712.75,
    qualifying: 20046.45,
  })
  expect(calculate('Transfer').qualifying).toBe(8546.45)
})
it('counts uncategorized debits provisionally and keeps benefit credits out of refunds', () => {
  const rows = [
    { ...tx('a', 7435), plaid_category_detail: 'TRANSFER_OUT_OTHER_TRANSFER_OUT' },
    tx('b', 7601.57),
    tx('c', -20, {
      description: 'FLEXIBLE BUSINESS CREDIT',
      categories: { name: 'Dining & Drinks' },
    }),
    tx('d', -16.17, { description: 'FLEXIBLE BUSINESS CREDIT' }),
    tx('e', 375, { description: 'MEMBERSHIP FEE', categories: { name: 'Fees & Charges' } }),
  ]
  expect(spendBreakdown(rows, today, today)).toMatchObject({
    posted: 15036.57,
    benefitTotal: 36.17,
  })
})
it('applies split categories without counting the parent or retired holds', () => {
  const result = spendBreakdown(
    [
      tx('a', 100, {
        transaction_splits: [
          { id: 'rent', amount: 70, categories: { name: 'Rent' } },
          { id: 'payment', amount: 30, categories: { name: 'Credit Card Payment' } },
        ],
      }),
      tx('b', 100, { pending: true, pending_retired: true }),
    ],
    today,
    today,
  )
  expect(result).toMatchObject({ posted: 70, qualifying: 70, pending: 0 })
  expect(result.lines.map((l) => l.label)).toEqual(['Purchase', 'Payment'])
})
