import { it, expect } from 'vitest'
import { statement, watch, mergeBills, alerts, suggestedWatches } from './ledger'
import type { Transaction } from '@/types/domain'
import type { Prefs } from './reviewPrefs'
const row = (id: string, amount: number, pending = false) =>
  ({
    id,
    merchant_name: 'Market',
    amount,
    pending,
    date: '2026-06-02',
    effective_date: '2026-06-02',
  }) as Transaction
const rows = [row('a', 20.01), row('b', -10), row('c', 150, true)]
it('balances to cents and separates pending entries', () => {
  const r = statement(rows, '2026-06-01', '2026-06-30', 100, false, [])
  expect(r.items.map((i) => i.running)).toEqual([79.99, 89.99, 89.99])
  expect(r.items.at(-1)?.cleared).toBe(false)
})
it('reverses credit card sign and respects unchecked rows and dates', () => {
  expect(statement(rows, '2026-06-01', '2026-06-30', 100, true, ['b']).balance).toBe(120.01)
  expect(statement(rows, '2026-06-03', '2026-06-30', 100, true, []).balance).toBe(100)
})
it('matches watchlist spending with drilldown and removes transfers', () => {
  const r = watch([...rows, { ...row('d', 250), transfer_group_id: 'g' }], 'market', '2026-06-15')
  expect(r.current).toBe(170.01)
  expect(r.projection).toBeCloseTo(340.02)
  expect(r.hits.map((t) => t.id)).toEqual(['a', 'c'])
})
const bill = {
  id: '1',
  due: '2026-06-02',
  name: 'Power',
  account: 'a',
  amount: 30,
}
it('updates bills idempotently and rejects invalid data', () => {
  expect(mergeBills([bill], [{ ...bill, amount: 45 }], ['a'])).toEqual([{ ...bill, amount: 45 }])
  expect(() => mergeBills([bill], [{ ...bill, due: '2026-02-30' }], ['a'])).toThrow()
  expect(() => mergeBills([bill], [bill], ['b'])).toThrow()
})
it('derives a single warning per condition, clearing on recovery', () => {
  const p = {
    low: '50',
    due: '2',
    high: '200',
    bills: [bill],
    closed: [],
  } as unknown as Prefs
  const a = {
    id: 'a',
    name: 'checking',
    type: 'depository',
    currentBalance: 42,
  }
  expect(alerts(p, [a], 220, '2026-06-01')).toHaveLength(3)
  expect(alerts(p, [{ ...a, currentBalance: 100 }], 100, '2026-05-15')).toEqual([])
})

it('keeps dashboard thresholds while paused, muted or private', () => {
  const p = {
    low: '20',
    high: '100',
    due: '2',
    bills: [bill],
    closed: [],
  } as unknown as Prefs
  const accounts = [{ id: 'a', type: 'depository', name: 'Secret', currentBalance: 12 }]
  expect(alerts({ ...p, alertsPaused: true }, accounts, 110, '2026-06-01')).toEqual([])
  const privateItems = alerts(
    { ...p, discreetAlerts: true, mutedRules: ['high'] },
    accounts,
    110,
    '2026-06-01',
  )
  expect(privateItems.map((item) => item.label)).toEqual([
    'A deposit account is below your minimum.',
    'A bill due 2026-06-02',
  ])
  expect(alerts(p, accounts, 110, '2026-06-01')).toHaveLength(3)
})

it('suggests only observed spending and skips existing watch terms', () => {
  const txns = [
    row('a', 25),
    { ...row('b', 31), merchant_name: 'Groceries' },
    { ...row('c', 91), merchant_name: 'Transfer', transfer_group_id: 'x' },
    { ...row('d', 91), merchant_name: 'Hidden', hidden: true },
  ]
  expect(suggestedWatches(txns, [])).toEqual(['Groceries', 'Market'])
  expect(suggestedWatches(txns, ['groceries'])).toEqual(['Market'])
})
