import { rulesAt, type TargetRule } from './expenseTargets'
import { daysBetween, parseLocalDate, toISODate } from './dates'
import { isTransferCategory, planAmount, type Category, type Transaction, type Budget } from '@/types/domain'

export type Series = {
  id: string
  name: string
  date: string
  account: string
  destination?: string
  kind: 'Bill' | 'Subscription' | 'Transfer' | 'Payroll' | 'Refund'
  frequency: 'Once' | 'Weekly' | 'Biweekly' | 'Monthly' | 'Quarterly' | 'Yearly'
  gross: number
  deductions: number
  taxes?: number
  benefits?: number
  category: string
  end?: string
}
type Exception = {
  excludeReports?: boolean
  name?: string
  excluded?: boolean
  skip?: boolean
  amount?: number
  link?: string
  second?: string
}
type Goal = {
  id: string
  name: string
  target: number
  account: string
  changes: Record<string, number>
}
type Preferences = {
  rules?: Record<string, TargetRule | null>
  rollover?: Record<string, number>
  skip?: string[]
  excludedRows?: string[]
  income?: number
  transfers?: boolean
  people?: Record<string, number>
  release?: string[]
  carry?: Record<string, number>
}
export type Ledger = {
  autoRelease?: boolean
  series: Series[]
  exceptions: Record<string, Exception>
  goals: Goal[]
  months: Record<string, Preferences>
}
export type Event = Series & Exception & { key: string; net: number }
export const cents = (n: number) => Math.round(n * 100)
export function calendar(plan: Ledger, start: string, end: string) {
  const events: Event[] = []
  const cursor = parseLocalDate(start)
  for (let day = start; day <= end; cursor.setDate(cursor.getDate() + 1), day = toISODate(cursor)) {
    for (const s of plan.series) {
      if (day < s.date || (s.end && day > s.end)) continue
      const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate()
      const months =
        (cursor.getFullYear() - Number(s.date.slice(0, 4))) * 12 +
        cursor.getMonth() +
        1 -
        Number(s.date.slice(5, 7))
      const interval = s.frequency === 'Quarterly' ? 3 : s.frequency === 'Yearly' ? 12 : 1
      const matches =
        s.frequency === 'Once'
          ? day === s.date
          : ['Monthly', 'Quarterly', 'Yearly'].includes(s.frequency)
            ? months % interval === 0 &&
              cursor.getDate() === Math.min(last, Number(s.date.slice(-2)))
            : daysBetween(s.date, day) % (s.frequency === 'Weekly' ? 7 : 14) === 0
      if (!matches) continue
      const key = s.id + '@' + day
      const exception = plan.exceptions[key]
      events.push({
        ...s,
        ...exception,
        date: day,
        key,
        net: exception?.amount ?? s.gross - s.deductions,
      })
    }
  }
  return events
}

export function goalBalance(goal: Goal, month: string) {
  return Object.entries(goal.changes).reduce(
    (sum, [date, change]) => sum + (date <= month ? change : 0),
    0,
  )
}

// Respect already scheduled releases and reservations when editing an earlier month.
export function validGoalEdit(
  goals: Goal[],
  goal: Goal,
  start: string,
  delta: number,
  balance: number | null,
) {
  const linked = goals.filter((g) => g.account === goal.account)
  const checkpoints = new Set([
    start,
    ...linked.flatMap((g) => Object.keys(g.changes).filter((day) => day > start)),
  ])
  for (const month of checkpoints) {
    if (delta < 0 && goalBalance(goal, month) + delta < 0) return false
    if (
      delta > 0 &&
      (balance == null || linked.reduce((s, g) => s + goalBalance(g, month), 0) + delta > balance)
    )
      return false
  }
  return true
}

