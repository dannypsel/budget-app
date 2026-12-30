import { useDocuments } from '@/lib/documents'
import { RecordReminder } from '@/components/RecordReminder'
import { PlanImportDialog } from '@/components/PlanImportDialog'
import { ExpenseMenu } from '@/components/ExpenseMenu'
import { editTarget, historyStart, type TargetEdit } from '@/lib/expenseTargets'
import { rolloverAt } from '@/lib/rollover'
import { useTransactionsRange } from '@/data/hooks'
import { PaymentCalendar } from '@/components/PaymentCalendar'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { PlanOptions } from '@/components/PlanOptions'
import { displayName, type Transaction } from '@/types/domain'
import { useRecurringSeries } from '@/data/hooks'
import { useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  useAccountsWithBalance,
  useMonthBudgets,
  useTransactionsMonthAll,
  useCategories,
} from '@/data/hooks'
import { useAuth } from '@/lib/auth'
import { formatCurrency } from '@/lib/money'
import { daysBetween, formatShortDate, monthBounds, parseLocalDate, toISODate } from '@/lib/dates'
import {
  calendar,
  planIncome,
  planTransfer,
  replaceSeries,
  cents,
  calendarCells,
  targetIdeas,
  summarize,
  type Ledger,
  type Series,
  type Event,
} from '@/lib/planLedger'
import { useReviewPrefs } from '@/lib/reviewPrefs'
import { toast } from 'sonner'

const money = (n: number) => formatCurrency(n / 100)
const control = 'w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-sm'
const panel = 'card-surface grid min-w-0 gap-4 p-4'
const row = 'flex flex-wrap items-center justify-between gap-2'
const hint = 'text-sm text-muted-foreground'
const empty: Ledger = { months: {}, series: [], exceptions: {}, goals: [] }
function amount(label: string, name: string, required = true, min = 0.01, initial?: number) {
  return (
    <label>
      {label}
      <input
        type="number"
        className={control}
        step=".01"
        min={min}
        max="1000000000"
        required={required}
        name={name}
        defaultValue={initial}
      />
    </label>
  )
}

