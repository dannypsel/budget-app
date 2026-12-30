import { transferAccount, transferLabel } from '@/lib/transferRoute'
import {
  displayName,
  hasSplits,
  isTransfer,
  txnSplits,
  type Account,
  type Transaction,
  type UUID,
} from '@/types/domain'

export const fields = {
  date: ['Date', 132],
  account: ['Account', 145],
  check: ['Check #', 108],
  flag: ['Flag', 82],
  reviewed: ['Reviewed', 62],
  status: ['Status', 114],
  source: ['Source', 114],
  statement: ['Statement name', 212],
  payee: ['Payee', 170],
  category: ['Category', 174],
  split: ['Split', 86],
  customTags: ['Tags', 150],
  tags: ['Need/Want + Fixed/Variable tags', 252],
  notes: ['Notes', 190],
  attachments: ['Attachments', 146],
  exclusion: ['Exclusion', 130],
  recurring: ['Recurring', 130],
  amount: ['Amount', 134],
} as const

export type Field = keyof typeof fields
export const allFields = Object.keys(fields) as Field[]
export type RegisterSort =
  | 'payee'
  | 'payee-desc'
  | `${'date' | 'account' | 'reviewed' | 'category' | 'amount'}-${'asc' | 'desc'}`
export const sorts: Partial<Record<Field, [RegisterSort, RegisterSort]>> = {
  date: ['date-desc', 'date-asc'],
  account: ['account-asc', 'account-desc'],
  payee: ['payee', 'payee-desc'],
  reviewed: ['reviewed-asc', 'reviewed-desc'],
  category: ['category-asc', 'category-desc'],
  amount: ['amount-desc', 'amount-asc'],
}
export type Density = 'SM' | 'MD' | 'LG'
export type RegisterColumns = Partial<Record<Exclude<Field, 'date' | 'amount' | 'payee'>, boolean>> & {
  order?: Field[]
  pinned?: Field[]
  widths?: Partial<Record<Field, number | 'flex'>>
  density?: Density
  details?: boolean
}
export const defaultColumns: RegisterColumns = {
  account: true,
  reviewed: true,
  category: true,
  tags: false,
  exclusion: false,
}

export function registerSource(t: Transaction) {
  const id = t.plaid_transaction_id ?? ''
  if (id.startsWith('manual:')) return 'Manual'
  if (id.startsWith('csv:')) return 'CSV'
  if (id.startsWith('simplifi-')) return 'Simplifi'
  if (id.startsWith('relink:')) return 'Relinked'
  return id ? 'Plaid' : ''
}

export function registerCheck(t: Transaction & { check_number?: string | number | null }) {
  const statement = t.original_description || t.description || ''
  return String(t.check_number ?? statement.match(/\b(?:check|cheque|chk)\s*(?:no\.?|number|#)?\s*(\d+)\b/i)?.[1] ?? '')
}

export const minWidth = (key: Field) => (key === 'tags' ? 244 : key === 'reviewed' ? 62 : 80)
export const maxWidth = 800
export const clamp = (key: Field, width: number) => Math.min(maxWidth, Math.max(minWidth(key), Math.round(width)))
export function flexible(columns: RegisterColumns, key: Field) {
  return (columns.widths?.[key] ?? (key === 'payee' ? 'flex' : undefined)) === 'flex'
}

/** Unpinned columns precede pinned ones, preserving the user's order in both groups. */
export function gridLayout(columns: RegisterColumns, available: number, selectable: boolean) {
  const pinned = columns.pinned ?? ['amount']
  const all = [...new Set([...(columns.order ?? []), ...allFields])].filter((k) => allFields.includes(k))
  const order = [...all.filter((k) => !pinned.includes(k)), ...all.filter((k) => pinned.includes(k))]
  const visible = order.filter((k) => k === 'date' || k === 'payee' || k === 'amount' || columns[k])
  const widths = new Map<Field, number>()
  const flexibleKeys = visible.filter((k) => flexible(columns, k))
  let total = (selectable ? 40 : 0) + 40
  for (const k of visible) {
    const pref = columns.widths?.[k]
    const width = clamp(k, typeof pref === 'number' ? pref : fields[k][1])
    widths.set(k, width)
    total += width
  }
  // Share spare space only among flexible columns. Keep explicit widths exact.
  let extra = Math.max(0, available - total)
  flexibleKeys.forEach((k, i) => {
    const add = Math.floor(extra / (flexibleKeys.length - i))
    widths.set(k, widths.get(k)! + add)
    total += add
    extra -= add
  })
  const offsets = new Map<Field, number>()
  let right = 40
  for (const key of visible.slice().reverse()) {
    if (!pinned.includes(key)) break
    // Keep scrollable cells reachable when pins outgrow a narrow viewport.
    if (available && right + widths.get(key)! > available - 130) break
    offsets.set(key, right)
    right += widths.get(key)!
  }
  return { order, visible, widths, offsets, total, pinned }
}

export function reorder(order: Field[], from: Field, to: Field) {
  const result = order.slice()
  result.splice(order.indexOf(from), 1)
  result.splice(order.indexOf(to), 0, from)
  return result
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function categoryText(t: Transaction) {
  if (isTransfer(t)) return transferLabel(t)
  if (hasSplits(t))
    return (
      'Split ' +
      txnSplits(t)
        .map((s) => s.categories?.name)
        .join(' ')
    )
  return t.categories?.name || 'Uncategorized'
}

/** Sort by visible labels, preserving source order for ties, including same-day items. */
export function sortRegister(rows: Transaction[], sort: RegisterSort, accountsById: Map<UUID, Account>) {
  const direction = sort.endsWith('-desc') ? -1 : 1
  const field = sort.split('-')[0]
  function compare(a: Transaction, b: Transaction) {
    switch (field) {
      case 'date':
        return a.effective_date.localeCompare(b.effective_date)
      case 'amount':
        return Math.abs(a.amount) - Math.abs(b.amount)
      case 'reviewed':
        return Number(!!a.reviewed) - Number(!!b.reviewed)
      case 'account':
        return collator.compare(
          transferAccount(accountsById.get(a.account_id)),
          transferAccount(accountsById.get(b.account_id)),
        )
      case 'category':
        return collator.compare(categoryText(a), categoryText(b))
      default:
        return collator.compare(displayName(a), displayName(b))
    }
  }
  return rows.slice().sort((a, b) => direction * compare(a, b))
}
