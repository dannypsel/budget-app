import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Info, SlidersHorizontal, Undo2 } from 'lucide-react'
import { useAccounts, useBulkSetCategoryByIds, useSetReviewed, useTransactionsRange } from '@/data/hooks'
import { ReviewControls } from './ReviewControls'
import { useQueryClient } from '@tanstack/react-query'
import { Landmark, CalendarDays } from 'lucide-react'
import './transactionReview.css'
import { CategoryPickerDialog } from '@/components/finance/CategoryPickerDialog'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { displayName, hasSplits, isTransfer, type Transaction } from '@/types/domain'
import { toISODate } from '@/lib/dates'
import { formatAmount } from '@/lib/money'
import { last30Days } from '@/lib/reviewQueues'

const defaults = { range: '30', category: '', account: '', order: 'newest', postedOnly: false }
type Filters = typeof defaults
type Step = { id: string; reviewed: boolean }

function dates(range: string, today: Date) {
  if (range === '30') return last30Days(today)
  const start = new Date(today)
  const end = new Date(today)
  if (range === 'month') start.setDate(1)
  else if (range === 'previous') {
    end.setDate(0)
    start.setDate(1)
    start.setMonth(start.getMonth() - 1)
  } else if (range === 'year') start.setMonth(0, 1)
  else start.setDate(start.getDate() - Number(range) + 1)
  return { start: toISODate(start), end: toISODate(end) }
}

const category = (t: Transaction) =>
  hasSplits(t) ? 'Split transaction' : isTransfer(t) ? 'Transfer' : t.categories?.name || 'Uncategorized'

