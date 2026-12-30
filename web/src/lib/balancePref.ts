// Simplifi's "Show balance" preference: account balances either include pending
// transactions (Simplifi's default, INCLUDE_PENDING) or show the bank-reported
// figure. Saved per user.

import { useDocuments, type Documents } from './documents'
import { useSyncExternalStore } from 'react'
import { isLiabilityType } from '@/types/domain'

export type BalanceMode = 'include-pending' | 'bank'

const KEY = 'balance'
const listeners = new Set<() => void>()

export function getBalanceMode(docs: Documents): BalanceMode {
  return docs.getItem(KEY) === JSON.stringify('bank') ? 'bank' : 'include-pending'
}

export function setBalanceMode(docs: Documents, mode: BalanceMode): void {
  docs.setItem(KEY, JSON.stringify(mode))
  listeners.forEach((l) => l())
}

export function useBalanceMode(): BalanceMode {
  const docs = useDocuments()
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => getBalanceMode(docs),
    () => 'include-pending',
  )
}

/** Bank balance moved by pending activity. Pending amounts follow the txn sign
 *  (+ = outflow): an outflow lowers an asset and raises what a card/loan owes. */
export function withPending(type: string, bankBalance: number, pendingTotal: number): number {
  return isLiabilityType(type) ? bankBalance + pendingTotal : bankBalance - pendingTotal
}
