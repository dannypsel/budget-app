import { describe, expect, it } from 'vitest'
import {
  calendar,
  calendarCells,
  forecast,
  goalBalance,
  validGoalEdit,
  summarize,
  type Ledger,
} from './planLedger'
import type { Transaction } from '@/types/domain'
const start = '2026-02-01',
  prev = '2026-01-01',
  end = '2026-02-28'
const ledger: Ledger = {
  series: [
    {
      id: 'x',
      name: 'Pay',
      kind: 'Payroll',
      date: '2026-01-31',
      frequency: 'Monthly',
      gross: 10000,
      deductions: 2000,
      account: 'a',
      category: '',
    },
  ],
  months: {},
  exceptions: {},
  goals: [],
}
const events = calendar(ledger, start, end)
describe('Spending plan', () => {
  it('clamps a month end paycheck and reflects net pay once', () => {
    expect(events.map((e) => [e.date, e.net])).toEqual([[end, 8000]])
    const tx = { amount: -80 } as Transaction
    expect(summarize(ledger, start, prev, [{ ...events[0], link: 'pay' }], [tx], []).income).toBe(
      8000,
    )
  })
  it('tracks both transfer legs and ignores matched legs', () => {
    const transfer = { ...events[0], kind: 'Transfer' as const, destination: 'b' }
    expect(forecast([transfer], 'a', 10000, start, end).at(-1)?.balance).toBe(2000)
    expect(forecast([transfer], 'b', 0, start, end).at(-1)?.balance).toBe(8000)
    expect(forecast([{ ...transfer, link: 'x' }], 'a', 2000, start, end).at(-1)?.balance).toBe(2000)
  })
  it('reserves category headroom once, includes previous carry and releases unused funds', () => {
    const plan = {
      ...ledger,
      months: { [prev]: { carry: { Power: 500 } }, [start]: { people: { Power: 2000 } } },
    }
    const due = [...events, { ...events[0], kind: 'Bill' as const, net: 1000, category: 'Power' }]
    expect(summarize(plan, start, prev, due, [], []).available).toBe(6000)
    expect(
      summarize(
        { ...plan, months: { ...plan.months, [start]: { release: ['Power'] } } },
        start,
        prev,
        due,
        [],
        [],
      ).available,
    ).toBe(7500)
  })
  it('subtracts reserved savings without changing account balances', () => {
    const goals = [{ id: 'x', account: 'a', name: 'test', target: 1000, changes: { [start]: 500 } }]
    expect(summarize({ ...ledger, goals }, start, prev, events, [], []).available).toBe(7500)
    expect(forecast(events, 'a', 0, start, end).at(-1)?.balance).toBe(8000)
  })
  it('skips one occurrence and preserves future frequency', () => {
    const edited = { ...ledger, exceptions: { [events[0].key]: { skip: true } } }
    expect(summarize(edited, start, prev, calendar(edited, start, end), [], []).income).toBe(0)
    expect(calendar(edited, '2026-03-01', '2026-03-31')[0].date).toBe('2026-03-31')
  })
})

it('reserves a matched unclassified debit against the scheduled bill category', () => {
  const plan = { ...ledger, months: { [start]: { people: { Power: 2000 } } } }
  const bill = { ...events[0], kind: 'Bill' as const, category: 'Power', net: 900 }
  const before = summarize(plan, start, prev, [bill], [], [])
  const after = summarize(
    plan,
    start,
    prev,
    [{ ...bill, link: 'posted' }],
    [{ id: 'posted', amount: 10 } as Transaction],
    [],
  )
  expect(after.available).toEqual(before.available)
  expect(after.reserved).toEqual(1000)
  expect(after.spend).toEqual(1000)
})
it('handles a manually matched transfer before the bank marks its legs as transfers', () => {
  const transfer = {
    ...events[0],
    kind: 'Transfer' as const,
    destination: 'b',
    link: 'debit',
    second: 'credit',
  }
  const pair = [
    { id: 'debit', amount: 79 },
    { id: 'credit', amount: -79 },
  ] as Transaction[]
  expect(summarize(ledger, start, prev, [transfer], pair, []).available).toBe(0)
  const enabled = { ...ledger, months: { [start]: { transfers: true } } }
  expect(summarize(enabled, start, prev, [transfer], pair, []).available).toBe(-7900)
})
it('protects future releases and rejects double allocation of shared savings', () => {
  const goal = {
    id: 'g',
    account: 'a',
    name: 'Emergency',
    target: 9000,
    changes: { [start]: 8000, '2026-03-01': -6000 },
  }
  expect(goalBalance(goal, prev)).toBe(0)
  expect(validGoalEdit([goal], goal, prev, -100, 9000)).toBe(false)
  expect(validGoalEdit([goal], goal, start, -2001, 9000)).toBe(false)
  expect(validGoalEdit([goal], goal, start, -2000, 9000)).toBe(true)
  expect(validGoalEdit([goal], goal, prev, 1001, 9000)).toBe(false)
})
it('does not spend prior savings twice when reopened', () => {
  const plan = { ...ledger, months: { [prev]: { carry: { Power: 1200 } } } }
  for (let i = 0; i < 2; i++) {
    const totals = summarize(plan, start, prev, [], [], [])
    expect(totals.available).toBe(0)
    expect(totals.reserved).toBe(1200)
  }
})

