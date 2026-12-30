import type { ChurnCard, ChurnBonus } from '@/types/domain'
import { spendBreakdown, type Charge } from './churnActivity'
import { bonusWindow } from './churning'

export function monitorFor(c: ChurnCard, b: ChurnBonus) {
  const m = b.bonus_monitors
  return m &&
    m.account_id === c.account_id &&
    m.start_date === (b.spend_start_date || c.opened_date) &&
    m.end_date === b.spend_by_date &&
    m.target_cents === Math.round(Number(b.spend_required) * 100)
    ? m
    : null
}

export function bonusState(
  c: ChurnCard,
  b: ChurnBonus,
  rows: Charge[] | undefined,
  today: string,
  simulate = false,
) {
  const window = bonusWindow(c, b)
  const watch = monitorFor(c, b)
  const received = b.status === 'completed' || simulate
  const expired = b.spend_by_date < today
  const target = Number(b.spend_required || 0)
  const targetCents = Math.round(target * 100)
  const activity =
    rows && simulate
      ? [
          ...rows,
          {
            id: 'refund-preview',
            account_id: c.account_id!,
            date: today,
            effective_date: today,
            description: 'Simulated refund',
            original_description: null,
            merchant_name: null,
            amount: -100,
            pending: false,
            hidden: false,
            exclude_from_totals: false,
            transfer_group_id: null,
          },
        ]
      : rows
  const spend =
    activity && window
      ? spendBreakdown(activity, window.start, window.end, c.annual_fee, watch?.late_ids)
      : null
  const spent = Math.round((spend?.qualifying || 0) * 100)
  const left = Math.max(0, targetCents - spent) / 100
  const met = !!spend && target > 0 && left === 0
  const lowBuffer = met && spent - targetCents < 20000
  // Locally staged offers have no worker record. Only reopen a received offer
  // with evidence of qualifying spend crossing the threshold before a refund.
  let total = 0,
    crossed = false
  for (const { t, label } of [...(spend?.lines || [])].sort(
    (a, b) =>
      a.t.effective_date.localeCompare(b.t.effective_date) ||
      Number(b.t.amount) - Number(a.t.amount),
  )) {
    if (label !== 'Purchase' && label !== 'Pending' && label !== 'Refund / credit') continue
    const before = total
    total += Math.round(Number(t.amount) * 100)
    if (before >= targetCents && total < targetCents) crossed = true
  }
  const risk = !!spend && target > 0 && !met && (watch?.at_risk || crossed)
  return { window, spend, target, left, met, received, risk, lowBuffer, expired, simulate }
}
