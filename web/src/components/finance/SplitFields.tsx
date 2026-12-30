import { Ellipsis, Trash2 } from 'lucide-react'
import { hierarchical } from '@/lib/categoryTree'
import { formatCurrency } from '@/lib/money'
import type { Category } from '@/types/domain'
import { splitDraft, validMoney, type SplitDraft } from './splitDraft'

const field = 'min-w-0 rounded-md border border-border bg-card px-2 py-1.5 text-sm'

export function SplitFields({ categories, amount, rows, setRows }: {
  categories: Category[]
  amount: number
  rows: SplitDraft[]
  setRows: (rows: SplitDraft[]) => void
}) {
  const { remainder } = splitDraft(rows, amount)
  const options = hierarchical(categories)
  function update(index: number, patch: Partial<SplitDraft>) {
    setRows(rows.map((line, i) => i === index ? { ...line, ...patch } : line))
  }
  function fillRemaining() {
    const empty = rows.findIndex(row => !row.amount.trim() || Number(row.amount) === 0)
    const rest = remainder.toFixed(2)
    if (empty === -1) setRows([...rows, { category_id: '', amount: rest }])
    else update(empty, { amount: rest })
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between py-1 text-sm font-medium">
        <span>Split transaction</span>
        <span aria-live="polite" className={remainder ? 'text-muted-foreground' : 'text-primary'}>
          Left to split {formatCurrency(remainder || 0)}
        </span>
      </div>
      {rows.map((r, i) => {
        const prefix = 'Split ' + (i + 1)
        const hasExtras = !!(r.notes || r.tags || r.exclude_from_reports || r.exclude_from_totals)
        return (
          <div key={i} className="rounded-lg border border-border bg-background p-2 text-xs">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-muted-foreground">{prefix}</span>
              <button type="button" disabled={rows.length <= 2} aria-label={'Remove split ' + (i + 1)}
                className="rounded p-1 hover:text-destructive disabled:opacity-30"
                onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                <Trash2 size={14} />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <select className={field + ' flex-1'} aria-label={prefix + ' category'} value={r.category_id}
                onChange={e => update(i, { category_id: e.target.value })}>
                <option value="">Category…</option>
                {r.category_id && !options.some(({c}) => c.id === r.category_id) &&
                  <option value={r.category_id}>{categories.find(c => c.id === r.category_id)?.name ?? 'Archived category'}</option>}
                {options.map(({ c, label }) => <option key={c.id} value={c.id}>{label}</option>)}
              </select>
              <input aria-label={prefix + ' amount'} inputMode="decimal" value={r.amount} placeholder="0.00"
                className={field + ' w-24 text-right tabular-nums'} onChange={e => update(i, { amount: e.target.value })} />
            </div>
            <details className="pt-1.5">
              <summary className="flex cursor-pointer items-center gap-1.5 text-primary" aria-label={prefix + ' options'}>
                <Ellipsis size={16} /> {hasExtras ? 'Edit options' : 'Tags, note and exclusions'}
              </summary>
              <div className="mt-2 grid gap-2">
                <input aria-label={prefix + ' tags'} placeholder="Tags, separated by commas" className={field}
                  value={r.tags ?? ''} onChange={e => update(i, { tags: e.target.value })} />
                <input aria-label={prefix + ' note'} placeholder="Add a note" className={field}
                  value={r.notes ?? ''} onChange={e => update(i, { notes: e.target.value })} />
                <label className="flex items-center gap-2">
                  <input type="checkbox" aria-label={prefix + ' exclude from Spending Plan'} checked={!!r.exclude_from_totals}
                    onChange={e => update(i, { exclude_from_totals: e.target.checked })} /> Exclude from Spending Plan
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" aria-label={prefix + ' exclude from Reports'} checked={!!r.exclude_from_reports}
                    onChange={e => update(i, { exclude_from_reports: e.target.checked })} /> Exclude from Reports
                </label>
              </div>
            </details>
          </div>
        )
      })}
      {rows.some(row => row.amount.trim() && !validMoney(row.amount)) && (
        <p role="alert" className="text-xs text-destructive">Use a nonzero amount with up to two decimal places for each split.</p>
      )}
      <div className="flex flex-wrap justify-between gap-2 text-xs font-medium text-primary">
        <button type="button" onClick={() => setRows([...rows, { category_id: '', amount: '' }])}>+ Add split</button>
        <button type="button" disabled={!remainder} className="disabled:opacity-50" onClick={fillRemaining}>Add Left To Split</button>
      </div>
    </div>
  )
}
