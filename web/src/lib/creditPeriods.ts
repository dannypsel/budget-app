import type { ChurnCredit, ChurnCreditFrequency } from '@/types/domain'
import { parseLocalDate, toISODate } from './dates'

// End dates are exclusive. Jan 1 anchors every calendar cycle.
export function calendarPeriod(frequency: ChurnCreditFrequency, today: string) {
  if (frequency === 'quadrennial') return null
  const months = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[frequency]
  const d = parseLocalDate(today)
  const first = Math.floor(d.getMonth() / months) * months
  return {
    period_start_date: toISODate(new Date(d.getFullYear(), first, 1)),
    reset_date: toISODate(new Date(d.getFullYear(), first + months, 1)),
  }
}

export function calendarRule(rule: ChurnCredit, today: string): ChurnCredit {
  const period = calendarPeriod(rule.frequency, today)
  if (!period) return rule
  // Preserve explicitly offset anniversary cycles.
  if (
    rule.frequency === 'annual' &&
    rule.reset_date &&
    calendarPeriod(rule.frequency, rule.reset_date)?.period_start_date !== rule.reset_date
  )
    return rule
  if (rule.reset_date === period.reset_date && rule.period_start_date === period.period_start_date)
    return rule
  const expired = rule.reset_date
    ? rule.reset_date <= today
    : !!rule.period_start_date && rule.period_start_date < period.period_start_date
  const narrowed =
    (rule.period_start_date && rule.period_start_date < period.period_start_date) ||
    (rule.reset_date && rule.reset_date > period.reset_date)
  const stale =
    expired ||
    (narrowed &&
      (rule.detection_source === 'auto' ||
        (rule.used_at && rule.used_at.slice(0, 10) < period.period_start_date)))
  if (!stale) return { ...rule, ...period }
  return {
    ...rule,
    ...period,
    used_amount: 0,
    used_at: null,
    detection_source: null,
    detected_transaction_id: null,
    detected_transaction_ids: [],
  }
}

export function periodLabel(rule: ChurnCredit) {
  if (!rule.period_start_date || !rule.reset_date) return rule.frequency
  const end = parseLocalDate(rule.reset_date)
  end.setDate(end.getDate() - 1)
  if (toISODate(end) < rule.period_start_date) return rule.frequency
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).formatRange(parseLocalDate(rule.period_start_date), end)
}
