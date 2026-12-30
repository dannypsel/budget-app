import type { ParsedCsv } from './csv'

export function guessColumn(headers: string[], candidates: string[]): string {
  const lowered = headers.map((h) => h.toLowerCase())
  for (const c of candidates) {
    const i = lowered.findIndex((h) => h.includes(c))
    if (i >= 0) return headers[i]
  }
  return ''
}

/** Parse a loose date into yyyy-MM-dd. Returns null when unparseable. */
export function parseDateLoose(raw: string): string | null {
  const s = raw.trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/)
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3]
    return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  }
  const named = s.match(/^([a-z]{3}) (\d{1,2}), (\d{4})$/i)
  if (named) {
    const month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(named[1].toLowerCase())
    if (month >= 0 && Number(named[2]) > 0 &&
        Number(named[2]) <= new Date(Date.UTC(Number(named[3]), month + 1, 0)).getUTCDate())
      return `${named[3]}-${String(month + 1).padStart(2, '0')}-${named[2].padStart(2, '0')}`
  }
  return null
}

export function parseAmountLoose(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, '').replace(/[()]/g, (c) => (c === '(' ? '-' : ''))
  if (!cleaned || cleaned === '-' || cleaned === '.') return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

export function csvSources(parsed: ParsedCsv | null) {
  if (!parsed) return { index: -1, labels: [] }
  const index = parsed.headers.findIndex(h => /^(account|account name)$/i.test(h.trim()))
  const labels = index < 0 ? [] : [...new Set(parsed.rows.map(r => r[index].trim()).filter(Boolean))].sort()
  return { index, labels }
}