export function forecast(
  events: Event[],
  account: string,
  balance: number,
  start: string,
  end: string,
) {
  const result = []
  const changes = new Map<string, number>()
  for (const e of events) {
    if (e.skip) continue
    let delta = 0
    if (e.account === account && !e.link)
      delta += e.kind === 'Payroll' || e.kind === 'Refund' ? e.net : -e.net
    if (e.destination === account && !e.second) delta += e.net
    if (delta) changes.set(e.date, (changes.get(e.date) ?? 0) + delta)
  }
  const cursor = parseLocalDate(start)
  for (let day = start; day <= end; cursor.setDate(cursor.getDate() + 1), day = toISODate(cursor)) {
    const delta = changes.get(day) ?? 0
    balance += delta
    result.push({ day, balance, delta })
  }
  return result
}
// Linked transfers stay excluded until unlinked. For everything else the
// current PocketLens category takes precedence over the original bank label.
export function planTransfer(t: Transaction) {
  if (t.transfer_group_id) return true
  const name = t.categories?.name.trim()
  if (name && /^(transfers?|credit card payments?)$/i.test(name)) return true
  if (name && !/^uncategorized$/i.test(name)) return false
  if (t.transaction_splits?.some((part) => part.categories?.kind === 'spend')) return false
  return !t.transfer_opt_out && isTransferCategory(t)
}
export function planIncome(t: Transaction) {
  return (
    !planTransfer(t) &&
    !t.is_reimbursement &&
    t.amount < 0 &&
    t.categories?.kind !== 'spend' &&
    !t.transaction_splits?.some((part) => part.categories?.kind === 'spend')
  )
}
function spendCents(t: Transaction) {
  const value = cents(planAmount(t))
  return t.is_reimbursement ? -Math.abs(value) : value
}
// Change future reminders by splitting a series at the selected date. Never
// discard matched entries or leave old transaction IDs reserved invisibly.
export function replaceSeries(plan: Ledger, from: Event, next?: Series) {
  const date = parseLocalDate(from.date)
  date.setDate(date.getDate() - 1)
  const series = plan.series.flatMap((s) =>
    s.id !== from.id ? [s] : s.date < from.date ? [{ ...s, end: toISODate(date) }] : [],
  )
  const exceptions = { ...plan.exceptions }
  for (const [key, patch] of Object.entries(exceptions)) {
    if (!key.startsWith(from.id + '@') || key.slice(-10) < from.date) continue
    if (patch.link || patch.second)
      throw Error('Unlink matched entries on or after this date before changing the series.')
    delete exceptions[key]
  }
  if (next) {
    if (next.date < from.date)
      throw Error('The new series must start on or after the selected reminder.')
    series.push(next)
  }
  return { ...plan, series, exceptions }
}

export type PlanCategories = readonly Pick<Category, 'id' | 'parent_id' | 'name'>[]

// Targets use category names. Assign each amount to its closest planned ancestor once.
function targetLookup(tree: PlanCategories, targets: ReadonlySet<string>) {
  const names = new Map(tree.map(c => [c.id, c.name]))
  const parents = new Map(tree.map(c => [c.name, c.parent_id ? names.get(c.parent_id) : undefined]))
  return (name: string) => {
    const seen = new Set<string>()
    let current: string | undefined = name
    while (current && !seen.has(current)) {
      if (targets.has(current)) return current
      seen.add(current)
      current = parents.get(current)
    }
    return undefined
  }
}

