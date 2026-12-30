import { it, expect } from 'vitest'
import { subTrackers, newFeeds, type Feed } from './subTrackers'
import type { ChurnBonus, ChurnCard } from '@/types/domain'
const today = '2026-12-28'
const cards = ['a', 'b', 'c', 'd'].map(
  (id, i) =>
    ({
      id,
      owner_name: i < 2 ? 'A' : 'B',
      account_id: id,
      opened_date: null,
      last4: '1004',
    }) as ChurnCard,
)
const offer = (id: string, date = today, status = 'in_progress') =>
  ({ id, card_id: id, status, spend_by_date: date }) as ChurnBonus
it('shows every open offer including multiple per owner and per card, in deadline order', () => {
  const { current, setup } = subTrackers(
    cards,
    [
      offer('a', '2027-01-10'),
      offer('b'),
      offer('c'),
      offer('d'),
      { ...offer('b', '2027-01-03'), id: 'extra' },
    ],
    today,
  )
  expect(current.map((x) => x.b.id)).toEqual(['b', 'c', 'd', 'extra', 'a'])
  expect(setup).toHaveLength(0)
})
it('moves completed, missed and expired offers out of setup and active', () => {
  const { current, setup } = subTrackers(
    cards,
    [offer('a', today, 'completed'), offer('b', today, 'failed'), offer('c', '2026-12-27')],
    today,
  )
  expect(current).toHaveLength(0)
  expect(setup.map((c) => c.id)).toEqual(['d'])
})
it('surfaces a reversed bonus window for repair and tracks the corrected unlinked offer', () => {
  const card = { ...cards[0], account_id: null, opened_date: '2026-12-07' }
  const invalid = subTrackers([card], [offer('a', '2026-03-07')], today)
  expect(invalid.invalid).toHaveLength(1)
  expect(invalid.current).toHaveLength(0)
  const corrected = subTrackers([card], [offer('a', '2027-03-07')], today)
  expect(corrected.current).toHaveLength(1)
  expect(corrected.invalid).toHaveLength(0)
})
it('distinguishes identical masks, includes hidden feeds, excludes claimed feeds, and suggests new accounts before first posting', () => {
  const a = {
    id: 'a',
    mask: '1004',
    is_active: true,
    plaid_item_id: 'bank',
    firstPosted: today,
  } as Feed
  const feeds = [
    a,
    { ...a, id: 'e' },
    { ...a, id: 'f', is_active: false },
    { ...a, id: 'g', firstPosted: '2025-01-01' },
    { ...a, id: 'h', firstPosted: undefined, created_at: today },
    { ...a, id: 'i', plaid_item_id: null },
  ]
  expect(newFeeds(feeds, cards, today).map((a) => a.id)).toEqual(['e', 'f', 'h'])
})
