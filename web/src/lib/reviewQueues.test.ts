import { expect, it } from 'vitest'
import { makeTxn } from '@/test/factories'
import { last30Days, matchesQueue, reviewLink } from './reviewQueues'

it('drills down from rolling queues across year and daylight-saving boundaries', () => {
  expect(last30Days(new Date(2026, 0, 2))).toEqual({ start: '2025-12-04', end: '2026-01-02' })
  expect(last30Days(new Date(2026, 2, 20))).toEqual({ start: '2026-02-19', end: '2026-03-20' })
  expect(reviewLink('unreviewed')).toBe('/transactions?quick=unreviewed&range=last-30-days')
  expect(reviewLink('large')).toBe('/transactions?quick=large&range=last-30-days')
  expect(reviewLink('uncategorized')).toBe('/transactions?quick=uncategorized')
})

it('excludes ignored rows only from uncategorized and honors reviewed state', () => {
  const row = makeTxn({ category_id: null, reviewed: false, exclude_from_totals: true })
  expect(matchesQueue(row, 'uncategorized')).toBe(false)
  expect(matchesQueue({ ...row, exclude_from_totals: false }, 'uncategorized')).toBe(true)
  expect(matchesQueue(row, 'unreviewed')).toBe(true)
  expect(matchesQueue({ ...row, reviewed: true }, 'unreviewed')).toBe(false)
})

it('includes large amounts on either side of zero and at the threshold', () => {
  const amounts = [-1001, -1000, -999, 0, 999, 1000]
  expect(amounts.filter((amount) => matchesQueue(makeTxn({ amount }), 'large'))).toEqual([-1001, -1000, 1000])
})