export function summarize(
  plan: Ledger,
  start: string,
  prev: string,
  events: Event[],
  txns: Transaction[],
  budgets: Budget[],
  balances = new Map<string, number>(),
  tree: PlanCategories = [],
) {
  const pref = plan.months[start] ?? {}
  // A manually matched transfer can precede the bank detecting its pair.
  const transfers = new Set(
    events
      .filter((e) => e.kind === 'Transfer' && !e.skip)
      .flatMap((e) => [e.link, e.second])
      .filter(Boolean),
  )
  const categories = new Map(
    events
      .filter((e) => !e.skip && !e.excluded && e.link && e.category)
      .map((e) => [e.link, e.category]),
  )
  const choices = new Set([
    ...(pref.excludedRows ?? []),
    ...events.filter((e) => e.excluded && e.link).map((e) => e.link!),
  ])
  const candidates = txns.filter(
    (t) => !t.hidden && !planTransfer(t) && !t.exclude_from_totals && !transfers.has(t.id),
  )
  const excluded = candidates.filter((t) => choices.has(t.id))
  const tx = candidates.filter((t) => !choices.has(t.id))
  const incomeTx = tx.filter(planIncome)
  const spendTx = tx.filter((t) => !planIncome(t))
  let income = incomeTx.reduce((sum, t) => sum - spendCents(t), 0)
  const spend = spendTx.reduce((sum, t) => sum + spendCents(t), 0)
  const targets = new Map(budgets.map((b) => [b.category, cents(b.target)]))
  const rules = rulesAt(plan, start)
  for (const [name, rule] of rules) {
    if (rule) targets.set(name, rule.amount)
    else targets.delete(name)
  }
  for (const [name, amount] of Object.entries(pref.people ?? {})) targets.set(name, amount)
  const incoming = new Map(Object.entries(plan.months[prev]?.carry ?? {}))
  for (const [name, value] of incoming) {
    if (!targets.has(name) && value && !rules.has(name)) targets.set(name, 0)
  }
  for (const name of pref.skip ?? []) targets.delete(name)
  const lookup = targetLookup(tree, new Set(targets.keys()))
  const used = new Map<string, number>()
  type Entry = { transaction: Transaction; category: string; amount: number }
  const plannedEntries = new Map<string, Entry[]>()
  const otherEntries: Entry[] = []
  const paidBills: Entry[] = []
  const billLinks = new Set(events.filter(e => e.kind === 'Bill' && !e.skip && !e.excluded && e.link).map(e => e.link))
  // Allocate each split once. A specific target takes precedence over automatic bill routing.
  function allocate(category: string, amount: number, transaction?: Transaction) {
    const target = lookup(category)
    if (target) {
      used.set(target, (used.get(target) ?? 0) + amount)
      if (transaction) {
        const entries = plannedEntries.get(target) ?? []
        entries.push({ transaction, category, amount })
        plannedEntries.set(target, entries)
      }
    } else if (transaction) {
      const bill = billLinks.has(transaction.id) || category.trim().toLowerCase() === 'mortgage'
      const entries = bill ? paidBills : otherEntries
      entries.push({ transaction, category, amount })
    }
  }
  for (const t of spendTx) {
    if (t.transaction_splits?.length)
      for (const part of t.transaction_splits.filter(s => !s.exclude_from_totals))
        allocate(
          part.categories?.name ?? '',
          t.is_reimbursement ? -Math.abs(cents(part.amount)) : cents(part.amount),
          t,
        )
    else allocate(categories.get(t.id) ?? t.categories?.name ?? '', spendCents(t), t)
  }
  const posted = new Map(used)
  let outstanding = 0
  for (const e of events) {
    if (e.skip || e.excluded) continue
    if (e.kind === 'Transfer') {
      if (pref.transfers) {
        const debit = e.link ? txns.find((t) => t.id === e.link) : undefined
        outstanding += debit ? cents(debit.amount) : e.net
      }
    } else if (!e.link) {
      if (e.kind === 'Payroll') income += e.net
      else if (e.kind === 'Refund') outstanding -= e.net
      else {
        outstanding += e.net
        allocate(e.category, e.net)
      }
    }
  }
  income = pref.income ?? income
  const goals = plan.goals.reduce((s, g) => s + (g.changes[start] ?? 0), 0)
  const closedMonth = start.slice(0, 7) < toISODate(new Date()).slice(0, 7)
  const rows = Array.from(targets, ([name, base]) => {
    const rule = rules.get(name)
    const legacy = incoming.get(name) ?? 0
    const rollover = rule?.rollover
      ? (pref.rollover?.[name] ?? balances.get(name) ?? legacy)
      : legacy
    const target = base + rollover
    const actual = used.get(name) ?? 0
    const remaining = Math.max(0, target - actual)
    return {
      name,
      base,
      rule,
      rollover,
      target,
      actual,
      entries: plannedEntries.get(name) ?? [],
      posted: posted.get(name) ?? 0,
      remaining,
      autoReleased: !!(plan.autoRelease && closedMonth && !rule?.rollover),
      reserve:
        pref.release?.includes(name) || (plan.autoRelease && closedMonth && !rule?.rollover)
          ? 0
          : remaining,
    }
  })
  const reserved = rows.reduce((sum, row) => sum + row.reserve, 0)
  // Carried cash was already reserved in the prior period. Its matching
  // increase to this month's target must not charge new income twice.
  const broughtForward = rows.reduce((s, r) => s + r.rollover, 0)
  const available = income + broughtForward - spend - outstanding - goals - reserved
  // Paid bills are already in spend. Move them between sections only.
  const paid = paidBills.reduce((sum, entry) => sum + entry.amount, 0)
  const bills = outstanding + paid
  // Display excess separately without changing the amount deducted from available cash.
  const overspending = rows.reduce((sum, r) => sum + Math.max(0, r.posted - r.target), 0)
  const other = spend - paid - rows.reduce((sum, r) => sum + r.posted, 0)
  return {
    bills,
    overspending,
    other,
    otherEntries,
    paidBills,
    available,
    broughtForward,
    goals,
    income,
    spend,
    outstanding,
    reserved,
    rows,
    incomeTx,
    spendTx,
    excluded,
  }
}

export function calendarCells(start: string, end: string) {
  const first = parseLocalDate(start)
  const offset = first.getDay()
  const count = Math.ceil((offset + 1 + daysBetween(start, end)) / 7) * 7
  return Array.from({ length: count }, (_, i) =>
    toISODate(new Date(first.getFullYear(), first.getMonth(), i + 1 - offset)),
  )
}
