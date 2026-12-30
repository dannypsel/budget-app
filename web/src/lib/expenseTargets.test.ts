import { it, expect } from 'vitest'
import type { Transaction } from '@/types/domain'
import { editTarget } from './expenseTargets'
import { summarize, type Ledger } from './planLedger'
import { rolloverAt } from './rollover'
const jan = '2026-01-01',
  feb = '2026-02-01',
  mar = '2026-03-01'
const empty: Ledger = { months: {}, series: [], exceptions: {}, goals: [] }
const rule = { nickname: 'Food', amount: 10000, rollover: true }
const plan = editTarget(empty, jan, 'Food', { kind: 'series', category: 'Food', rule })
function summary(ledger: Ledger, month: string, history: Transaction[] = []) {
  return summarize(
    ledger,
    month,
    month === mar ? feb : jan,
    [],
    [],
    [],
    rolloverAt(ledger, month, history, () => true),
  )
}
function spent(amount: number, effective_date = jan) {
  return { amount, effective_date, categories: { name: 'Food' } } as Transaction
}
it('recalculates signed rollover across skipped visits and avoids double reservation', () => {
  const history = [spent(120), spent(40, feb)]
  expect(summary(plan, feb, history).rows[0].rollover).toBe(-2000)
  expect(summary(plan, mar, history).rows[0].rollover).toBe(4000)
  expect(summary(plan, mar, history).available).toBe(-10000)
  const reset = editTarget(plan, feb, 'Food', { kind: 'rollover', amount: 0 })
  expect(summary(reset, mar, history).rows[0].rollover).toBe(6000)
  expect(summary(plan, mar, history).rows[0].rollover).toBe(4000)
})
it('keeps a target override and released funds local to the selected month', () => {
  const plain = editTarget(plan, jan, 'Food', {
    kind: 'series',
    category: 'Food',
    rule: { ...rule, rollover: false },
  })
  const changed = editTarget(plain, feb, 'Food', { kind: 'month', amount: 6500 })
  expect(summary(changed, feb).reserved).toBe(6500)
  const released = editTarget(changed, feb, 'Food', { kind: 'release' })
  expect(summary(released, feb).reserved).toBe(0)
  expect(summary(released, mar).reserved).toBe(10000)
  const skipped = editTarget(changed, feb, 'Food', { kind: 'skip' })
  expect(summary(skipped, feb).rows).toHaveLength(0)
  expect(summary(skipped, mar).rows).toHaveLength(1)
})
it('moves and ends a series without rewriting earlier targets', () => {
  const moved = editTarget(plan, feb, 'Food', { kind: 'series', category: 'Dining', rule })
  const ended = editTarget(moved, mar, 'Dining', { kind: 'end' })
  expect(summary(ended, jan).rows.map((r) => r.name)).toEqual(['Food'])
  expect(summary(ended, feb).rows.map((r) => r.name)).toEqual(['Dining'])
  expect(summary(ended, mar).rows).toHaveLength(0)
})

it('includes descendants when carrying a parent balance forward', () => {
  const tree = [
    { id: 'f', name: 'Food', parent_id: null },
    { id: 'c', name: 'Coffee', parent_id: 'f' },
  ]
  const coffee = { ...spent(15), categories: tree[1] } as Transaction
  expect(rolloverAt(plan, feb, [coffee], () => true, tree).get('Food')).toBe(8500)
})
