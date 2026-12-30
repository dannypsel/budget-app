import type { ChurnCard } from '@/types/domain'

// Only an explicit closure of the linked account retires a tracker.
// accounts.is_active controls totals, and masks can repeat across owners.
export function cardIsClosed(card: ChurnCard, closed: string[]) {
  return !!card.account_id && closed.includes(card.account_id)
}
export function closedCardIds(cards: ChurnCard[], closed: string[]) {
  return new Set(cards.filter((c) => cardIsClosed(c, closed)).map((c) => c.id))
}