export default function TransactionReviewPage() {
  const [filters, setFilters] = useState(defaults)
  const [draft, setDraft] = useState<Filters | null>(null)
  const [history, setHistory] = useState<Step[]>([])
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [error, setError] = useState('')
  const [offset, setOffset] = useState(0)
  const gesture = useRef<{ x: number; y: number; id: string; pointer: number } | null>(null)
  const lock = useRef(false)
  const { start, end } = dates(filters.range, new Date())
  const query = useTransactionsRange(start, end)
  const { data: accounts = [] } = useAccounts()
  const review = useSetReviewed()
  const change = useBulkSetCategoryByIds()
  const qc = useQueryClient()
  const [saving, setSaving] = useState(false)
  const busy = review.isPending || change.isPending || saving
  async function save(write: () => Promise<void>) {
    if (lock.current || busy) return false
    lock.current = true
    setSaving(true)
    setError('')
    try {
      await write()
      await qc.invalidateQueries({ queryKey: ['sb', 'transactions'] })
      return true
    } catch {
      setError('Could not save the edit. Try again.')
      return false
    } finally {
      lock.current = false
      setSaving(false)
    }
  }
  const all = (query.data ?? []).filter((t) => !t.hidden)
  const options = [...new Set(all.map(category))].sort()
  const accountNames = new Map(accounts.map((a) => [a.id, a.name + (a.mask ? ' ••' + a.mask : '')]))
  const done = new Set(history.map((s) => s.id))
  const rows = all.filter(
    (t) =>
      !t.reviewed &&
      !done.has(t.id) &&
      (!filters.category || category(t) === filters.category) &&
      (!filters.account || t.account_id === filters.account) &&
      (!filters.postedOnly || !t.pending),
  )
  rows.sort((a, b) => {
    const date = b.effective_date.localeCompare(a.effective_date)
    if (filters.order === 'oldest') return -date
    if (filters.order === 'largest') return Math.abs(b.amount) - Math.abs(a.amount) || date
    if (filters.order === 'payee') return displayName(a).localeCompare(displayName(b)) || date
    return date
  })
  const current = rows[0]
  const skipped = history.filter((s) => !s.reviewed).length
  const last = history.at(-1)

  async function act(action: 'skip' | 'review' | 'undo') {
    if (lock.current || busy || (action === 'undo' ? !last : !current)) return
    lock.current = true
    setError('')
    try {
      if (action === 'undo') {
        if (last!.reviewed) await review.mutateAsync({ ids: [last!.id], reviewed: false })
        setHistory((h) => h.slice(0, -1))
      } else {
        const reviewed = action === 'review'
        if (reviewed) await review.mutateAsync({ ids: [current.id], reviewed })
        setHistory((h) => [...h, { id: current.id, reviewed }])
      }
    } catch {
      setError('Could not save your review. Please try again.')
    } finally {
      lock.current = false
    }
  }

  return (
    <section aria-label="Review transactions" className="review-screen mx-auto max-w-lg">
      <div className="review-nav">
        <Link aria-label="Back to transactions" to="/transactions" className="p-3">
          <ArrowLeft size={20} />
        </Link>
        <h1 aria-live="polite">{query.isLoading ? 'Loading…' : rows.length + ' left'}</h1>
        <button
          className="p-3 text-primary disabled:opacity-35"
          aria-label="Undo last action"
          disabled={busy || !last}
          onClick={() => void act('undo')}
        >
          <Undo2 size={20} />
        </button>
        <button
          className="p-3 text-primary"
          aria-label="Review filters"
          disabled={busy}
          onClick={() => setDraft(filters)}
        >
          <SlidersHorizontal size={20} />
        </button>
      </div>
      <button className="review-meta" disabled={busy} onClick={() => setDraft(filters)}>
        <span>
          {filters.range.match(/^\d+$/)
            ? 'Last ' + filters.range + ' days'
            : (
                { month: 'This month', previous: 'Last month', year: 'This year' } as Record<
                  string,
                  string
                >
              )[filters.range]}
          {' · ' + (filters.category || 'All categories')}
          {filters.account && ' · ' + accountNames.get(filters.account)}
          {filters.postedOnly && ' · Posted only'}
          {' · ' +
            (
              {
                newest: 'New to old ↓',
                oldest: 'Old to new ↑',
                largest: 'Largest first',
                payee: 'Payee A–Z',
              } as Record<string, string>
            )[filters.order]}
        </span>
      </button>
      {query.isError ? (
        <Button onClick={() => void query.refetch()}>Retry loading transactions</Button>
      ) : query.isLoading ? (
        <div className="h-80 animate-pulse rounded-3xl bg-muted" />
      ) : current ? (
        <>
          <div className="review-deck">
            <span
              aria-hidden
              className={
                'absolute top-1/2 font-semibold text-white ' + (offset > 0 ? 'left-3' : 'right-3')
              }
            >
              {offset > 0 ? 'Review' : 'Skip'}
            </span>
            <article
              key={current.id}
              className="review-slip"
              style={{
                transform: 'translateX(' + offset + 'px)',
                transition: offset ? undefined : 'transform 150ms',
              }}
              onPointerDown={(e) => {
                if (
                  busy ||
                  !e.isPrimary ||
                  e.button !== 0 ||
                  (e.target as Element).closest('button,input,select,textarea')
                )
                  return
                gesture.current = { x: e.clientX, y: e.clientY, id: current.id, pointer: e.pointerId }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                const g = gesture.current
                if (!g || g.pointer !== e.pointerId) return
                const dx = e.clientX - g.x
                if (Math.abs(dx) > Math.abs(e.clientY - g.y))
                  setOffset(Math.max(-115, Math.min(115, dx)))
              }}
              onPointerCancel={() => {
                gesture.current = null
                setOffset(0)
              }}
              onPointerUp={(e) => {
                const g = gesture.current
                if (!g || g.pointer !== e.pointerId) return
                gesture.current = null
                setOffset(0)
                const dx = e.clientX - g.x
                if (
                  g.id === current.id &&
                  Math.abs(dx) >= 75 &&
                  Math.abs(dx) > 1.5 * Math.abs(e.clientY - g.y)
                )
                  void act(dx > 0 ? 'review' : 'skip')
              }}
            >
              <button
                className="review-more"
                aria-label="Category & details"
                disabled={busy}
                onClick={() => setEditing(current)}
              >
                <Info size={19} />
              </button>
              <p className="review-sum" style={{ color: current.amount < 0 ? '#087958' : undefined }}>
                {current.amount > 0 ? '−' : '+'}
                {formatAmount(current.amount, current.iso_currency_code ?? undefined)}
              </p>
              <h2>{displayName(current)}</h2>
              <div className="review-facts">
                <div>
                  <time>
                    <CalendarDays size={16} />
                    {new Date(current.effective_date + 'T12:00:00').toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </time>
                  <p>
                    <Landmark size={16} />
                    {accountNames.get(current.account_id) ?? 'Archived account'}
                  </p>
                </div>
                <span>{current.pending ? 'Pending' : 'Posted'}</span>
              </div>
              <ReviewControls
                txn={current}
                recent={all}
                busy={busy}
                save={save}
                more={() => setEditing(current)}
                pick={(categoryId) => {
                  setError('')
                  change
                    .mutateAsync({ ids: [current.id], categoryId })
                    .catch(() => setError('Could not save the category. Please try again.'))
                }}
              />
              {current.notes && <p className="break-words text-sm">{current.notes}</p>}
            </article>
          </div>
          <div className="review-actions">
            <button disabled={busy} onClick={() => void act('skip')}>
              Skip
            </button>
            <button disabled={busy} onClick={() => void act('review')}>
              Mark as reviewed
            </button>
          </div>
        </>
      ) : (
        <div className="card-surface text-foreground space-y-4 p-8 text-center">
          <CheckCircle2 className="mx-auto text-primary" size={40} />
          <h2 className="text-xl font-semibold">{skipped ? 'End of this round' : 'All caught up'}</h2>
          <p>
            {history.length - skipped} reviewed · {skipped} skipped
          </p>
          {skipped > 0 && (
            <Button disabled={busy} onClick={() => setHistory((h) => h.filter((s) => s.reviewed))}>
              Review skipped
            </Button>
          )}
          <Link className="block font-semibold text-primary" to="/">
            Back to dashboard
          </Link>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 bg-white p-2 text-destructive">
          {error}
        </p>
      )}
      {draft && (
        <Dialog open onOpenChange={(o) => !o && setDraft(null)}>
          <DialogContent className="max-h-[90dvh] overflow-auto">
            <DialogHeader>
              <DialogTitle>Review filters</DialogTitle>
            </DialogHeader>
            {(
              [
                [
                  'range',
                  'Date range',
                  [
                    ['7', 'Last 7 days'],
                    ['30', 'Last 30 days'],
                    ['90', 'Last 90 days'],
                    ['month', 'This month'],
                    ['previous', 'Last month'],
                    ['year', 'This year'],
                  ],
                ],
                ['category', 'Category', [['', 'All categories'], ...options.map((c) => [c, c])]],
                [
                  'account',
                  'Account',
                  [['', 'All accounts'], ...accounts.map((a) => [a.id, accountNames.get(a.id)!])],
                ],
                [
                  'order',
                  'Sort by',
                  [
                    ['newest', 'Newest first'],
                    ['oldest', 'Oldest first'],
                    ['largest', 'Largest amount'],
                    ['payee', 'Payee'],
                  ],
                ],
              ] as const
            ).map(([key, title, values]) => (
              <label key={key}>
                {title}
                <select
                  className="mt-1 block w-full min-w-0 rounded-lg border bg-card p-3"
                  value={draft[key]}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                >
                  {values.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={draft.postedOnly}
                onChange={(e) => setDraft({ ...draft, postedOnly: e.target.checked })}
              />{' '}
              Posted transactions only
            </label>
            <Button
              onClick={() => {
                setFilters(draft)
                setDraft(null)
                setHistory([])
                setError('')
              }}
            >
              Save filters
            </Button>
          </DialogContent>
        </Dialog>
      )}
      {editing && (
        <CategoryPickerDialog
          txn={editing}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          onPick={async (categoryId) => {
            setEditing(null)
            setError('')
            try {
              await change.mutateAsync({ ids: [editing.id], categoryId })
            } catch {
              setError('Could not save the category. Please try again.')
            }
          }}
        />
      )}
    </section>
  )
}
