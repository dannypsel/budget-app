import { expect, it } from 'vitest'
import {
  equity,
  gain,
  positions,
  revalue,
  subtotal,
  utilization,
  type Trade,
  type Asset,
} from './wealth'
it('excludes unknown values while preserving true zero', () => {
  expect(subtotal([null, undefined])).toBeUndefined()
  expect(subtotal([0, undefined])).toBe(0)
  expect(utilization(null, 500)).toBeUndefined()
  expect(utilization(25, 0)).toBeUndefined()
  expect(utilization(30, 200)).toBe(15)
  expect(utilization(-50, 200)).toBe(0)
})
it('separates net contributions and withdrawals from gains', () => {
  expect(gain(100, 300, 200)).toBe(0)
  expect(gain(100, 60, -50)).toBe(10)
})
const buy: Trade = {
  ticker: 'ABC',
  kind: 'Buy',
  price: 10,
  quantity: 2,
  date: '2026-03-01',
  id: '1',
}
it('orders trades, reprices lots, keeps dividends out of market value', () => {
  const [row] = positions([
    { ...buy, kind: 'Quote', price: 15, date: '2026-03-12' },
    buy,
    { ...buy, kind: 'Dividend', price: 7 },
  ])
  expect(row).toMatchObject({ value: 30, dividends: 7, move: 50 })
  expect(() => positions([buy, { ...buy, kind: 'Sell', quantity: 3 }])).toThrow()
})
const asset: Asset = {
  kind: 'Home',
  id: '1',
  currency: 'USD',
  name: 'House',
  loan: '2',
  history: [{ date: '2026-02-01', amount: 100, source: 'Manual' }],
}
it('subtracts the linked debt once and does not assume a missing loan is paid', () => {
  expect(equity(asset, [{ id: '2', currentBalance: 40 }])).toBe(60)
  expect(equity(asset, [])).toBeUndefined()
})
it('preserves the newest valuation across backfills and replaces same-date corrections', () => {
  const updated = revalue(asset, { ...asset.history[0], amount: 120 })
  expect(updated.history).toHaveLength(1)
  expect(revalue(updated, { ...asset.history[0], date: '2026-01-01' }).history[0].amount).toBe(120)
})
