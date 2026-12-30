export type Card = {
  statement?: number
  minimum?: number
  apr?: number
  limit?: number
  due?: string
  closed?: boolean
}
export type Asset = {
  id: string
  kind: 'Home' | 'Vehicle'
  name: string
  loan: string
  currency: string
  history: { date: string; amount: number; source: string }[]
}
export type Trade = {
  id: string
  date: string
  kind: 'Buy' | 'Sell' | 'Quote' | 'Dividend'
  ticker: string
  quantity: number
  price: number
}
export type Book = {
  holdings?: import('./holdings').Edits
  cards: Record<string, Card>
  trades: Record<string, Trade[]>
  assets: Asset[]
}
export function utilization(balance: number | null | undefined, limit?: number) {
  return balance == null || !limit || limit <= 0 ? undefined : (100 * Math.max(0, balance)) / limit
}
export function subtotal(values: (number | null | undefined)[]) {
  const known = values.filter((v): v is number => v != null)
  return known.length ? known.reduce((sum, v) => sum + Math.round(v * 100), 0) / 100 : undefined
}
export function positions(trades: Trade[]) {
  const map = new Map<
    string,
    { ticker: string; shares: number; last: number; previous?: number; dividends: number }
  >()
  for (const trade of [...trades].sort((a, b) => a.date.localeCompare(b.date))) {
    const { ticker, kind, quantity, price } = trade
    const row = map.get(ticker) ?? { ticker, shares: 0, last: 0, dividends: 0 }
    if (kind === 'Dividend') row.dividends += price
    else {
      if (map.has(ticker) && row.last > 0) row.previous = row.last
      row.last = price
      row.shares =
        Math.round(
          (row.shares + (kind === 'Buy' ? quantity : kind === 'Sell' ? -quantity : 0)) * 1e8,
        ) / 1e8
      if (row.shares < 0) throw new Error('A sale would exceed shares held on ' + trade.date)
    }
    map.set(ticker, row)
  }
  return Array.from(map.values(), (r) => ({
    ...r,
    value: r.shares * r.last,
    move: r.previous == null ? undefined : 100 * (r.last / r.previous - 1),
  })).sort((a, b) => Math.abs(b.move ?? 0) - Math.abs(a.move ?? 0))
}
export function gain(start: number, end: number, netDeposits: number) {
  return (Math.round(end * 100) - Math.round(start * 100) - Math.round(netDeposits * 100)) / 100
}
export function equity(asset: Asset, loans: { id: string; currentBalance?: number | null }[]) {
  const owed = asset.loan ? loans.find((l) => l.id === asset.loan)?.currentBalance : 0
  return owed == null ? undefined : gain(owed, asset.history[0].amount, 0)
}
export function revalue(asset: Asset, entry: Asset['history'][number]) {
  return {
    ...asset,
    history: [entry, ...asset.history.filter((e) => e.date !== entry.date)].sort((a, b) =>
      b.date.localeCompare(a.date),
    ),
  }
}
