import type { ChurnCard, ChurnBonus } from '@/types/domain'
import { parseLocalDate, toISODate } from './dates'
import type { fetchCardAccounts } from '@/data/churning'

export type Feed = Awaited<ReturnType<typeof fetchCardAccounts>>[number]

export function subTrackers(cards: ChurnCard[], bonuses: ChurnBonus[], today: string) {
  const invalid = cards.flatMap(c => bonuses.filter(b =>
    b.card_id === c.id && b.status === 'in_progress' &&
    b.spend_by_date < (b.spend_start_date || c.opened_date || '')
  ).map(b => ({ c, b })))
  const current = cards
    .flatMap((c) =>
      bonuses
        .filter((b) => b.card_id === c.id && b.status === 'in_progress' && b.spend_by_date >= today && !invalid.some(row => row.b.id === b.id))
        .map((b) => ({ c, b })),
    )
    .sort((a, b) => a.b.spend_by_date.localeCompare(b.b.spend_by_date))
  const setup = cards.filter(
    (c) =>
      c.account_id &&
      !bonuses.some((b) => b.card_id === c.id) &&
      (!c.opened_date || c.opened_date >= since(today)),
  )
  return { current, setup, invalid }
}

function since(today: string) {
  const start = parseLocalDate(today)
  start.setDate(start.getDate() - 120)
  return toISODate(start)
}

// A short posted history is a suggestion only. Never infer a link or opening date from it.
export function newFeeds(feeds: Feed[], cards: ChurnCard[], today: string) {
  const claimed = new Set(cards.map((c) => c.account_id))
  const cutoff = since(today)
  return feeds
    .filter(
      (a) =>
        a.plaid_item_id &&
        !claimed.has(a.id) &&
        (a.firstPosted ? a.firstPosted >= cutoff : a.created_at?.slice(0, 10) >= cutoff),
    )
    .sort((a, b) => (b.firstPosted || '').localeCompare(a.firstPosted || ''))
}
