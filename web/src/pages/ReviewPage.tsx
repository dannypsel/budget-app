import { subPreview } from '@/data/subPreview'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  useAccountsWithBalance,
  useTransactionsRange,
  useTransactionsByAccount,
} from '@/data/hooks'
import { isLiabilityType, type Transaction } from '@/types/domain'
import { useReviewPrefs, type StatementCheck } from '@/lib/reviewPrefs'
import { ReviewMenu, Action } from '@/components/ReviewMenu'
import { Dialog, DialogTitle, DialogContent, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { statement, cents } from '@/lib/ledger'
import { toISODate } from '@/lib/dates'
import { formatCurrency as money } from '@/lib/money'
import { Notifications, Watchlists } from '@/components/ReviewTools'
const tabs = ['Statements', 'Watchlists', 'Accounts', 'Alerts'] as const
const name = (t: Transaction) => t.merchant_name || t.description || 'Transaction'
const toggle = (a: string[], v: string) => (a.includes(v) ? a.filter((x) => x !== v) : [...a, v])
function Statement({
  id,
  liability,
  currency,
}: {
  id: string
  liability: boolean
  currency: string
}) {
  const [prefs, save] = useReviewPrefs()
  const [history, showHistory] = useState(false)
  const [previous, selectPrevious] = useState<StatementCheck>()
  const [notice, setNotice] = useState('')
  const records = prefs.statements ?? []
  const checks = records.filter((c) => c.account === id).sort((a, b) => b.end.localeCompare(a.end))
  const format = (amount: number) => money(amount, currency)
  const now = new Date()
  const [start, setStart] = useState(toISODate(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [end, setEnd] = useState(toISODate(now))
  const [opening, setOpening] = useState('0'),
    [closing, setClosing] = useState('')
  const [omit, setOmit] = useState<string[]>([])
  const [view, setView] = useState('All')
  const [payee, setPayee] = useState('')
  const q = useTransactionsByAccount(id)
  const { items, balance } = statement(q.data || [], start, end, +opening, liability, omit)
  const delta = (cents(+closing) - cents(balance)) / 100
  const valid = !!(
    q.isSuccess &&
    start &&
    end &&
    start <= end &&
    opening &&
    closing &&
    [opening, closing].every((v) => /^-?\d+(?:\.\d{1,2})?$/.test(v))
  )
  const count = items.filter((i) => i.cleared).length
  const current = { account: id, start, end, opening, closing, omit, balance, count }
  const samePeriod = (c: StatementCheck) => c.account === id && c.start === start && c.end === end
  function store() {
    if (!valid) return
    if (records.some(samePeriod) && !window.confirm('Replace this period’s saved check?')) return
    save({ statements: [current, ...records.filter((c) => !samePeriod(c))] })
    selectPrevious(current)
    setNotice('Statement updated.')
  }
  function load(c: StatementCheck) {
    setStart(c.start)
    setEnd(c.end)
    setOpening(c.opening)
    setClosing(c.closing)
    setOmit(c.omit)
    selectPrevious(c)
    setPayee('')
    setView('All')
    showHistory(false)
    setNotice('')
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">Reconcile statement</h2>
        <Button disabled={!valid} onClick={store}>
          Save check
        </Button>
        <ReviewMenu label="Statement actions">
          <Action onSelect={() => showHistory(true)}>Statement history ({checks.length})</Action>
          <Action disabled={!items.length} onSelect={() => setOmit([])}>
            Check all posted entries
          </Action>
          <Action
            disabled={!items.length}
            onSelect={() => setOmit(items.filter((i) => !i.t.pending).map((i) => i.t.id))}
          >
            Uncheck all posted entries
          </Action>
          <Action
            onSelect={() => {
              setStart(toISODate(new Date(now.getFullYear(), now.getMonth(), 1)))
              setEnd(toISODate(now))
              setOpening('0')
              setClosing('')
              setPayee('')
              setOmit([])
              setView('All')
              selectPrevious(undefined)
              setNotice('')
            }}
          >
            Reset check
          </Action>
        </ReviewMenu>
      </div>
      <Dialog open={history} onOpenChange={showHistory}>
        <DialogContent className="max-h-[85svh] overflow-auto">
          <DialogTitle>Statement history</DialogTitle>
          <DialogDescription>
            Saved checks are private to your account. Reopening recalculates against
            your current ledger.
          </DialogDescription>
          {!checks.length && <p>No saved checks.</p>}
          {checks.map((c) => (
            <div key={c.start + c.end} className="flex flex-wrap items-center gap-2 border-t py-2">
              <div className="mr-auto">
                <b>
                  {c.start} – {c.end}
                </b>
                <p>
                  Closing {format(+c.closing)} · Difference{' '}
                  {format((cents(+c.closing) - cents(c.balance)) / 100)}
                </p>
              </div>
              <Button onClick={() => load(c)}>Reopen</Button>
              <Button
                variant="outline"
                onClick={() => {
                  if (window.confirm('Delete this saved check? Transactions will be preserved.'))
                    save({ statements: records.filter((item) => item !== c) })
                }}
              >
                Delete
              </Button>
            </div>
          ))}
        </DialogContent>
      </Dialog>
      {notice &&
        checks.some(
          (c) =>
            samePeriod(c) &&
            c.closing === closing &&
            c.opening === opening &&
            c.balance === balance &&
            c.count === count,
        ) && <p role="status">{notice}</p>}
      {previous &&
        samePeriod(previous) &&
        (previous.balance !== balance || previous.count !== count) &&
        q.isSuccess && (
          <p role="status">
            Current selection differs from the saved check of {format(previous.balance)} across{' '}
            {previous.count} entries.
          </p>
        )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label>
          Start date
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          End date
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label>
          Opening balance
          <input
            type="number"
            step=".01"
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
          />
        </label>
        <label>
          Statement closing balance
          <input
            type="number"
            step=".01"
            value={closing}
            onChange={(e) => setClosing(e.target.value)}
          />
        </label>
      </div>
      {q.isError ? (
        'Unable to load ledger.'
      ) : q.isLoading ? (
        'Loading ledger…'
      ) : !start || !end || start > end || !opening ? (
        'Check dates and opening balance.'
      ) : (
        <>
          <div className="my-4 rounded-xl bg-secondary-container p-4 text-on-secondary-container">
            <p>Cleared balance · {format(balance)}</p>
            <h3 className="text-xl font-semibold">
              {closing === ''
                ? 'Enter your closing balance'
                : !valid
                  ? 'Use amounts with up to two decimal places'
                  : delta === 0
                    ? 'Balanced · ' + format(0) + ' difference'
                    : 'Difference · ' + format(delta)}
            </h3>
          </div>
          <p>
            Posted dates · {items.filter((x) => x.t.pending).length} pending excluded. Uncheck
            entries missing from the statement. This check does not edit your ledger.
          </p>
          <div className="my-4 flex flex-wrap items-center gap-3">
            <h3 className="mr-auto text-lg font-semibold">Transactions</h3>
            <div>
              <input
                aria-label="Find payee"
                placeholder="Find payee"
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
              />
            </div>
            {['All', 'Pending', 'Unreviewed', 'Unchecked'].map((f) => (
              <button
                aria-pressed={view === f}
                className={
                  'rounded-lg border px-3 py-1 ' +
                  (view === f ? 'bg-violet-100 text-violet-800' : '')
                }
                key={f}
                onClick={() => setView(f)}
              >
                {f}
              </button>
            ))}
          </div>
          <div className="hidden grid-cols-[20px_100px_1fr_1fr_100px_120px] gap-2 bg-muted py-3 font-semibold xl:grid">
            <span />
            <span>Date</span>
            <span>Payee</span>
            <span>Category</span>
            <span className="text-right">Amount</span>
            <span className="text-right">Running balance</span>
          </div>
          {items
            .slice()
            .reverse()
            .filter(
              ({ t, cleared }) =>
                name(t).toLowerCase().includes(payee.toLowerCase()) &&
                (view === 'Pending'
                  ? t.pending
                  : view === 'Unreviewed'
                    ? !t.reviewed
                    : view === 'Unchecked'
                      ? !cleared && !t.pending
                      : true),
            )
            .map(({ t, cleared, running }) => (
              <label
                key={t.id}
                className="flex items-center gap-2 border-t py-3 xl:grid xl:grid-cols-[20px_100px_1fr_1fr_100px_120px]"
              >
                <input
                  type="checkbox"
                  checked={cleared}
                  disabled={t.pending}
                  onChange={() => setOmit(toggle(omit, t.id))}
                />
                <span className="hidden xl:block">{t.date}</span>
                <span className="min-w-0 flex-1 break-words">
                  {name(t)}
                  {t.pending && <small className="ml-1 text-amber-700">Pending</small>}
                  <small className="block xl:hidden">
                    {t.date} · {format(liability ? t.amount : -t.amount)}
                  </small>
                </span>
                <span className="hidden truncate xl:block">
                  {t.categories?.name || 'Uncategorized'}
                </span>
                <span className="hidden text-right xl:block">
                  {format(liability ? t.amount : -t.amount)}
                </span>
                <b className="text-right">{format(running)}</b>
              </label>
            ))}
        </>
      )}
    </>
  )
}
export default function ReviewPage({ section }: { section?: (typeof tabs)[number] }) {
  const [p, save] = useReviewPrefs()
  const [params] = useSearchParams()
  const tab = section || tabs.find((t) => t === params.get('tab')) || tabs[0]
  const accounts = useAccountsWithBalance(tab === 'Accounts')
  const list = tab === 'Accounts'
    ? (accounts.data || []).filter(a => a.is_active || (a.type === 'credit' && a.plaid_item_id))
    : accounts.data || []
  const [chosen, choose] = useState('')
  const account = list.find((a) => a.id === chosen) || list[0]
  const [search, find] = useState('')
  const now = new Date(),
    today = toISODate(now)
  const range = useTransactionsRange(
    toISODate(new Date(now.getFullYear(), now.getMonth() - 11, 1)),
    today,
    { enabled: tab === 'Watchlists' },
  )
  const rows = range.data || []
  const archived = list.filter((a) => p.closed.includes(a.id))
  const settings = tab === 'Alerts' || tab === 'Accounts'
  return (
    <div className="space-y-4 py-5 text-sm tabular-nums [&_input:not([type=checkbox])]:block [&_input:not([type=checkbox])]:w-full [&_select]:w-full [&_select]:block [&_select]:border [&_select]:bg-background [&_select]:p-2 [&_select]:rounded-lg [&_input:not([type=checkbox])]:rounded-lg [&_input:not([type=checkbox])]:border [&_input:not([type=checkbox])]:bg-background [&_input:not([type=checkbox])]:p-2">
      <h1 className="sr-only">{tab === 'Watchlists' ? 'Watchlist' : tab}</h1>
      <div className={settings ? 'grid gap-5 lg:grid-cols-[230px_minmax(0,1fr)]' : ''}>
        {settings && (
          <aside className="hidden space-y-1 lg:block">
            {[
              ['General', '/settings'],
              ['Accounts', '/settings?section=accounts'],
              ['Notifications', '/settings?section=notifications'],
            ].map(([label, path]) => (
              <Link
                key={path}
                className={
                  'block rounded-lg px-4 py-2.5 ' +
                  (path.endsWith(tab) ? 'bg-violet-100 text-violet-800' : 'hover:bg-muted')
                }
                to={path}
              >
                {label}
              </Link>
            ))}
          </aside>
        )}
        <div className="min-w-0">
          {settings && (
            <div className="mb-5 flex items-center justify-between gap-2">
              <h2 className="text-2xl font-semibold">
                {tab === 'Alerts' ? 'Notifications' : 'Accounts'}
              </h2>
            </div>
          )}
          {accounts.isError || (tab === 'Watchlists' && range.isError) ? (
            <p role="alert">Could not load account activity. Refresh to retry.</p>
          ) : accounts.isLoading || (tab === 'Watchlists' && range.isLoading) ? (
            'Loading…'
          ) : (
            <section
              className={
                tab === 'Watchlists' || tab === 'Statements'
                  ? 'space-y-4'
                  : 'card-surface space-y-4 p-4 md:p-6'
              }
            >
              {tab === 'Statements' &&
                (account ? (
                  <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
                    <aside className="card-surface hidden space-y-3 p-4 lg:block">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xl font-semibold">Accounts</h2>
                        <Link className="text-primary" to="/settings?section=accounts">
                          Manage
                        </Link>
                      </div>
                      {Array.from(new Set(list.map((a) => a.type))).map((type) => (
                        <details open key={type} className="border-t pt-3">
                          <summary className="mb-2 cursor-pointer font-semibold capitalize">
                            {type}
                          </summary>
                          {list
                            .filter((a) => a.type === type)
                            .map((a) => (
                              <button
                                onClick={() => choose(a.id)}
                                key={a.id}
                                title={a.name}
                                aria-pressed={a.id === account.id}
                                className={
                                  'flex w-full justify-between gap-2 rounded-md px-2 py-2 text-left ' +
                                  (a.id === account.id
                                    ? 'bg-violet-100 text-violet-900'
                                    : 'hover:bg-muted')
                                }
                              >
                                <span className="truncate">{a.name}</span>
                                <span>
                                  {a.currentBalance == null
                                    ? '—'
                                    : money(a.currentBalance, a.currency)}
                                </span>
                              </button>
                            ))}
                        </details>
                      ))}
                    </aside>
                    <div className="min-w-0 space-y-4">
                      <label className="block lg:hidden">
                        Account
                        <select value={account.id} onChange={(e) => choose(e.target.value)}>
                          {list.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} · {a.mask}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="card-surface flex flex-wrap justify-between gap-3 p-5">
                        <h2 className="text-xl font-semibold">{account.name}</h2>
                        <span>
                          Current balance{' '}
                          <b className="text-lg">
                            {account.currentBalance == null
                              ? '—'
                              : money(account.currentBalance, account.currency)}
                          </b>
                        </span>
                      </div>
                      <div className="card-surface space-y-3 p-5">
                        <Statement
                          key={account.id}
                          id={account.id}
                          liability={isLiabilityType(account.type)}
                          currency={account.currency}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  'Add an account first.'
                ))}
              {tab === 'Watchlists' && <Watchlists rows={rows} today={today} />}
              {tab === 'Accounts' && (
                <>
                  <input
                    aria-label="Find account"
                    placeholder="Find active or archived accounts"
                    onChange={(e) => find(e.target.value)}
                    value={search}
                  />
                  <p>
                    Closing a card moves it to Past Cards and pauses benefits and reminders.
                    Hiding it from totals keeps tracking active.
                    {subPreview && <b> Closure changes stay in this preview tab.</b>}
                  </p>
                  {[list.filter((a) => !p.closed.includes(a.id)), archived].map((group, i) => (
                    <div key={i}>
                      <h2 className="text-lg font-semibold">
                        {i ? 'Archived' : 'Open'} · {group.length}
                      </h2>
                      {group
                        .filter((a) => a.name.toLowerCase().includes(search.toLowerCase()))
                        .map((a) => (
                          <div className="flex flex-wrap gap-4 border-t py-3" key={a.id}>
                            <Link className="mr-auto text-primary" to={'/accounts/' + a.id}>
                              {a.name} · {a.mask}{!a.is_active && ' · Hidden from totals'}
                            </Link>
                            {(['closed', 'reports', 'plan'] as const).map((k, j) => (
                              <label key={k}>
                                <input
                                  type="checkbox"
                                  checked={p[k].includes(a.id)}
                                  onChange={() => save({ [k]: toggle(p[k], a.id) })}
                                />{' '}
                                {['Closed', 'Exclude reports', 'Exclude plan'][j]}
                              </label>
                            ))}
                          </div>
                        ))}
                    </div>
                  ))}
                </>
              )}
              {tab === 'Alerts' && <Notifications />}
            </section>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            {tab === 'Accounts' && subPreview
              ? 'Report and plan exclusions still save to your account.'
              : 'Preferences and tracking records are saved in your account.'}
          </p>
        </div>
      </div>
    </div>
  )
}
