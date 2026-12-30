import type { Transaction } from '@/types/domain'
import { flowOf } from './classify'
import type { Prefs, Bill, WatchRule } from './reviewPrefs'
export const retiredHold = (t: Transaction) =>
  !!(t.pending && 'pending_retired' in t && t.pending_retired)
export const cents = (v: number) => Math.round(v * 100)
export function statement(
  rows: Transaction[],
  start: string,
  end: string,
  opening: number,
  liability: boolean,
  omit: string[],
) {
  let balance = cents(opening)
  const items = rows
    .filter((t) => !retiredHold(t) && t.date >= start && t.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((t) => {
      const cleared = !t.pending && !omit.includes(t.id)
      if (cleared) balance += cents(t.amount) * (liability ? 1 : -1)
      return { t, cleared, running: balance / 100 }
    })
  return { items, balance: balance / 100 }
}
export function watch(rows: Transaction[], term: string, today: string, rule?: WatchRule) {
  const [y, m, d] = today.split('-').map(Number)
  const days = new Date(y, m, 0).getDate()
  const months = Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7),
  )
  const values = new Set(rule?.values)
  const keyword = (rule?.values[0] ?? term).trim().toLowerCase()
  const match = (v?: string | null) => v?.toLowerCase().includes(keyword)
  function included(t: Transaction) {
    if (
      (rule?.start && t.effective_date < rule.start) ||
      (rule?.end && t.effective_date > rule.end) ||
      (rule?.postedOnly && t.pending)
    )
      return false
    switch (rule?.by) {
      case 'Category':
        return values.has(t.category_id ?? t.categories?.id ?? 'uncategorized')
      case 'Payee':
        return values.has(t.merchant_name || t.description || '')
      case 'Tag':
        return t.transaction_tags?.some((x) => values.has(x.tag_id))
      default:
        return (
          match(t.categories?.name) ||
          match(t.merchant_name || t.description) ||
          t.transaction_tags?.some((x) => match(x.tags?.name))
        )
    }
  }
  const hits = rows.filter(
    (t) =>
      !retiredHold(t) &&
      t.effective_date <= today &&
      months.includes(t.effective_date.slice(0, 7)) &&
      included(t) &&
      flowOf(t) === 'spend',
  )
  const sum = (prefix: string) =>
    hits.reduce((v, t) => v + (t.effective_date.startsWith(prefix) ? cents(t.amount) : 0), 0) / 100
  const trend = months.map(sum)
  const prior = months
    .slice(0, -1)
    .filter(
      (m) =>
        (!rule?.start || m >= rule.start.slice(0, 7)) && (!rule?.end || m <= rule.end.slice(0, 7)),
    )
  const first = rule?.start?.startsWith(months[11]) ? Number(rule.start.slice(8)) : 1
  const last = rule?.end?.startsWith(months[11]) ? Number(rule.end.slice(8)) : days
  return {
    hits,
    months,
    trend,
    current: trend[11],
    avg: trend.slice(0, -1).reduce((a, b) => a + b, 0) / Math.max(1, prior.length),
    ytd: sum(String(y)),
    projection:
      d >= last || first > d ? trend[11] : (trend[11] * (last - first + 1)) / (d - first + 1),
  }
}
export function mergeBills(previous: Bill[], incoming: Bill[], accounts: string[]) {
  const byId = new Map(previous.map((b) => [b.id, b]))
  for (const b of incoming) {
    if (
      !b ||
      typeof b.id !== 'string' ||
      !b.id.trim() ||
      typeof b.name !== 'string' ||
      !b.name.trim() ||
      !accounts.includes(b.account) ||
      !Number.isFinite(b.amount) ||
      b.amount <= 0 ||
      !/^\d{4}-\d\d-\d\d$/.test(b.due) ||
      !Number.isFinite(Date.parse(b.due)) ||
      new Date(b.due).toISOString().slice(0, 10) !== b.due
    )
      throw Error('Check the bill ID, account, name, amount and due date.')
    byId.set(b.id, {
      id: b.id,
      name: b.name,
      account: b.account,
      due: b.due,
      amount: b.amount,
    })
  }
  return [...byId.values()]
}
export function alerts(
  p: Prefs,
  accounts: {
    id: string
    name: string
    type: string
    currentBalance?: number | null
  }[],
  spend: number,
  today: string,
) {
  const items: { id: string; label: string }[] = []
  if (p.alertsPaused) return items
  const enabled = (key: 'low' | 'high' | 'due') => p[key] && !p.mutedRules?.includes(key)
  for (const a of accounts)
    if (
      enabled('low') &&
      a.type === 'depository' &&
      !p.closed.includes(a.id) &&
      a.currentBalance != null &&
      a.currentBalance < Number(p.low)
    )
      items.push({
        id: 'low-' + a.id,
        label: (p.discreetAlerts ? 'A deposit account' : a.name) + ' is below your minimum.',
      })
  if (enabled('high') && spend >= Number(p.high))
    items.push({
      id: 'high-' + today.slice(0, 7),
      label: 'Monthly spending reached your limit.',
    })
  for (const b of p.bills)
    if (enabled('due') && Date.parse(b.due) - Date.parse(today) <= Number(p.due) * 86400000)
      items.push({
        id: 'due-' + b.id + b.due,
        label: (p.discreetAlerts ? 'A bill' : b.name) + ' due ' + b.due,
      })
  return items
}

export function suggestedWatches(rows: Transaction[], existing: string[]) {
  const categories = new Map<string, number>()
  for (const t of rows) {
    if (retiredHold(t) || flowOf(t) !== 'spend' || t.amount <= 0) continue
    const term = t.categories?.name?.trim() || t.merchant_name?.trim()
    if (!term || existing.some((x) => x.toLowerCase() === term.toLowerCase())) continue
    categories.set(term, (categories.get(term) ?? 0) + 1)
  }
  // Prioritize common food budgets when they actually occur in the register.
  const weight = (term: string) => Number(/grocer|dining|restaurant/i.test(term))
  return Array.from(categories)
    .sort(([a, x], [b, y]) => weight(b) - weight(a) || y - x)
    .slice(0, 2)
    .map(([term]) => term)
}
