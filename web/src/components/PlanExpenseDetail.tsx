import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ChevronRight, Download, Search } from 'lucide-react'
import { useAccountsWithBalance, useTransactionsRange } from '@/data/hooks'
import { calendar, summarize, type Ledger, type PlanCategories } from '@/lib/planLedger'
import { formatCurrency } from '@/lib/money'
import { parseLocalDate, toISODate, formatShortDate } from '@/lib/dates'
import { downloadCsv, rowsToCsv } from '@/lib/exportCsv'
import { displayName, type Transaction } from '@/types/domain'

type Row = ReturnType<typeof summarize>['rows'][number]
const money = (n: number) => formatCurrency(n / 100)
const short = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
  style: 'currency',
  currency: 'USD',
})

export function PlanExpenseDetail({
  row,
  start,
  plan,
  tree,
  hidden,
  back,
  backLabel,
  menu,
  open,
}: {
  row: Row
  start: string
  plan: Ledger
  tree: PlanCategories
  hidden: (t: Transaction) => boolean
  back: () => void
  backLabel: string
  menu: ReactNode
  open: (t: Transaction) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    if ((heading.current?.getBoundingClientRect().top ?? 0) < 85 || window.innerWidth < 1024)
      heading.current?.scrollIntoView?.({ block: 'start' })
  }, [])
  const allAccounts = useAccountsWithBalance(true)
  const accounts = new Map(
    allAccounts.data?.map((a) => [a.id, a.name + (a.mask ? ' •' + a.mask : '')]),
  )
  const date = parseLocalDate(start)
  const offset = (i: number, day = 1) =>
    toISODate(new Date(date.getFullYear(), date.getMonth() + i, day))
  const history = useTransactionsRange(offset(-6), offset(0, 0))
  const [query, search] = useState('')
  const [sort, setSort] = useState('Newest')
  const months = Array.from({ length: 7 }, (_, i) => {
    const key = offset(i - 6)
    const label = parseLocalDate(key).toLocaleString('en-US', { month: 'short' })
    if (key === start) return { label, value: row.posted }
    const pref = plan.months[key] ?? {}
    // Include months before the target existed, honoring historical exclusions and splits.
    const compare = {
      ...plan,
      months: {
        ...plan.months,
        [key]: {
          ...pref,
          people: { ...pref.people, [row.name]: 0 },
          skip: pref.skip?.filter((n) => n !== row.name),
        },
      },
    }
    const tx = (history.data ?? []).filter(
      (t) => !hidden(t) && t.effective_date.slice(0, 7) === key.slice(0, 7),
    )
    const events = calendar(compare, key, offset(i - 5, 0))
    const totals = summarize(compare, key, offset(i - 7), events, tx, [], undefined, tree)
    return { label, value: totals.rows.find((r) => r.name === row.name)?.posted ?? 0 }
  })
  const avg = Math.round(months.slice(0, 6).reduce((sum, m) => sum + m.value, 0) / 6)
  const max = Math.max(1, row.target, ...months.map((m) => Math.abs(m.value)))
  const pct = row.target > 0 ? Math.round((100 * row.actual) / row.target) : null
  const excess = row.actual - row.target
  const lines = row.entries
    .map(({ transaction: t, amount, category }) => ({
      t,
      amount,
      category,
      account: accounts.get(t.account_id) ?? 'Account unavailable',
      payee: displayName(t),
    }))
    .filter((r) =>
      [r.payee, r.category, r.account, money(r.amount), r.t.effective_date]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
  lines.sort((a, b) =>
    sort === 'Largest'
      ? b.amount - a.amount
      : sort === 'Payee'
        ? a.payee.localeCompare(b.payee)
        : (sort === 'Newest' ? 1 : -1) * b.t.effective_date.localeCompare(a.t.effective_date),
  )
  const count = new Set(row.entries.map((e) => e.transaction.id)).size
  const title = row.rule?.nickname || row.name
  function exportRows() {
    const safe = (s: string) => (/^[=+@-]/.test(s.trim()) ? "'" + s : s)
    downloadCsv(
      'spending-' + start.slice(0, 7) + '.csv',
      rowsToCsv(
        ['Date', 'Account', 'Payee', 'Category', 'Amount'],
        lines.map((r) => [
          r.t.effective_date,
          safe(r.account),
          safe(r.payee),
          safe(r.category),
          (-r.amount / 100).toFixed(2),
        ]),
      ),
    )
  }
  return (
    <>
      <div>
        <button
          className="mb-3 flex items-center gap-1 text-sm font-medium text-primary hover:underline"
          onClick={back}
        >
          <ArrowLeft size={16} /> Back to {backLabel}
        </button>
        <div className="flex items-center justify-between gap-2">
          <h2
            ref={heading}
            tabIndex={-1}
            className="scroll-mt-32 text-2xl font-semibold focus:outline-none"
          >
            {title}
          </h2>
          {menu}
        </div>
        <p className="text-sm text-muted-foreground">
          {title !== row.name && row.name + ' · '}
          {date.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
        </p>
      </div>
      <div className="grid min-w-0 gap-3 xl:grid-cols-[2fr_3fr]">
        <section className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border bg-muted/30 p-4">
          <h3 className="text-sm font-semibold">This month</h3>
          <div>
            <strong
              className={
                'block text-2xl tabular-nums ' +
                (excess > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600')
              }
            >
              {money(Math.abs(excess))}
            </strong>
            <span className="text-sm">{excess > 0 ? 'Overspent' : 'Available to spend'}</span>
          </div>
          <div>
            <div className="mb-2 flex justify-between text-sm">
              <span>
                {count} transaction{count === 1 ? '' : 's'}
              </span>
              {pct !== null && <b>{pct}%</b>}
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={'h-full rounded-full ' + (excess > 0 ? 'bg-red-500' : 'bg-violet-600')}
                style={{ width: Math.min(100, Math.max(0, pct ?? (excess > 0 ? 100 : 0))) + '%' }}
              />
            </div>
            <p className="mt-2 text-sm">
              Spent <b>{money(row.posted)}</b> of {money(row.target)}
            </p>
            {row.actual !== row.posted && (
              <p className="text-xs">Scheduled {money(row.actual - row.posted)}</p>
            )}
            {!!row.rollover && <p className="text-xs">Includes {money(row.rollover)} rollover</p>}
          </div>
        </section>
        <section className="grid min-w-0 gap-3 rounded-2xl border p-3">
          <h3 className="text-sm font-semibold">Last six months &amp; this month</h3>
          {history.isError ? (
            <button onClick={() => history.refetch()}>Retry loading history</button>
          ) : !history.data ? (
            <p>Loading spending history…</p>
          ) : (
            <>
              <div className="relative grid grid-cols-7 gap-1 pt-6 text-center text-[10px] tabular-nums sm:text-xs">
                {months.map((m, i) => (
                  <div key={m.label} className="min-w-0" title={m.label + ' ' + money(m.value)}>
                    <div className="flex h-24 items-end justify-center">
                      <div
                        className={
                          'relative w-3/5 rounded-t-md ' +
                          (i === 6 ? 'bg-violet-600' : 'bg-violet-300 dark:bg-violet-400/60')
                        }
                        style={{ height: Math.max(1, (Math.abs(m.value) / max) * 100) + '%' }}
                      >
                        <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap">
                          {short.format(Math.round(m.value / 100))}
                        </span>
                      </div>
                    </div>
                    <span className="mt-1 block text-muted-foreground">{m.label}</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap justify-between gap-1 border-t pt-2 text-xs">
                Average {money(avg)}
                <span>Planned {money(row.target)}</span>
              </div>
            </>
          )}
        </section>
      </div>
      <section className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Transactions · {row.name}</h3>
          <button
            className="flex items-center gap-1 text-sm text-primary"
            disabled={!lines.length}
            onClick={exportRows}
          >
            <Download size={15} /> Export CSV
          </button>
        </div>
        <div className="flex gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3">
            <Search size={15} />
            <input
              type="search"
              aria-label="Search category transactions"
              placeholder="Search transactions"
              className="min-w-0 flex-1 bg-transparent py-2 text-sm"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select
            aria-label="Sort category transactions"
            className="rounded-lg border bg-card px-2 text-sm"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            {['Newest', 'Oldest', 'Largest', 'Payee'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        <div className="divide-y overflow-hidden rounded-xl border">
          {lines.map(({ t, category, amount, account, payee }, i) => (
            <button
              key={t.id + ':' + i}
              onClick={() => open(t)}
              className="flex w-full items-center gap-2 px-3 py-3 text-left text-sm hover:bg-muted"
            >
              <span className="w-12 shrink-0 text-xs text-muted-foreground">
                {formatShortDate(t.effective_date)}
              </span>
              <span className="grid min-w-0 flex-1">
                <strong className="truncate">{payee}</strong>
                <span className="truncate text-xs text-muted-foreground">
                  {account} · {category}
                  {t.pending && ' · Pending'}
                  {!!t.transaction_splits?.length && ' · Split'}
                </span>
              </span>
              <span className={'tabular-nums ' + (amount < 0 ? 'text-emerald-600' : '')}>
                {amount < 0 ? '+' : ''}
                {money(Math.abs(amount))}
              </span>
              <ChevronRight className="text-muted-foreground" size={15} />
            </button>
          ))}
          {!lines.length && (
            <p className="p-4 text-sm text-muted-foreground">
              {query ? 'No matching transactions.' : 'No transactions this month.'}
            </p>
          )}
        </div>
      </section>
    </>
  )
}
