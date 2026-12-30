import { subPreview } from '@/data/subPreview'
import { useDocuments } from '@/lib/documents'
import { useSyncExternalStore } from 'react'
import { useAuth } from './auth'
export type Refund = {
  id: string
  account: string
  due: string
  amount: number
  received: number
  credits: string[]
  name: string
}
export type Bill = {
  id: string
  account: string
  due: string
  amount: number
  name: string
}
export type StatementCheck = {
  account: string
  start: string
  end: string
  opening: string
  closing: string
  omit: string[]
  balance: number
  count: number
}
export type WatchRule = {
  name: string
  by: 'Category' | 'Payee' | 'Tag' | 'Keyword'
  values: string[]
  start?: string
  end?: string
  target?: number
  postedOnly?: boolean
}
export type Prefs = {
  transactionPlan?: string[]
  transactionReports?: string[]
  institutionNames?: Record<string, string>
  bankIncludesPending?: string[]
  accountTerms?: Record<string, { apr?: number; limit?: number; noLimit?: boolean }>
  scheduleDrafts?: Record<string, string>
  watchRules?: WatchRule[]
  watchSuggestions?: WatchRule[]
  watchSort?: string
  statements?: StatementCheck[]
  browserRules?: string[]
  browserSeen?: string[]
  alertsPaused?: boolean
  discreetAlerts?: boolean
  mutedRules?: string[]
  plan: string[]
  reports: string[]
  closed: string[]
  refunds: Refund[]
  bills: Bill[]
  watches: string[]
  widgets: string[]
  low: string
  high: string
  due: string
  seen: string[]
}
const empty: Prefs = {
  plan: [],
  reports: [],
  closed: [],
  refunds: [],
  bills: [],
  watches: [],
  widgets: ['Activity', 'Review', 'Categories', 'Deadlines'],
  low: '',
  high: '',
  due: '',
  seen: [],
}
function subscribe(cb: () => void) {
  window.addEventListener('storage', cb)
  window.addEventListener('reviewchange', cb)
  return () => {
    window.removeEventListener('storage', cb)
    window.removeEventListener('reviewchange', cb)
  }
}
export function useReviewPrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const { user } = useAuth()
  const docs = useDocuments()
  const key = 'review'
  function read() {
    try {
      return user ? docs.getItem(key) : null
    } catch {
      return null
    }
  }
  const raw = useSyncExternalStore(subscribe, read)
  // Allow sign-off with the real account menu without changing cloud reminders.
  const previewKey = 'pl-closed-preview:' + user?.id
  const localClosed = useSyncExternalStore(subscribe, () =>
    subPreview && user ? sessionStorage.getItem(previewKey) : null,
  )
  function parse(v: string | null): Prefs {
    try {
      return { ...empty, ...JSON.parse(v || '{}') }
    } catch {
      return { ...empty }
    }
  }
  const prefs = parse(raw)
  if (localClosed) prefs.closed = JSON.parse(localClosed)
  return [
    prefs,
    (patch) => {
      if (!user) return
      try {
        if (subPreview && patch.closed) {
          const { closed, ...other } = patch
          const original = parse(read()).closed
          if (closed.length === original.length && closed.every((id) => original.includes(id))) {
            sessionStorage.removeItem(previewKey)
          } else {
            sessionStorage.setItem(previewKey, JSON.stringify(closed))
          }
          patch = other
        }
        if (Object.keys(patch).length)
          docs.setItem(key, JSON.stringify({ ...parse(read()), ...patch }))
        window.dispatchEvent(new Event('reviewchange'))
      } catch {
        window.alert('Could not save preferences.')
      }
    },
  ]
}
