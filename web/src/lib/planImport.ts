import { cents, type Ledger, type Series } from './planLedger'
import { editTarget } from './expenseTargets'
import { parseLocalDate, toISODate } from './dates'

type Target = {
  name?: string
  category: string
  amount: number
  rollover?: boolean
  /** Signed dollars brought into the selected month, before its target or spending. */
  openingRollover?: number
}

function validateOpening(t: Target) {
  const value = t.openingRollover
  if (value === undefined) return
  if (
    t.rollover !== true ||
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > 1e9 ||
    cents(value) / 100 !== value
  )
    throw Error(
      'Opening rollover requires a recurring rollover target and a signed amount in whole cents.',
    )
}

type Reminder = Pick<Series, 'name' | 'date' | 'kind'> & {
  amount: number
  frequency?: Series['frequency']
  account?: string
  category?: string
}
export type PlanImport = { month: string; targets: Target[]; reminders: Reminder[] }
export function readPlan(text: string): PlanImport {
  const payload = JSON.parse(text)
  const { month, targets = [], reminders = [] } = payload
  if (
    typeof month !== 'string' ||
    !/^20\d\d-(0[1-9]|1[012])$/.test(month) ||
    !Array.isArray(targets) ||
    !Array.isArray(reminders) ||
    !(targets.length + reminders.length) ||
    targets.length + reminders.length > 500
  )
    throw Error('Choose a monthly planning file with 1–500 entries.')
  const valid = (value: unknown) =>
    typeof value === 'number' && value >= 0.01 && value <= 1e9 && Number.isFinite(value)
  const named = (v: unknown) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200
  const seen = new Set()
  for (const t of targets) {
    if (
      !named(t.category) ||
      (t.name != null && typeof t.name !== 'string') ||
      !valid(t.amount) ||
      seen.has(t.category) ||
      !(t.rollover == null || typeof t.rollover === 'boolean')
    )
      throw Error('Check expense names and amounts. Use one row per category.')
    validateOpening(t)
    seen.add(t.category)
  }
  for (const r of reminders) {
    if (
      !named(r.name) ||
      !valid(r.amount) ||
      typeof r.date !== 'string' ||
      !/^20\d\d-\d\d-\d\d$/.test(r.date) ||
      toISODate(parseLocalDate(r.date)) !== r.date ||
      !['Bill', 'Subscription', 'Payroll', 'Transfer'].includes(r.kind) ||
      !['Once', 'Weekly', 'Biweekly', 'Monthly', 'Quarterly', 'Yearly'].includes(
        r.frequency ?? 'Once',
      ) ||
      (r.account != null && typeof r.account !== 'string') ||
      (r.category != null && typeof r.category !== 'string')
    )
      throw Error('Check reminder names, dates, frequencies, accounts and positive dollar amounts.')
  }
  return { month, targets, reminders }
}
export function importPlan(
  plan: Ledger,
  payload: PlanImport,
  fields: FormData,
  accounts: string[],
) {
  let next = plan
  let changes = 0
  payload.targets.forEach((t, i) => {
    if (!fields.has('target' + i)) return
    changes++
    validateOpening(t)
    const amount = cents(t.amount)
    next = editTarget(
      next,
      payload.month + '-01',
      t.category,
      t.rollover == null
        ? { kind: 'month', amount }
        : {
            kind: 'series',
            category: t.category,
            rule: { amount, rollover: t.rollover, nickname: t.name ?? '' },
          },
    )
    if (t.openingRollover !== undefined) {
      next = editTarget(next, payload.month + '-01', t.category, {
        kind: 'rollover',
        amount: cents(t.openingRollover),
      })
    }
  })
  payload.reminders.forEach((r, i) => {
    if (!fields.has('reminder' + i)) return
    const account = String(fields.get('account' + i))
    const destination = r.kind === 'Transfer' ? String(fields.get('destination' + i)) : undefined
    if (
      !accounts.includes(account) ||
      (destination != null && (!accounts.includes(destination) || destination === account))
    )
      throw Error('Select valid accounts for ' + r.name)
    const gross = cents(r.amount)
    if (
      next.series.some(
        (s) =>
          s.name === r.name &&
          s.date === r.date &&
          s.account === account &&
          s.gross === gross &&
          s.kind === r.kind,
      )
    )
      throw Error('Already scheduled: ' + r.name + '. Deselect this reminder to continue.')
    changes++
    next = {
      ...next,
      series: [
        ...next.series,
        {
          id: crypto.randomUUID(),
          account,
          destination,
          kind: r.kind,
          date: r.date,
          name: r.name,
          frequency: r.frequency ?? 'Once',
          category: r.category ?? '',
          gross,
          deductions: 0,
        },
      ],
    }
  })
  if (!changes) throw Error('Select at least one entry to import.')
  return next
}
