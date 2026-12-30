import { splitRemainder, type SplitInput } from '@/data/txnExtras'

export interface SplitDraft {
  category_id: string
  amount: string
  tags?: string
  notes?: string
  exclude_from_totals?: boolean
  exclude_from_reports?: boolean
}

export function parseTags(text: string) {
  const tags = new Map<string, string>()
  for (const tag of text.split(',').map(t => t.trim()).filter(Boolean)) {
    if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag)
  }
  return [...tags.values()]
}

// Display credits the same way as the parent amount, but persist PocketLens signs.
export function draftForSplit(line: SplitInput, amount: number): SplitDraft {
  return {
    category_id: line.category_id,
    amount: String(amount < 0 ? -line.amount : line.amount),
    tags: line.tag_names?.join(', '),
    notes: line.notes ?? '',
    exclude_from_totals: line.exclude_from_totals,
    exclude_from_reports: line.exclude_from_reports,
  }
}

export function startSplit(categoryId = ''): SplitDraft[] {
  return [{ category_id: categoryId, amount: '' }, { category_id: '', amount: '' }]
}

export function validMoney(value: string) {
  return /^-?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value.trim()) &&
    Number.isSafeInteger(Math.round(Number(value) * 100)) && Number(value) !== 0
}

export function splitDraft(rows: SplitDraft[], amount: number) {
  const direction = amount < 0 ? -1 : 1
  const lines: SplitInput[] = rows.map(row => {
    const tags = parseTags(row.tags ?? '')
    return {
      category_id: row.category_id,
      amount: validMoney(row.amount) ? Number(row.amount) * direction : 0,
      ...(row.notes?.trim() && { notes: row.notes.trim() }),
      ...(tags.length && { tag_names: tags }),
      ...(row.exclude_from_totals && { exclude_from_totals: true }),
      ...(row.exclude_from_reports && { exclude_from_reports: true }),
    }
  })
  const remainder = splitRemainder(amount, lines) * direction
  const valid = rows.length >= 2 && remainder === 0 && lines.every(line => line.category_id && line.amount)
  return { lines, remainder, valid }
}
