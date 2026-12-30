import { historyStart } from './expenseTargets'
import { calendar, summarize, type Ledger, type PlanCategories } from './planLedger'
import { monthBounds, parseLocalDate, toISODate } from './dates'
import type { Transaction } from '@/types/domain'

// Recompute from posted activity, including late imports, even if intervening months were never opened.
export function rolloverAt(
  plan: Ledger,
  start: string,
  history: Transaction[],
  visible: (id: string) => boolean,
  tree: PlanCategories = [],
) {
  const first = historyStart(plan, start)
  let balances = new Map<string, number>()
  if (!first) return balances
  const byMonth = new Map<string, Transaction[]>()
  for (const tx of history) {
    if (!visible(tx.account_id) || tx.pending) continue
    const key = tx.effective_date.slice(0, 7) + '-01'
    if (!byMonth.has(key)) byMonth.set(key, [])
    byMonth.get(key)!.push(tx)
  }
  const date = parseLocalDate(first)
  while (toISODate(date) < start) {
    const { start: key, end } = monthBounds(date)
    const prev = toISODate(new Date(date.getFullYear(), date.getMonth() - 1, 1))
    const events = calendar(plan, key, end).filter((e) => visible(e.account))
    const { rows } = summarize(plan, key, prev, events, byMonth.get(key) ?? [], [], balances, tree)
    balances = new Map(
      rows.filter((r) => r.rule?.rollover).map((r) => [r.name, r.target - r.posted]),
    )
    date.setMonth(date.getMonth() + 1)
  }
  return balances
}
