import { useDocuments } from '@/lib/documents'
import { useEffect, useSyncExternalStore } from 'react'
import { useAccountsWithBalance, useTransactionsMonth } from '@/data/hooks'
import { useAuth } from './auth'
import { useReviewPrefs, type Prefs } from './reviewPrefs'
import { toISODate } from './dates'
import { flowTotals } from './classify'
import { calendar, type Ledger } from './planLedger'
import { alerts } from './ledger'

function subscribe(fn: () => void) {
  window.addEventListener('planchange', fn)
  window.addEventListener('storage', fn)
  return () => {
    window.removeEventListener('planchange', fn)
    window.removeEventListener('storage', fn)
  }
}
export function plannedBills(raw: string | null, today: string, p: Prefs) {
  if (!raw || !p.due || p.alertsPaused || p.mutedRules?.includes('due')) return []
  try {
    const plan = JSON.parse(raw) as Ledger
    const end = new Date(today + 'T12:00:00')
    end.setDate(end.getDate() + Math.min(365, Math.max(0, Number(p.due))))
    return calendar(plan, today, toISODate(end))
      .filter(
        (e) =>
          !e.skip &&
          !e.link &&
          (e.kind === 'Bill' || e.kind === 'Subscription') &&
          !p.closed.includes(e.account),
      )
      .map((e) => ({
        id: e.key,
        name: e.name,
        account: e.account,
        due: e.date,
        amount: e.net / 100,
      }))
  } catch {
    return []
  }
}
export function useThresholdAlerts(deliver = true) {
  const [p, save] = useReviewPrefs()
  const { user } = useAuth()
  const now = new Date(),
    today = toISODate(now)
  const accounts = useAccountsWithBalance()
  const month = useTransactionsMonth(now)
  const docs = useDocuments()
  const raw = useSyncExternalStore(subscribe, () => {
    try {
      return user && p.due ? docs.getItem('plan') : null
    } catch {
      return null
    }
  })
  const bills = [...p.bills.filter((b) => b.due >= today), ...plannedBills(raw, today, p)]
  const warnings = alerts(
    { ...p, bills },
    accounts.data ?? [],
    month.data ? flowTotals(month.data).spend : NaN,
    today,
  )
  const ids = warnings.map((w) => w.id)
  const unread = ids.filter((id) => !p.seen.includes(id))
  const complete = !p.alertsPaused && accounts.isSuccess && month.isSuccess
  useEffect(() => {
    if (!complete || !deliver) return
    const seen = p.seen.filter((id) => ids.includes(id))
    const delivered = (p.browserSeen ?? []).filter((id) => ids.includes(id))
    const pending = ids.filter(
      (id) => p.browserRules?.includes(id.split('-')[0]) && !delivered.includes(id),
    )
    if (
      pending.length &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        // Lock screens must never disclose account names, amounts, or merchants.
        new Notification('PocketLens', {
          body: 'Open PocketLens to review your active alerts.',
          tag: 'pocketlens-alerts',
        })
        delivered.push(...pending)
      } catch {
        /* Some mobile browsers only support notifications via service workers. */
      }
    }
    if (
      seen.length !== p.seen.length ||
      delivered.length !== (p.browserSeen ?? []).length ||
      delivered.some((id) => !p.browserSeen?.includes(id))
    )
      save({ seen, browserSeen: delivered })
  }, [p, ids, save, complete, deliver])
  return {
    warnings,
    unread,
    mark: (id?: string) => save({ seen: [...new Set([...p.seen, ...(id ? [id] : ids)])] }),
  }
}
