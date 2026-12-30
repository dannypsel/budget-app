import { toISODate } from './dates'
import type { Transaction } from '@/types/domain'

export const LARGE_THRESHOLD = 1000
export type ReviewQueue = 'unreviewed' | 'uncategorized' | 'large'

export function last30Days(today: Date) {
  const start = new Date(today)
  start.setDate(start.getDate() - 29)
  return { start: toISODate(start), end: toISODate(today) }
}

export function reviewLink(queue: ReviewQueue) {
  return `/transactions?quick=${queue}${queue === 'uncategorized' ? '' : '&range=last-30-days'}`
}

export function matchesQueue(t: Transaction, queue: ReviewQueue) {
  switch (queue) {
    case 'uncategorized': return t.category_id == null && !t.exclude_from_totals
    case 'unreviewed': return !t.reviewed
    case 'large': return Math.abs(t.amount) >= LARGE_THRESHOLD
  }
}
