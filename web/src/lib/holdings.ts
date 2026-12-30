import { parseCsv } from './csv'
export type Lot = {
  id: string
  name: string
  ticker: string | null
  currency: string | null
  quantity: number | null
  price: number | null
  value: number | null
  basis: number | null
  priced: string | null
  priorPrice?: number
}
export type Snapshot = {
  account_id: string
  status: 'ok' | 'unsupported' | 'permission' | 'unavailable'
  captured_at: string | null
  positions: Lot[] | null
  prior_positions?: Lot[] | null
}
export type Entry = Lot & { account: string; key: string; local?: boolean }
export type Edits = Record<string, Lot>
export function groupPositions(account: string, lots: Lot[]): Entry[] {
  const result = new Map<string, Entry>()
  const plus = (x: number | null, y: number | null) => (x === null || y === null ? null : x + y)
  for (const lot of lots) {
    const key = JSON.stringify([account, lot.id, lot.currency])
    const old = result.get(key)
    result.set(
      key,
      old
        ? {
            ...old,
            quantity: plus(old.quantity, lot.quantity),
            value: plus(old.value, lot.value),
            basis: plus(old.basis, lot.basis),
            price: lot.price === old.price ? lot.price : null,
            priced: lot.priced === old.priced ? lot.priced : null,
          }
        : { ...lot, key, account },
    )
  }
  return [...result.values()]
}
export function latest(s: Snapshot): Entry[] {
  const prior = new Map(
    groupPositions(s.account_id, s.prior_positions ?? []).map((r) => [r.key, r]),
  )
  return groupPositions(s.account_id, s.positions ?? []).map((r) => {
    const prev = prior.get(r.key)
    if (!r.priced || !prev?.priced || prev.price == null || prev.price <= 0) return r
    const date = new Date(r.priced + 'T00:00:00Z')
    if (!Number.isFinite(+date) || [0, 6].includes(date.getUTCDay())) return r
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() === 1 ? 3 : 1))
    return prev.priced === date.toISOString().slice(0, 10) ? { ...r, priorPrice: prev.price } : r
  })
}
export function metric(lot: Lot) {
  const change = lot.price == null || !lot.priorPrice ? null : lot.price - lot.priorPrice
  const gain = lot.value == null || lot.basis == null ? null : lot.value - lot.basis
  return {
    ...lot,
    dayPercent: change == null || !lot.priorPrice ? null : (100 * change) / lot.priorPrice,
    dayValue:
      change == null ||
      lot.quantity == null ||
      lot.price == null ||
      lot.value == null ||
      Math.abs(lot.quantity * lot.price - lot.value) > 0.01
        ? null
        : change * lot.quantity,
    gain,
    percent: gain == null || !lot.basis ? null : (100 * gain) / Math.abs(lot.basis),
  }
}
export function readHoldings(text: string, currency: string, day: string): Lot[] {
  const { headers, rows } = parseCsv(text)
  const names = headers.map((h) => h.trim().toLowerCase())
  const [ticker, shares, price, cost, name] = [
    'symbol',
    'shares',
    'price',
    'total cost',
    'name',
  ].map((h) => names.indexOf(h))
  if (Math.min(ticker, shares, price) < 0 || !rows.length)
    throw Error('Use Symbol, Shares, Price and optional Total cost and Name columns.')
  const seen = new Set<string>()
  return rows.map((r, i) => {
    const symbol = r[ticker].trim().toUpperCase()
    const amount = (j: number) => {
      const s = r[j].trim().replace(/^\$/, '').replace(/,/g, '')
      if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(s) || !Number.isFinite(+s))
        throw Error('Invalid number on row ' + (i + 2))
      return +s
    }
    const quantity = amount(shares),
      p = amount(price)
    if (!symbol || seen.has(symbol) || p < 0 || !Number.isFinite(quantity * p))
      throw Error('Invalid or duplicate holding on row ' + (i + 2))
    seen.add(symbol)
    return {
      id: 'manual:' + symbol,
      name: r[name]?.trim() || symbol,
      ticker: symbol,
      currency,
      quantity,
      price: p,
      value: p * quantity,
      basis: r[cost]?.trim() ? amount(cost) : null,
      priced: day,
    }
  })
}