export default function PlanPage() {
  const { user } = useAuth()
  return user ? <Plan key={user.id} storage="plan" /> : null
}
function Plan({ storage }: { storage: string }) {
  const docs = useDocuments()
  const [prefs, savePrefs] = useReviewPrefs()
  const [data, setData] = useState<Ledger | null>(() => {
    try {
      return JSON.parse(docs.getItem(storage) ?? 'null') ?? empty
    } catch {
      return null
    }
  })
  const [params, setParams] = useSearchParams()
  const view = params.get('view') ?? 'income'
  const tab = view === 'calendar' || view === 'deposits' ? 'Bills & income' : 'Overview'
  const show = (view: string) => setParams({ view })
  const [draft, setDraft] = useState<Partial<Series> | null>(null)
  const [action, setAction] = useState<{
    event: Event
    mode: 'series' | 'occurrence' | 'match' | 'end'
  } | null>(null)
  const [record, setRecord] = useState<Event | null>(null)
  const [origin, setOrigin] = useState<Transaction | null>(null)
  const [importing, setImporting] = useState(false)
  const [sort, setSort] = useState<'Name' | 'Amount' | 'Default'>('Name')
  const [cards, setCards] = useState(false)
  const [period, setPeriod] = useState<'Month' | 'Week' | 'Year'>('Month')
  const [week, setWeek] = useState(0)
  const [list, setList] = useState(false)
  const [filter, setFilter] = useState('All')
  const recurring = useRecurringSeries()
  const today = toISODate(new Date())
  const requestedMonth = params.get('month') ?? ''
  const [month, change] = useState(
    /^20\d\d-(0[1-9]|1[012])$/.test(requestedMonth) ? requestedMonth : today.slice(0, 7),
  )
  const [kind, setKind] = useState<Series['kind']>('Bill')

  const date = parseLocalDate(month + '-01')
  const { start, end } = monthBounds(date)
  const prev = toISODate(new Date(date.getFullYear(), date.getMonth() - 1, 1))
  const a = useAccountsWithBalance(),
    t = useTransactionsMonthAll(date),
    b = useMonthBudgets(start),
    previous = useTransactionsMonthAll(parseLocalDate(prev)),
    cats = useCategories()
  const from = historyStart(data, start)
  const history = useTransactionsRange(
    from,
    toISODate(new Date(date.getFullYear(), date.getMonth(), 0)),
    { enabled: !!from },
  )
  if (from && history.isError) return <p>Could not load rollover history. Refresh to retry.</p>
  if (from && !history.data) return <p>Loading rollover history…</p>
  if (!data) return <p>Could not read this plan. Refresh to retry.</p>
  if ([a, t, b, cats].some((q) => q.isError))
    return <p>Unable to load the full plan. Check your connection and refresh.</p>
  if (!a.data || !t.data || !b.data || !cats.data) return <p>Loading your plan…</p>
  const plan = data
  function update(edit: Partial<Ledger>) {
    const next = { ...plan, ...edit }
    try {
      docs.setItem(storage, JSON.stringify(next))
      setData(next)
      window.dispatchEvent(new window.Event('planchange'))
      return true
    } catch {
      toast.error('Could not prepare your plan changes.')
      return false
    }
  }
  const pref = plan.months[start] ?? {}
  function monthUpdate(patch: typeof pref) {
    update({ months: { ...plan.months, [start]: { ...pref, ...patch } } })
  }
  // Filter the view only. Keep dormant records intact when saving changes.
  const registerHidden = prefs.transactionPlan ?? []
  const effectivePref = {
    ...pref,
    excludedRows: [...new Set([...(pref.excludedRows ?? []), ...registerHidden])],
  }
  const combined = {
    ...plan,
    months: { ...plan.months, [start]: effectivePref },
    goals: [],
    series: plan.series.filter((s) => s.kind !== 'Refund'),
  }
  const visible = (id: string) => !prefs.plan.includes(id)
  const txns = t.data.filter((x) => visible(x.account_id))
  const accounts = a.data.filter((x) => visible(x.id))
  const events = calendar(combined, start, end).filter((e) => visible(e.account))
  const balances = rolloverAt(
    combined,
    start,
    (history.data ?? []).filter((t) => !registerHidden.includes(t.id)),
    visible,
    cats.data,
  )
  const totals = summarize(combined, start, prev, events, txns, b.data, balances, cats.data)
  const categoryNames = cats.data.map((c) => c.name)
  function applyTarget(name: string, edit: TargetEdit) {
    if (
      edit.kind === 'series' &&
      edit.category !== name &&
      totals.rows.some((r) => r.name === edit.category)
    ) {
      toast.error('This category already has a target.')
      return false
    }
    return update(editTarget(plan, start, name, edit))
  }
  const remaining = Math.max(0, 1 + daysBetween(today > start ? today : start, end))
  const options = (list = accounts) =>
    list.map((x) => (
      <option key={x.id} value={x.id}>
        {x.name} {x.mask}
      </option>
    ))
  const registered = new Set(Object.values(plan.exceptions).flatMap((o) => [o.link, o.second]))
  function edit(e: Event, patch: Ledger['exceptions'][string]) {
    return update({
      exceptions: { ...plan.exceptions, [e.key]: { ...plan.exceptions[e.key], ...patch } },
    })
  }
  function match(e: Event, second = false) {
    const key = second ? 'second' : 'link'
    const incoming = second || e.kind === 'Payroll'
    const possible = txns.filter(
      (x) =>
        x.account_id === (second ? e.destination : e.account) &&
        !x.hidden &&
        !effectivePref.excludedRows.includes(x.id) &&
        (e.kind === 'Transfer' || (!planTransfer(x) && planIncome(x) === incoming)) &&
        (e.kind === 'Transfer' || (!x.exclude_from_totals && !x.transfer_group_id)) &&
        x.amount < 0 === incoming &&
        (!registered.has(x.id) || e[key] === x.id),
    )
    return (
      <label className="min-w-0">
        {second ? 'Receiving transaction' : 'Match bank entry'}
        <select
          className={control}
          value={e[key] ?? ''}
          onChange={(ev) => edit(e, { [key]: ev.target.value || undefined })}
        >
          <option value="">Unmatched</option>
          {possible
            .filter((x) => e.kind !== 'Payroll' || cents(-x.amount) === e.net)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {formatShortDate(x.effective_date)} · {money(cents(Math.abs(x.amount)))} ·{' '}
                {x.merchant_name ?? x.description}
              </option>
            ))}
        </select>
      </label>
    )
  }

  const ideas = targetIdeas(
    (previous.data ?? []).filter(
      (t) => visible(t.account_id) && !combined.months[prev]?.excludedRows?.includes(t.id),
    ),
    [...totals.rows.map((r) => r.name), ...(pref.skip ?? [])],
    cats.data,
  )
  const spending = new Map(targetIdeas(totals.spendTx, []).map((r) => [r.name, r.target]))
  // Spending above a category limit belongs in Other Spend. Carry was funded earlier.
  const planned = totals.rows.reduce(
    (sum, r) => sum + Math.min(r.posted, r.target) + r.reserve - r.rollover, 0,
  )
  const sections = [
    { label: 'Income', id: 'income', value: totals.income, color: '#79ca91' },
    { label: 'Bills', id: 'bills', value: -totals.outstanding, color: '#8170ef' },
    { label: 'Planned Spend', id: 'planned', value: -planned, color: '#76c9dc' },
    {
      label: 'Other Spend',
      id: 'other',
      value: planned + totals.broughtForward - totals.reserved - totals.spend,
      color: '#d571e6',
    },
  ]
  const segments = [
    ...sections.slice(1).map((r) => ({ ...r, value: Math.max(0, -r.value) })),
    { color: '#79ca91', value: Math.max(0, totals.available) },
  ]
  const sum = segments.reduce((n, s) => n + s.value, 0)
  const ring = segments
    .map(
      (seg, i) =>
        seg.color +
        ' 0 ' +
        (segments.slice(0, i + 1).reduce((n, s) => n + s.value, 0) * 100) / (sum || 1) +
        '%',
    )
    .join(',')
  const selected = sections.find((x) => x.id === view) ?? sections[0]
  const posted =
    selected.id === 'income'
      ? totals.incomeTx
      : totals.spendTx.filter((t) => !totals.rows.some((r) => r.name === t.categories?.name))
  const incomeOnly = view === 'deposits'
  const activeFilter = incomeOnly ? 'Payroll' : filter
  const covered = new Set(events.flatMap((e) => [e.link, e.second]))
  const filtered = events.filter((e) => activeFilter === 'All' || e.kind === activeFilter)
  const openSeries = (item: Partial<Series> = {}) => {
    setDraft(item)
    setAction(null)
    setOrigin(null)
    setKind(item.kind ?? 'Bill')
  }
  function openFromBank(t: Transaction, once = false) {
    openSeries({
      name: displayName(t),
      kind: planIncome(t) ? 'Payroll' : 'Bill',
      account: t.account_id,
      date: t.effective_date,
      frequency: once ? 'Once' : 'Monthly',
      category: t.categories?.name ?? '',
      gross: cents(Math.abs(t.amount)),
    })
    setOrigin(t)
  }
  function bankMenu(t: Transaction) {
    const linkedReminder = events.find((e) => e.link === t.id && e.excluded)
    const excluded = !!linkedReminder || effectivePref.excludedRows.includes(t.id)
    const canSchedule =
      !excluded && !covered.has(t.id) && !t.pending && (t.amount > 0 || planIncome(t))
    return (
      <PlanOptions
        name={displayName(t)}
        actions={[
          {
            label: excluded ? 'Include in Spending Plan' : 'Exclude from Spending Plan',
            run: () => {
              if (linkedReminder) edit(linkedReminder, { excluded: false })
              if (pref.excludedRows?.includes(t.id))
                monthUpdate({ excludedRows: pref.excludedRows.filter((id) => id !== t.id) })
              savePrefs({
                transactionPlan: excluded
                  ? registerHidden.filter((id) => id !== t.id)
                  : [...registerHidden, t.id],
              })
            },
          },
          {
            label: prefs.transactionReports?.includes(t.id)
              ? 'Include in Reports'
              : 'Exclude from Reports',
            run: () =>
              savePrefs({
                transactionReports: prefs.transactionReports?.includes(t.id)
                  ? prefs.transactionReports.filter((id) => id !== t.id)
                  : [...(prefs.transactionReports ?? []), t.id],
              }),
          },
          { label: 'Make recurring', disabled: !canSchedule, run: () => openFromBank(t) },
        ]}
      />
    )
  }
  function reminderMenu(e: Event) {
    const linked = !!e.link || !!e.second
    return (
      <PlanOptions
        name={e.name + ' · ' + formatShortDate(e.date)}
        actions={[
          {
            label: 'Edit reminder',
            disabled: linked || e.skip,
            run: () => setAction({ event: e, mode: 'occurrence' }),
          },
          {
            label: 'View series',
            disabled: linked,
            run: () => {
              const series = plan.series.find((s) => s.id === e.id)!
              openSeries({ ...series, date: e.date, gross: series.gross - series.deductions })
              setAction({ event: e, mode: 'series' })
            },
          },
          {
            label:
              e.kind === 'Payroll'
                ? 'Mark as received (add to transactions)'
                : 'Mark as paid (add to transactions)',
            disabled:
              linked ||
              e.skip ||
              e.kind === 'Transfer' ||
              e.date > today ||
              !accounts.some((a) => a.id === e.account && a.is_active !== false),
            run: () => setRecord(e),
          },
          {
            label: linked ? 'Review match' : 'Link to transaction',
            disabled: e.skip,
            run: () => setAction({ event: e, mode: 'match' }),
          },
          ...(linked
            ? [
                {
                  label: 'Unlink transaction',
                  run: () => edit(e, { link: undefined, second: undefined }),
                },
              ]
            : []),
          {
            label: e.excluded ? 'Include in Spending Plan' : 'Exclude from Spending Plan',
            disabled: e.skip,
            run: () => edit(e, { excluded: !e.excluded }),
          },
          {
            label: e.excludeReports ? 'Include in Reports' : 'Exclude from Reports',
            disabled: e.skip,
            run: () => edit(e, { excludeReports: !e.excludeReports }),
          },
          {
            label: e.skip ? 'Restore reminder' : 'Dismiss reminder',
            disabled: linked,
            run: () => edit(e, { skip: !e.skip }),
          },
          {
            label: e.frequency === 'Once' ? 'Delete reminder' : 'End series',
            disabled: linked,
            destructive: true,
            run: () => setAction({ event: e, mode: 'end' }),
          },
        ]}
      />
    )
  }
  const cells = calendarCells(start, end)
  const weekIndex = Math.min(week, cells.length / 7 - 1)
  const visibleCells = period === 'Week' ? cells.slice(weekIndex * 7, weekIndex * 7 + 7) : cells
  const visibleEvents =
    period === 'Week' && !list ? filtered.filter((e) => visibleCells.includes(e.date)) : filtered
  const sorted = <T extends { name: string; rule?: {nickname: string} | null }>(xs: T[], value: (item: T) => number) =>
    sort === 'Default'
      ? xs
      : [...xs].sort((a, b) =>
          sort === 'Name' ? (a.rule?.nickname || a.name).localeCompare(b.rule?.nickname || b.name) : value(b) - value(a),
        )
  const monthPicker = (
    <div className="flex items-center justify-between gap-1">
      <input
        className="min-w-0 max-w-[190px] bg-transparent text-lg font-semibold"
        aria-label="Month"
        type="month"
        min="2000-01"
        max="2100-12"
        value={month}
        onChange={(e) => {
          if (e.target.value && e.target.validity.valid) change(e.target.value)
        }}
      />
      {[-1, 1].map((step) => (
        <button
          key={step}
          disabled={month === (step === 1 ? '2100-12' : '2000-01')}
          className="h-8 w-8 shrink-0 rounded-lg bg-muted text-xl"
          aria-label={step === 1 ? 'Next month' : 'Previous month'}
          onClick={() =>
            change(toISODate(new Date(date.getFullYear(), date.getMonth() + step, 1)).slice(0, 7))
          }
        >
          {step === 1 ? '›' : '‹'}
        </button>
      ))}
    </div>
  )
  const primary = 'rounded-lg bg-violet-700 px-4 py-2 text-sm font-medium text-white'
  const renderEntry = (e: (typeof filtered)[number]) => (
    <div className="grid grid-cols-[1fr_auto] gap-2 border-t py-2 items-start" key={e.key}>
      <details id={e.key} className="min-w-0 pt-1">
        <summary className="cursor-pointer">
          {formatShortDate(e.date)} · <b>{e.name}</b> · {money(e.net)} ·{' '}
          {e.excluded
            ? 'Excluded'
            : e.skip
              ? 'Skipped'
              : e.link
                ? 'Matched'
                : e.date < today
                  ? 'Overdue'
                  : e.kind === 'Payroll'
                    ? 'Income'
                    : e.kind}
        </summary>
        <div className="mt-3 grid gap-3">
          <p>
            {e.frequency} · {accounts.find((x) => x.id === e.account)?.name}{' '}
          </p>
          {!e.skip && (
            <>
              {match(e)}
              {e.destination && match(e, true)}
              {e.kind !== 'Payroll' && !e.link && (
                <label>
                  Amount this time
                  <input
                    className={control}
                    type="number"
                    min=".01"
                    step=".01"
                    defaultValue={e.net / 100}
                    onBlur={(ev) => {
                      if (ev.target.value && ev.target.validity.valid)
                        edit(e, { amount: cents(Number(ev.target.value)) })
                    }}
                  />
                </label>
              )}
            </>
          )}
          <div className={row}>
            <Button
              variant="outline"
              disabled={!!e.link || !!e.second}
              onClick={() => edit(e, { skip: !e.skip })}
            >
              {e.skip ? 'Restore' : 'Skip this time'}
            </Button>
          </div>
        </div>
      </details>
      {reminderMenu(e)}
    </div>
  )
  const sourceId = params.get('transaction')
  const source = txns.find(
    (t) =>
      t.id === sourceId &&
      !t.hidden &&
      !t.exclude_from_totals &&
      !planTransfer(t) &&
      !effectivePref.excludedRows.includes(t.id) &&
      !registered.has(t.id),
  )
  const intent = params.get('action')
  const matches = source
    ? events.filter(
        (e) =>
          e.account === source.account_id &&
          !e.link &&
          !e.skip &&
          e.kind !== 'Transfer' &&
          (e.kind === 'Payroll') === planIncome(source) &&
          e.net === cents(Math.abs(source.amount)),
      )
    : []
  return (
    <main className="grid min-w-0 grid-cols-1 gap-5 pb-12 text-sm">
      {sourceId && (
        <section className={panel}>
          <div className={row}>
            <strong>
              {source
                ? displayName(source) + ' · ' + money(cents(Math.abs(source.amount)))
                : 'No eligible transaction in this month'}
            </strong>
            <Button variant="ghost" onClick={() => show('calendar')}>
              Cancel
            </Button>
          </div>
          {source &&
            (intent === 'link' ? (
              matches.length ? (
                matches.map((e) => (
                  <Button
                    variant="outline"
                    key={e.key}
                    onClick={() => {
                      if (edit(e, { link: source.id })) show('calendar')
                    }}
                  >
                    Link to {e.name} · {formatShortDate(e.date)}
                  </Button>
                ))
              ) : (
                <p>No unmatched reminder for this account, direction and amount.</p>
              )
            ) : source.pending || (!planIncome(source) && source.amount < 0) ? (
              <p>Choose a posted expense or deposit.</p>
            ) : (
              <Button onClick={() => openFromBank(source, intent === 'one-time')}>
                {intent === 'one-time' ? 'Create one-time reminder' : 'Create recurring series'}
              </Button>
            ))}
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {Object.entries({
            Overview: 'income',
            'Bills & income': 'calendar',
          }).map(([name, id]) => (
            <button
              key={id}
              aria-pressed={tab === name}
              className="border-b-2 border-transparent px-2 py-3 font-semibold aria-pressed:border-violet-600 aria-pressed:text-violet-600"
              onClick={() => show(id)}
            >
              {name}
            </button>
          ))}
        </div>
        <button className="text-primary font-medium" onClick={() => setImporting(true)}>
          Import plan
        </button>
        {tab !== 'Overview' && monthPicker}
      </div>
      {importing && (
        <PlanImportDialog
          plan={plan}
          accounts={accounts}
          save={(next, m) => {
            if (update(next)) {
              change(m)
              setImporting(false)
              toast.success('Selected entries added to your plan')
            }
          }}
          close={() => setImporting(false)}
        />
      )}
      {tab === 'Overview' && (
        <div className="grid min-w-0 grid-cols-1 rounded-2xl border bg-card lg:grid-cols-[minmax(305px,27%)_minmax(0,1fr)]">
          <aside className="grid content-start gap-3 border-b p-4 lg:border-b-0 lg:border-r xl:p-6">
            {monthPicker}
            {sections.map((item) => (
              <button
                key={item.id}
                aria-pressed={selected === item}
                onClick={() => show(item.id)}
                className="flex items-center gap-2 rounded-xl border p-3 text-left hover:bg-muted aria-pressed:border-violet-600 aria-pressed:ring-1 aria-pressed:ring-violet-600 xl:py-4"
              >
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-2xl font-bold text-white"
                  style={{ background: item.color }}
                >
                  {item.id === 'income' ? '+' : '−'}
                </span>
                <span>{item.label}</span>
                <strong className="ml-auto tabular-nums xl:text-base">{money(item.value)}</strong>
              </button>
            ))}
            <div className="grid justify-items-center gap-1 border-t pt-4 text-center">
              {totals.broughtForward !== 0 && <p>Carried in {money(totals.broughtForward)}</p>}
              Left this month<strong className="text-2xl">{money(totals.available)}</strong>
              <div
                className="my-1 grid h-28 w-28 place-items-center rounded-full"
                style={{ background: sum ? 'conic-gradient(' + ring + ')' : '#d6dde6' }}
                aria-hidden="true"
              >
                <div className="h-12 w-12 rounded-full bg-card" />
              </div>
              {remaining ? money(totals.available / remaining) + ' left per day' : 'Month complete'}
            </div>
          </aside>
          <section className="grid min-w-0 content-start gap-5 p-4 xl:p-6">
            <div className={row + ' border-b pb-4'}>
              <h2 className="text-lg font-semibold">
                {selected.label} {money(selected.value)}
              </h2>
              {selected.id === 'planned' ? (
                <button
                  className={primary}
                  onClick={() => document.getElementById('plan-target')?.focus()}
                >
                  ＋ Expense
                </button>
              ) : (
                selected.id !== 'other' && (
                  <button
                    className={primary}
                    onClick={() =>
                      openSeries({ kind: selected.id === 'income' ? 'Payroll' : 'Bill' })
                    }
                  >
                    ＋ {selected.id === 'income' ? 'Income' : 'Bill'}
                  </button>
                )
              )}
            </div>
            {selected.id === 'planned' && (
              <div className={row}>
                <label>
                  Sort by{' '}
                  <select
                    aria-label="Sort planned expenses"
                    className="rounded-lg bg-muted p-2"
                    value={sort}
                    onChange={(e) => setSort(e.target.value as typeof sort)}
                  >
                    {['Default', 'Name', 'Amount'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant={!cards ? 'secondary' : 'ghost'}
                    aria-pressed={!cards}
                    onClick={() => setCards(false)}
                  >
                    List
                  </Button>
                  <Button
                    size="sm"
                    variant={cards ? 'secondary' : 'ghost'}
                    aria-pressed={cards}
                    onClick={() => setCards(true)}
                  >
                    Card
                  </Button>
                  <PlanOptions
                    name="Planned Spend"
                    actions={[
                      {
                        label: 'Add expense',
                        run: () => document.getElementById('plan-target')?.focus(),
                      },
                      {
                        label: 'Release all unspent funds',
                        disabled: !totals.rows.some((r) => r.reserve && !r.rule?.rollover),
                        run: () =>
                          monthUpdate({
                            release: [
                              ...new Set([
                                ...(pref.release ?? []),
                                ...totals.rows
                                  .filter((r) => r.reserve && !r.rule?.rollover)
                                  .map((r) => r.name),
                              ]),
                            ],
                          }),
                      },
                      {
                        label: plan.autoRelease ? 'Turn off auto-release' : 'Turn on auto-release',
                        run: () => update({ autoRelease: !plan.autoRelease }),
                      },
                    ]}
                  />
                </div>
                {plan.autoRelease && (
                  <p className={hint}>
                    Auto-release is on for closed months. Expenses with rollover keep their balance.
                  </p>
                )}
              </div>
            )}
            {selected.id === 'bills' ? (
              <>
                <p>Unmatched commitments. Matched purchases count in your spend.</p>
                {events
                  .filter((e) => e.kind !== 'Payroll' && !e.skip)
                  .map((e) => (
                    <div key={e.key} className={row}>
                      <span>
                        {formatShortDate(e.date)} · {e.name}
                      </span>
                      <span>
                        {money(e.net)} {e.excluded ? ' · Excluded' : e.link ? ' · Matched' : ''}
                      </span>
                      {reminderMenu(e)}
                    </div>
                  ))}
                <Button variant="outline" onClick={() => show('calendar')}>
                  Open payment calendar
                </Button>
              </>
            ) : (
              selected.id !== 'planned' && (
                <div className="grid gap-2 rounded-xl bg-sky-50/70 p-4 dark:bg-muted">
                  <h3 className="mb-2 text-base">Included this month</h3>
                  {selected.id === 'other' && totals.rows.filter(r => r.posted > r.target).map(r => (
                    <div key={r.name} className={row}>
                      <span>{r.rule?.nickname || r.name} · over target</span>
                      <b>{money(r.target - r.posted)}</b>
                    </div>
                  ))}
                  {posted.map((t) => (
                    <div
                      key={t.id}
                      className="grid items-center gap-2 rounded-lg border bg-card p-4 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
                    >
                      <strong className="truncate">{displayName(t)}</strong>
                      <span>{formatShortDate(t.effective_date)}</span>
                      <span className="truncate text-muted-foreground">
                        {t.categories?.name ?? 'Uncategorized'}
                      </span>
                      <b className={t.amount < 0 ? 'text-right text-emerald-600' : 'text-right'}>
                        {money(cents(-t.amount))}
                      </b>
                      {bankMenu(t)}
                    </div>
                  ))}
                  {selected.id === 'income' &&
                    events
                      .filter((e) => e.kind === 'Payroll' && !e.skip && !e.link)
                      .map((e) => (
                        <div className={row + ' rounded-lg border bg-card p-4'} key={e.key}>
                          {e.name} · {formatShortDate(e.date)} · Scheduled{' '}
                          <strong>
                            {money(e.net)} {e.excluded ? ' · Excluded' : ''}
                          </strong>
                          {reminderMenu(e)}
                        </div>
                      ))}
                  <details className="border-t pt-3">
                    <summary className="cursor-pointer font-medium">
                      Excluded this month (
                      {
                        totals.excluded.filter((t) => planIncome(t) === (selected.id === 'income'))
                          .length
                      }
                      )
                    </summary>
                    {totals.excluded
                      .filter((t) => planIncome(t) === (selected.id === 'income'))
                      .map((t) => (
                        <div key={t.id} className={row + ' border-b py-2'}>
                          <span>
                            {displayName(t)} · {formatShortDate(t.effective_date)}
                          </span>
                          <strong>{money(cents(-t.amount))}</strong>
                          {bankMenu(t)}
                        </div>
                      ))}
                    {selected.id === 'income' && (
                      <p className={hint}>
                        Transfers are excluded automatically. Spending category credits reduce
                        spending.
                      </p>
                    )}
                  </details>
                  {!posted.length && <p className={hint}>No bank entries for this section.</p>}
                </div>
              )
            )}
            {selected.id === 'income' && (
              <details className="rounded-xl border p-4" open={pref.income != null}>
                <summary className="cursor-pointer font-medium">
                  Income &amp; transfer settings {pref.income != null ? '· Override active' : ''}
                </summary>
                <div className="grid gap-3 pt-3">
                  <label>
                    Override total take-home income
                    <input
                      key={month}
                      className={control}
                      placeholder="Use actual and scheduled income"
                      type="number"
                      min="0"
                      step=".01"
                      defaultValue={pref.income == null ? '' : pref.income / 100}
                      onBlur={(e) => {
                        if (e.target.validity.valid)
                          monthUpdate({
                            income: e.target.value ? cents(Number(e.target.value)) : undefined,
                          })
                      }}
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!pref.transfers}
                      onChange={(e) => monthUpdate({ transfers: e.target.checked })}
                    />{' '}
                    Reserve scheduled outgoing transfers
                  </label>
                </div>
              </details>
            )}
            {(selected.id === 'planned' ||
              (selected.id === 'income' && totals.rows.length > 0)) && (
              <>
                {selected.id === 'income' && <h3 className="font-semibold">Planned spending</h3>}
                <div className={cards ? 'grid gap-3 md:grid-cols-2' : 'grid gap-3'}>
                  {sorted(totals.rows, (r) => r.target).map((r) => {
                    const released = r.autoReleased || pref.release?.includes(r.name)
                    return (
                      <div key={r.name} className="min-w-0 rounded-xl border p-3 sm:p-4 [container-type:inline-size]">
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1">
                          <ExpenseMenu
                            summary={money(r.actual) + ' of ' + money(r.target)}
                            autoReleased={r.autoReleased}
                            category={r.name}
                            categories={categoryNames}
                            amount={r.base}
                            rule={r.rule}
                            rollover={r.rollover}
                            spent={r.posted}
                            remaining={r.remaining}
                            released={released}
                            apply={(edit) => applyTarget(r.name, edit)}
                          />
                        </div>
                        <div
                          className="my-2 h-3 w-full overflow-hidden rounded-full bg-muted"
                          role="progressbar"
                          aria-label={r.rule?.nickname || r.name}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.min(100, Math.max(0, Math.round(r.actual * 100 / Math.max(1, r.target))))}
                          aria-valuetext={money(r.actual) + ' of ' + money(r.target)}
                        >
                          <div className="h-full rounded-full" style={{
                            backgroundColor: r.actual > r.target ? '#ef7966' : '#76becd',
                            width: Math.max(0, Math.min(100, r.actual * 100 / Math.max(1, r.target))) + '%',
                          }} />
                        </div>
                        <div className={row}>
                          {r.actual > r.target ? (
                            <strong className="text-red-600">
                              {money(r.actual - r.target)} overspent
                            </strong>
                          ) : (
                            money(r.reserve) + (r.rule?.rollover ? ' available with rollover' : ' available to spend')
                          )}
                          {(r.rule?.rollover || r.rollover !== 0) && (
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
                              <span>Monthly target {money(r.base)}</span>
                              <span className={r.rollover < 0 ? 'text-destructive' : 'text-primary'}>
                                Rollover {r.rollover > 0 ? '+' : ''}{money(r.rollover)}
                              </span>
                            </div>
                          )}
                          {released && <span>Released</span>}
                        </div>
                      </div>
                    )
                  })}
                </div>
                {selected.id === 'planned' && ideas.length > 0 && (
                  <>
                    <h3>Suggested targets · last month’s posted spending</h3>
                    <div className={cards ? 'grid gap-3 md:grid-cols-2' : 'grid gap-3'}>
                      {sorted(ideas, (i) => i.target).map((i) => {
                        const actual = spending.get(i.name) ?? 0
                        return (
                          <div
                            key={i.name}
                            className={
                              'grid items-center gap-3 rounded-xl border p-4 ' +
                              (!cards ? 'sm:grid-cols-[1fr_2fr_auto_auto]' : '')
                            }
                          >
                            <strong>{i.name}</strong>
                            <div>
                              <div className={row + ' text-xs'}>
                                <span>Spent {money(actual)}</span>
                                <span>Prior {money(i.target)}</span>
                              </div>
                              <div className="mt-1 h-5 rounded-md bg-cyan-100">
                                <div
                                  className="h-full rounded-md"
                                  style={{
                                    background: actual > i.target ? '#ef7966' : '#79bfce',
                                    width: Math.min(100, (actual * 100) / i.target) + '%',
                                  }}
                                />
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              onClick={() =>
                                applyTarget(i.name, { kind: 'month', amount: i.target })
                              }
                            >
                              Use target
                            </Button>
                            <ExpenseMenu
                              suggested
                              category={i.name}
                              categories={categoryNames}
                              amount={i.target}
                              spent={actual}
                              remaining={0}
                              apply={(edit) => applyTarget(i.name, edit)}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
                <form
                  className="grid items-end gap-2 md:grid-cols-3"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const f = new FormData(e.currentTarget)
                    const name = String(f.get('name')).trim()
                    if (
                      name &&
                      applyTarget(name, { kind: 'month', amount: cents(Number(f.get('target'))) })
                    )
                      e.currentTarget.reset()
                  }}
                >
                  <label>
                    Person or category
                    <input id="plan-target" className={control} required name="name" />
                  </label>
                  {amount('Monthly target', 'target', true, 0)}
                  <Button>Set target</Button>
                </form>
              </>
            )}
          </section>
        </div>
      )}
      {tab === 'Bills & income' && (
        <>
          <section className={panel}>
            <div className={row}>
              <div className="flex items-center gap-2">
                <Button variant={list ? 'secondary' : 'ghost'} onClick={() => setList(true)}>
                  Agenda
                </Button>
                <Button variant={!list ? 'secondary' : 'ghost'} onClick={() => setList(false)}>
                  Calendar
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    change(today.slice(0, 7))
                    setPeriod('Month')
                    setWeek(0)
                  }}
                >
                  Today
                </Button>
              </div>
              <button
                className={primary}
                onClick={() => openSeries({ kind: incomeOnly ? 'Payroll' : 'Bill' })}
              >
                ＋ {incomeOnly ? 'Income' : 'Series'}
              </button>
            </div>
            <div className={row}>
              <h2 className="font-semibold">Payment calendar</h2>
              {!list && (
                <div className="flex flex-wrap items-center gap-2">
                  {(['Week', 'Month', 'Year'] as const).map((k) => (
                    <button
                      key={k}
                      aria-pressed={period === k}
                      className="rounded px-3 py-2 aria-pressed:bg-secondary-container"
                      onClick={() => {
                        setPeriod(k)
                        if (k === 'Week') setWeek(Math.max(0, Math.floor(cells.indexOf(today) / 7)))
                      }}
                    >
                      {k}
                    </button>
                  ))}
                  {period === 'Week' && (
                    <>
                      <Button
                        variant="ghost"
                        disabled={weekIndex === 0}
                        onClick={() => setWeek(weekIndex - 1)}
                      >
                        Previous week
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={weekIndex + 1 >= cells.length / 7}
                        onClick={() => setWeek(weekIndex + 1)}
                      >
                        Next week
                      </Button>
                    </>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {Object.entries({
                  All: 'All',
                  Payroll: 'Income',
                  Bill: 'Bills',
                  Subscription: 'Subscriptions',
                  Transfer: 'Transfers',
                }).map(([value, label]) => (
                  <button
                    key={value}
                    className="rounded-md bg-muted px-2 py-1 aria-pressed:text-violet-700 aria-pressed:bg-violet-100"
                    aria-pressed={activeFilter === value}
                    onClick={() => {
                      setFilter(value)
                      show(value === 'Payroll' ? 'deposits' : 'calendar')
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {!list && period === 'Year' && (
              <div className="grid gap-3 sm:grid-cols-3">
                {Array.from({ length: 12 }, (_, i) => {
                  const d = new Date(date.getFullYear(), i, 1)
                  const bounds = monthBounds(d)
                  const items = calendar(combined, bounds.start, bounds.end).filter(
                    (e) =>
                      visible(e.account) &&
                      !e.skip &&
                      (activeFilter === 'All' || activeFilter === e.kind),
                  )
                  return (
                    <button
                      key={i}
                      className="rounded-xl border p-4 text-left hover:bg-muted"
                      onClick={() => {
                        change(bounds.start.slice(0, 7))
                        setPeriod('Month')
                      }}
                    >
                      <strong>{d.toLocaleDateString(undefined, { month: 'long' })}</strong>
                      <p>{items.length} scheduled</p>
                    </button>
                  )
                })}
              </div>
            )}
            {!list && period !== 'Year' && (
              <div className="grid grid-cols-7">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
                  <span key={day} className="py-3 text-center text-xs">
                    {day}
                  </span>
                ))}
                {visibleCells.map((day, i) => {
                  const entries = filtered.filter((e) => e.date === day)
                  const deposits =
                    activeFilter === 'All' || incomeOnly
                      ? totals.incomeTx.filter(
                          (t) => t.effective_date === day && !covered.has(t.id),
                        )
                      : []
                  const charges =
                    activeFilter === 'All' || activeFilter === 'Bill'
                      ? totals.spendTx.filter(
                          (t) =>
                            t.effective_date === day &&
                            t.spend_pattern === 'fixed' &&
                            !covered.has(t.id),
                        )
                      : []
                  return (
                    <div
                      key={day}
                      className={
                        'min-h-20 min-w-0 border-t p-1 text-xs lg:min-h-[103px] ' +
                        (i % 7 === 0 || i % 7 === 6 ? 'bg-muted/60 ' : '') +
                        (day < start || day > end ? 'opacity-40' : '')
                      }
                    >
                      <button
                        disabled={day < start || day > end}
                        aria-label={'Schedule on ' + day}
                        onClick={() =>
                          openSeries({ date: day, kind: incomeOnly ? 'Payroll' : 'Bill' })
                        }
                        className={
                          'mb-1 h-6 w-6 rounded-full hover:bg-violet-200 ' +
                          (day === today ? 'bg-violet-700 text-white' : '')
                        }
                      >
                        {Number(day.slice(-2))}
                      </button>
                      {entries.map((e) => (
                        <button
                          key={e.key}
                          onClick={() => {
                            const entry = document.getElementById(e.key) as HTMLDetailsElement
                            entry.open = true
                            entry.scrollIntoView({ block: 'center' })
                          }}
                          title={e.name + ' · ' + money(e.net)}
                          className={
                            'mb-1 flex w-full min-w-0 gap-1 rounded p-1 text-left ' +
                            (e.skip ? 'line-through ' : '') +
                            (e.kind === 'Payroll'
                              ? 'bg-green-100 text-green-900'
                              : 'bg-violet-100 text-violet-950')
                          }
                        >
                          <span className="truncate">{e.name}</span>
                          <b className="ml-auto hidden lg:block">{money(e.net)}</b>
                        </button>
                      ))}
                      {[...deposits, ...charges].map((t) => (
                        <div
                          key={t.id}
                          title={displayName(t) + ' · ' + money(cents(-t.amount))}
                          className={
                            'mb-1 flex gap-1 rounded p-1 ' +
                            (t.amount < 0
                              ? 'bg-green-100 text-green-900'
                              : 'bg-violet-100 text-violet-950')
                          }
                        >
                          <span className="truncate">
                            {t.pending ? '◷' : '✓'} {displayName(t)}
                          </span>
                          <b className="ml-auto hidden lg:block">
                            {money(cents(Math.abs(t.amount)))}
                          </b>
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>
            )}
            {!list && (
              <p className={hint}>
                ✓ Posted · ◷ Pending · Bank entries show income and fixed charges. Select a date to
                schedule an entry.
              </p>
            )}
            {!list && period !== 'Year' && !visibleEvents.length && (
              <p>No scheduled entries for this selection.</p>
            )}
            {list ? (
              <PaymentCalendar key={start} start={start} today={today} events={filtered}>
                {renderEntry}
              </PaymentCalendar>
            ) : (
              period !== 'Year' && visibleEvents.map(renderEntry)
            )}
          </section>

          {!incomeOnly && (
            <section className={panel}>
              <h3 className="font-semibold">Recurring charges to review</h3>
              <p className={hint}>
                These estimates only enter your plan after you confirm a series.
              </p>
              {recurring.isError && <p>Unable to load recurring charges.</p>}
              {(recurring.data ?? [])
                .filter(
                  (r) =>
                    r.status !== 'ignored' &&
                    r.status !== 'removed' &&
                    r.nextExpected >= today &&
                    r.occurrences.every(
                      (t) =>
                        visible(t.account_id) &&
                        !t.hidden &&
                        !t.exclude_from_totals &&
                        !t.transfer_group_id,
                    ) &&
                    !combined.series.some(
                      (e) => e.name === r.displayName && (!e.end || e.end >= today),
                    ),
                )
                .map((r) => (
                  <div className={row} key={r.merchantKey}>
                    <span>
                      {r.displayName} · {money(cents(r.avgAmount))} · {r.cadence} ·{' '}
                      {formatShortDate(r.nextExpected)}
                    </span>
                    <Button
                      variant="outline"
                      onClick={() =>
                        openSeries({
                          kind: 'Subscription',
                          name: r.displayName,
                          account: r.occurrences.at(-1)?.account_id,
                          gross: cents(r.avgAmount),
                          date: r.nextExpected,
                          frequency: (
                            {
                              monthly: 'Monthly',
                              weekly: 'Weekly',
                              biweekly: 'Biweekly',
                              yearly: 'Yearly',
                            } as const
                          )[r.cadence],
                        })
                      }
                    >
                      Review
                    </Button>
                  </div>
                ))}
            </section>
          )}
        </>
      )}
      {record && (
        <RecordReminder
          entry={record}
          account={accounts.find((a) => a.id === record.account)?.name ?? ''}
          categoryId={cats.data.find((c) => c.name === record.category)?.id}
          close={() => setRecord(null)}
          link={(id) => {
            if (!edit(record, { link: id }))
              toast.error(
                'Transaction created. Storage unavailable, link the existing entry manually.',
              )
            setRecord(null)
          }}
        />
      )}
      {action && action.mode !== 'series' && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setAction(null)
          }}
        >
          <DialogContent>
            <DialogTitle>
              {action.mode === 'end'
                ? action.event.frequency === 'Once'
                  ? 'Delete reminder'
                  : 'End series'
                : action.mode === 'match'
                  ? 'Link to transaction'
                  : 'Edit reminder'}
            </DialogTitle>
            <DialogDescription>
              {action.event.name} · {formatShortDate(action.event.date)} · {money(action.event.net)}
            </DialogDescription>
            {action.mode === 'match' ? (
              <>
                <p>
                  Match an entry from the same account this month. This updates the plan only.
                </p>
                {match(events.find((e) => e.key === action.event.key) ?? action.event)}
                {action.event.destination &&
                  match(events.find((e) => e.key === action.event.key) ?? action.event, true)}
                <Button onClick={() => setAction(null)}>Done</Button>
              </>
            ) : action.mode === 'end' ? (
              <>
                <p>
                  Remove this and all later reminders in the series? Earlier reminders and bank
                  records stay intact.
                </p>
                <div className={row}>
                  <Button variant="outline" onClick={() => setAction(null)}>
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => {
                      try {
                        if (update(replaceSeries(plan, action.event))) setAction(null)
                      } catch (e) {
                        toast.error(String(e))
                      }
                    }}
                  >
                    Remove reminders
                  </Button>
                </div>
              </>
            ) : (
              <form
                className="grid gap-3"
                onSubmit={(ev) => {
                  ev.preventDefault()
                  const fields = new FormData(ev.currentTarget)
                  const name = String(fields.get('name')).trim()
                  if (!name) return toast.error('Enter a name.')
                  if (edit(action.event, { name, amount: cents(Number(fields.get('amount'))) }))
                    setAction(null)
                }}
              >
                <p>Changes apply to this occurrence only.</p>
                <label>
                  Name
                  <input
                    className={control}
                    required
                    name="name"
                    defaultValue={action.event.name}
                  />
                </label>
                {amount('Amount', 'amount', true, 0.01, action.event.net / 100)}
                <Button>Save reminder</Button>
              </form>
            )}
          </DialogContent>
        </Dialog>
      )}
      <Dialog
        open={!!draft}
        onOpenChange={(open) => {
          if (!open) {
            setDraft(null)
            setAction(null)
            setOrigin(null)
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogTitle>
            {action?.mode === 'series'
              ? 'Edit series'
              : origin
                ? 'Make recurring'
                : 'Schedule a payment or deposit'}
          </DialogTitle>
          <DialogDescription>
            {action?.mode === 'series'
              ? 'Replace this and future reminders, including later overrides. Earlier reminders stay intact.'
              : origin
                ? 'The first entry will match the original transaction. Later reminders are estimates.'
                : 'Save a reminder. No money moves between accounts.'}
          </DialogDescription>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              const read = (k: string) => String(f.get(k) ?? '').trim()
              const item: Series = {
                id: crypto.randomUUID(),
                kind,
                name: read('name'),
                date: origin?.effective_date ?? read('date'),
                account: origin?.account_id ?? read('account'),
                destination: read('dest') || undefined,
                frequency: read('frequency') as Series['frequency'],
                category: read('category'),
                gross: cents(Number(read('gross'))),
                deductions: 0,
              }
              if (
                !item.name ||
                item.gross <= item.deductions ||
                item.account === item.destination
              ) {
                toast.error('Check name, net amount and accounts')
                return
              }
              let next = { ...plan, series: [...plan.series, item] }
              if (action?.mode === 'series') {
                try {
                  next = replaceSeries(plan, action.event, item)
                } catch (e) {
                  toast.error(String(e))
                  return
                }
              }
              if (origin) {
                if (
                  !txns.some(
                    (t) => t.id === origin.id && t.amount === origin.amount && !t.pending,
                  ) ||
                  registered.has(origin.id)
                ) {
                  toast.error('Transaction changed. Reopen the entry to retry.')
                  return
                }
                next.exceptions = {
                  ...plan.exceptions,
                  [item.id + '@' + item.date]: {
                    link: origin.id,
                    amount: cents(Math.abs(origin.amount)),
                  },
                }
              }
              if (update(next)) {
                setAction(null)
                setOrigin(null)
                change(item.date.slice(0, 7))
                e.currentTarget.reset()
                setKind('Bill')
                setDraft(null)
                setFilter('All')
                show(item.kind === 'Payroll' ? 'deposits' : 'calendar')
              }
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Type
                <select
                  className={control}
                  disabled={!!origin}
                  value={kind}
                  onChange={(ev) => setKind(ev.target.value as Series['kind'])}
                >
                  {['Bill', 'Subscription', 'Payroll', 'Transfer'].map((k) => (
                    <option key={k} value={k}>
                      {k === 'Payroll' ? 'Income' : k}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name
                <input name="name" defaultValue={draft?.name} required className={control} />
              </label>
              <label>
                Account
                <select
                  disabled={!!origin}
                  required
                  defaultValue={draft?.account}
                  className={control}
                  name="account"
                >
                  {options()}
                </select>
              </label>
              {kind === 'Transfer' && (
                <label>
                  Destination
                  <select
                    required
                    defaultValue={draft?.destination}
                    className={control}
                    name="dest"
                  >
                    {options()}
                  </select>
                </label>
              )}
              {amount(
                kind === 'Payroll' ? 'Deposit amount' : 'Amount',
                'gross',
                true,
                0.01,
                draft?.gross ? draft.gross / 100 : undefined,
              )}
              <label>
                First date
                <input
                  name="date"
                  disabled={!!origin}
                  min={action?.event.date ?? '2000-01-01'}
                  max="2100-12-31"
                  required
                  type="date"
                  className={control}
                  defaultValue={draft?.date ?? (start > today || end < today ? start : today)}
                />
              </label>
              <label>
                Repeat
                <select defaultValue={draft?.frequency} name="frequency" className={control}>
                  {['Once', 'Weekly', 'Biweekly', 'Monthly', 'Quarterly', 'Yearly'].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Budget category
                <select defaultValue={draft?.category} name="category" className={control}>
                  <option value="">Outside budget</option>
                  {cats.data.map((c) => (
                    <option key={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <Button>{action?.mode === 'series' ? 'Save series' : 'Add to calendar'}</Button>
          </form>
        </DialogContent>
      </Dialog>
      <p className={hint}>
        Planning changes sync to your account. Reload on another device to see the latest changes.
      </p>
    </main>
  )
}