it('fills exactly the calendar weeks intersecting a month including leap day', () => {
  const cells = calendarCells('2024-02-01', '2024-02-29')
  expect(cells.length).toBe(35)
  expect(cells[0]).toBe('2024-01-28')
  expect(cells.at(-1)).toBe('2024-03-02')
  expect(cells).toContain('2024-02-29')
  expect(calendarCells(start, end)).toHaveLength(28)
})
describe('planned category allocation', () => {
  const health = { id: 'h', parent_id: null, name: 'Health' }
  const dentist = { id: 'd', parent_id: 'h', name: 'Dentist' }
  const tree = [health, dentist]
  const tx = { amount: 226.8, categories: dentist } as Transaction
  const plan = (transactions: Transaction[], people = { Health: 25000 }) =>
    summarize({ ...ledger, months: { [start]: { people } } }, start, prev, [], transactions, [], undefined, tree)
  it('counts child spending once', () => {
    expect(plan([tx]).rows[0].actual).toBe(22680)
    const split = { amount: 30, transaction_splits: [
      { amount: 20, categories: dentist }, { amount: 10, categories: health },
    ] } as Transaction
    const targets = { Health: 25000, Dentist: 5000 }
    expect(plan([split], targets).rows.map(r => r.posted)).toEqual([1000, 2000])
    expect(plan([split]).rows[0].posted).toBe(3000)
  })
  it('nets categorized incoming credits but preserves linked transfers and payments', () => {
    const credit = { amount: -20, plaid_category: 'TRANSFER_IN', is_reimbursement: true,
      categories: { ...dentist, kind: 'spend' } } as Transaction
    expect(plan([tx,credit]).rows[0].actual).toBe(20680)
    expect(plan([{ ...credit, transfer_group_id: 'linked' }]).spend).toBe(0)
    expect(plan([tx, { ...credit, is_reimbursement: false }]).rows[0].posted).toBe(20680)
    expect(plan([{ ...credit, categories: { ...credit.categories!, name: 'Credit Card Payment' } }]).spend).toBe(0)
  })
  it.each([
    ['Travel', -291.62, 537.01, 24539],
    ['Dining & Drinks', -110, 2416.25, 230625],
  ] as const)('includes a recategorized credit in %s totals and details', (name, amount, spent, net) => {
    const categories = { name, kind: 'spend' }
    const purchase = { id: 'purchase', amount: spent, categories } as Transaction
    const credit = { id: 'credit', plaid_category: 'TRANSFER_IN', amount, is_reimbursement: false, categories } as Transaction
    const calculate = (row: Transaction) => summarize(
      { ...ledger, months: { [start]: { people: { [name]: 60000 } } } },
      start, prev, [], [purchase, row], [],
    )
    const totals = calculate(credit)
    expect(totals.income).toBe(0)
    expect(totals.spend).toBe(net)
    expect(totals.rows[0].posted).toBe(net)
    expect(totals.rows[0].entries.map(e => e.transaction.id)).toEqual(['purchase', 'credit'])
    for (const excluded of [
      { ...credit, categories: null },
      { ...credit, categories: { ...credit.categories!, name: 'Transfer' } },
      { ...credit, transfer_group_id: 'linked' },
      { ...credit, exclude_from_totals: true },
    ]) expect(calculate(excluded).rows[0].entries).toHaveLength(1)
  })
})

describe('spending plan sections', () => {
  const mortgage = { id: 'payment', amount: 3095.17, categories: { name: 'Mortgage' } } as Transaction
  const bill = { ...events[0], kind: 'Bill' as const, link: mortgage.id, category: 'Mortgage', net: 300000 }
  it('counts a mortgage once with or without a matched reminder', () => {
    for (const reminders of [[], [bill]]) {
      const result = summarize(ledger, start, prev, reminders, [mortgage], [])
      expect(result.bills).toBe(309517)
      expect(result.paidBills).toHaveLength(1)
      expect(result.otherEntries).toHaveLength(0)
      expect(result.other).toBe(0)
      expect(result.available).toBe(-309517)
    }
  })
  it('excludes covered descendants and itemizes only unplanned portions of splits', () => {
    const plan = { ...ledger, months: { [start]: { people: { Health: 25000 } } } }
    const health = { id: 'h', name: 'Health', parent_id: null }
    const dentist = { id: 'd', name: 'Dentist', parent_id: 'h' }
    const transactions = [
      { amount: 226.8, categories: dentist },
      { amount: 40, transaction_splits: [
        { categories: dentist, amount: 30 }, { categories: { name: 'Books' }, amount: 10 },
      ] },
    ] as Transaction[]
    const result = summarize(plan, start, prev, [], transactions, [], undefined, [health, dentist])
    expect(result.otherEntries).toMatchObject([{ category: 'Books', amount: 1000 }])
    expect(result.rows[0].posted).toBe(25680)
    expect(result.other).toBe(1000)
    expect(result.overspending).toBe(680)
    expect(result.rows[0].entries.map(e => e.amount)).toEqual([22680, 3000])
    expect(result.available).toBe(-26680)
  })
})
