import { expect, it } from 'vitest'
import { importPlan, readPlan } from './planImport'
import { calendar, summarize, replaceSeries, type Ledger } from './planLedger'
import { rolloverAt } from './rollover'
import type { Transaction } from '@/types/domain'

const empty: Ledger = { months: {}, series: [], exceptions: {}, goals: [] }
const plan = readPlan(
  JSON.stringify({
    month: '2026-02',
    targets: [{ category: 'Food', name: 'Groceries', amount: 45, rollover: true }],
    reminders: [
      { name: 'Insurance', date: '2026-02-28', kind: 'Bill', amount: 100, frequency: 'Yearly' },
    ],
  }),
)
it('requires explicit selection and account mapping before applying imports', () => {
  const form = new FormData()
  expect(() => importPlan(empty, plan, form, ['checking'])).toThrow()
  form.set('reminder0', 'on')
  expect(() => importPlan(empty, plan, form, ['checking'])).toThrow()
  form.set('account0', 'checking')
  form.set('target0', 'on')
  const next = importPlan(empty, plan, form, ['checking'])
  expect(next.months['2026-02-01'].rules?.Food?.nickname).toBe('Groceries')
  expect(() => importPlan(next, plan, form, ['checking'])).toThrow(/Already scheduled/)
  expect(calendar(next, '2027-01-01', '2027-12-31').map((x) => x.date)).toEqual(['2027-02-28'])
  expect(empty.months).toEqual({})
  const [occurrence] = calendar(next, '2027-02-01', '2027-02-28')
  const ended = replaceSeries(next, occurrence)
  expect(calendar(ended, '2026-02-01', '2027-02-28')).toHaveLength(1)
  expect(() =>
    replaceSeries({ ...next, exceptions: { [occurrence.key]: { link: 'posted' } } }, occurrence),
  ).toThrow(/Unlink/)
})
it('prevents transfers and spending refunds inflating plan income', () => {
  const rows = [
    { id: 'a', amount: -300, categories: { name: 'Transfer' } },
    { id: 'b', amount: -20, categories: { kind: 'spend', name: 'Food' } },
    { id: 'c', amount: -45, plaid_category: 'TRANSFER_IN' },
    { id: 'd', amount: -100, categories: { kind: 'income', name: 'Wages' } },
    { id: 'e', amount: 10 },
  ] as Transaction[]
  const result = summarize(
    { ...empty, months: { '2026-02-01': { excludedRows: ['e'] } } },
    '2026-02-01',
    '2026-01-01',
    [],
    rows,
    [],
  )
  expect(result.income).toBe(10000)
  expect(result.spend).toBe(-2000)
  expect(result.excluded.map((x) => x.id)).toEqual(['e'])
})

function withOpening(openingRollover: unknown, rollover = true) {
  return readPlan(
    JSON.stringify({
      month: '2026-12',
      targets: [{ category: 'Food', amount: 50, rollover, openingRollover }],
    }),
  )
}
it.each([0, -61.28, 105.09])(
  'imports opening rollover %s once and carries the net to January',
  (value) => {
    const form = new FormData()
    form.set('target0', 'on')
    const initial = importPlan(empty, withOpening(72), form, [])
    const next = importPlan(initial, withOpening(value), form, [])
    const imported = importPlan(next, withOpening(value), form, [])
    const opening = Math.round(value * 100)
    const december = summarize(
      imported,
      '2026-12-01',
      '2026-11-01',
      [],
      [],
      [],
      new Map([['Food', 999]]),
    )
    expect(december.rows[0]).toMatchObject({ rollover: opening, target: 5000 + opening })
    const history = [
      { amount: 15.01, effective_date: '2026-12-12', categories: { name: 'Food' } },
      { amount: 7, effective_date: '2026-12-13', categories: { name: 'Food' }, pending: true },
    ] as Transaction[]
    const carry = rolloverAt(imported, '2027-01-01', history, () => true)
    expect(carry.get('Food')).toBe(5000 + opening - 1501)
    expect(initial.months['2026-12-01'].rollover?.Food).toBe(7200)
  },
)
it('rejects invalid starting amounts or a starting balance without a rollover rule', () => {
  for (const value of ['4.75', null, -1.001, 1e10]) {
    expect(() => withOpening(value)).toThrow(/Opening rollover/)
  }
  expect(() => withOpening(0, false)).toThrow(/Opening rollover/)
  expect(() =>
    readPlan(
      JSON.stringify({
        month: '2026-01',
        targets: [{ category: 'Food', amount: 50, openingRollover: 20 }],
      }),
    ),
  ).toThrow(/Opening rollover/)
})
