import { useDocuments } from '@/lib/documents'
import { Holdings } from '@/components/Holdings'
import type { Snapshot } from '@/lib/holdings'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useReviewPrefs } from '@/lib/reviewPrefs'
import { useState } from 'react'
import { useAccountsWithBalance, useBalanceHistory, useSeparateAccounts } from '@/data/hooks'
import { useAuth } from '@/lib/auth'
import { formatCurrency } from '@/lib/money'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { gain, positions, subtotal, type Book, type Trade } from '@/lib/wealth'

const card = 'rounded-2xl bg-card border border-border p-5 space-y-4 min-w-0 shadow-card'
const grid = 'grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 items-end'
const field = 'w-full min-w-0 rounded-lg bg-background border p-2 h-11 text-sm'
const caption = 'text-xs text-muted-foreground'
const panel = 'cursor-pointer font-medium text-primary py-2'
const day = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const num = (d: FormData, k: string) => (d.get(k) ? Number(d.get(k)) : undefined)
const str = (d: FormData, k: string) => String(d.get(k) ?? '').trim()
const money = (n?: number | null, c?: string) => (n == null ? '—' : formatCurrency(n, c))
const pct = (n?: number) => (n == null ? '—' : n.toFixed(2) + '%')
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className={caption}>{label}</p>
      <p className="font-semibold text-base break-words">{value}</p>
    </div>
  )
}
function Amount({
  name,
  label,
  value,
  required = false,
  step = '0.01',
  min = 0,
}: {
  name: string
  label: string
  value?: number
  required?: boolean
  step?: string
  min?: number
}) {
  return (
    <label className={caption}>
      {label}
      <input
        className={field}
        type="number"
        name={name}
        required={required}
        min={min}
        step={step}
        defaultValue={value}
      />
    </label>
  )
}
function read(raw: string | null): Book | null {
  try {
    const book = JSON.parse(raw ?? '{"cards":{},"trades":{},"assets":[]}')
    return book?.cards && book.trades && Array.isArray(book.assets) ? book : null
  } catch {
    return null
  }
}
export default function WealthPage() {
  const { user } = useAuth()
  return user ? <Workspace key={user.id} storageKey={'pocketlens.wealth.v1.' + user.id} /> : null
}
function Workspace({ storageKey }: { storageKey: string }) {
  const docs = useDocuments()
  const [book, setBook] = useState(() => read(docs.getItem('wealth')))
  const [hidden, hide] = useState(false)
  const snapshots = useQuery({
    queryKey: ['sb', 'accounts', 'investment-holdings', storageKey],
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('investment_holdings_snapshots')
        .select('account_id,captured_at,status,positions,prior_positions')
      if (error) throw error
      return data as Snapshot[]
    },
  })
  const [kind, setKind] = useState<Trade['kind']>('Buy')
  const [selected, setSelected] = useState('')
  const [flow, setFlow] = useState('')
  const [prefs] = useReviewPrefs()
  const linked = useAccountsWithBalance()
  const manual = useSeparateAccounts()
  const [now] = useState(() => Date.now())
  const today = day(new Date(now))
  const history = useBalanceHistory(day(new Date(now - 365 * 86400000)), today)
  if (!book)
    return (
      <p role="alert">
        Unable to read your saved wealth records.
      </p>
    )
  if (linked.isLoading || manual.isLoading) return <p role="status">Loading account balances…</p>
  if (linked.isError || manual.isError)
    return <p role="alert">Accounts unavailable. Refresh to retry.</p>
  const accounts = [...(linked.data ?? []), ...(manual.data ?? [])]
    .filter((a) => a.is_active && !prefs.closed.includes(a.id))
    .map((a) => ({ ...a, name: a.name + ('mask' in a && a.mask ? ' ••' + a.mask : '') }))
  const investments = accounts.filter((a) => a.type === 'investment')
  const account = investments.find((a) => a.id === selected) ?? investments[0]
  const points = (history.data ?? []).filter(
    (p) => p.account_id === account?.id && p.current_balance != null,
  )
  const trades = book.trades[account?.id] ?? []
  const rows = positions(trades)
  const total = subtotal(rows.map((r) => r.value))
  function save(next: Book) {
    try {
      docs.setItem('wealth', JSON.stringify(next))
      setBook(next)
      toast.success('Portfolio updated')
      return true
    } catch {
      toast.error('Could not update your portfolio.')
      return false
    }
  }
  function saveTrades(next: Trade[]) {
    if (!book) return false
    try {
      positions(next)
    } catch (e) {
      toast.error(String(e))
      return false
    }
    return save({ ...book, trades: { ...book.trades, [account.id]: next } })
  }
  return (
    <main className="mx-auto max-w-screen-2xl p-4 space-y-5 text-sm tabular-nums">
      <header>
        <h1 className="text-2xl font-bold">Portfolio</h1>
        <p className="text-muted-foreground mt-1">
          Account balances follow your sync settings. Manual details are saved in your account
          and do not change your net worth.
        </p>
      </header>
      {!account ? (
        <p>Add an investment account to start tracking positions.</p>
      ) : (
        <>
          <section className={card}>
            <h2 className="font-semibold text-lg">Investments by account</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {investments.map((a) => (
                <button
                  key={a.id}
                  aria-pressed={a.id === selected}
                  onClick={() => {
                    setSelected(a.id)
                    setFlow('')
                  }}
                  className={
                    'rounded-xl border p-4 text-left ' +
                    (a.id === selected ? 'border-primary bg-secondary-container' : '')
                  }
                >
                  <div className="truncate">{a.name}</div>
                  <b className="block text-xl mt-2">
                    {hidden ? '••••' : money(a.currentBalance, a.currency)}
                  </b>
                  <span className={caption}>
                    {snapshots.data?.find((s) => s.account_id === a.id)?.positions?.length != null
                      ? 'Holdings received'
                      : 'No bank snapshot'}
                  </span>
                </button>
              ))}
            </div>
          </section>
          <Holdings
            accounts={investments}
            selected={selected}
            select={(v) => {
              setSelected(v)
              setFlow('')
            }}
            snapshots={snapshots.data ?? []}
            error={snapshots.isError}
            loading={snapshots.isLoading}
            edits={book.holdings ?? {}}
            save={(holdings) => save({ ...book, holdings })}
            day={today}
            hidden={hidden}
            hide={() => hide(!hidden)}
            retry={() => void snapshots.refetch()}
          />
          {!hidden && (
            <>
              <section className={card}>
                <h2 className="font-semibold text-lg">Account performance &amp; trade journal</h2>
                <label className={caption}>
                  Investment account
                  <select
                    className={field}
                    value={account.id}
                    onChange={(e) => {
                      setSelected(e.target.value)
                      setFlow('')
                    }}
                  >
                    {investments.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className={grid}>
                  <Stat
                    label={'Balance · ' + account.currency}
                    value={money(account.currentBalance, account.currency)}
                  />
                  <Stat label="Manual trade positions" value={money(total, account.currency)} />
                  <Stat
                    label="Difference from manual trade positions"
                    value={money(
                      total != null && account.currentBalance != null
                        ? account.currentBalance - total
                        : null,
                      account.currency,
                    )}
                  />
                </div>
                {history.isError ? (
                  <p>Balance history unavailable.</p>
                ) : points.length < 2 ? (
                  <p>Two synced balances are needed to measure performance.</p>
                ) : (
                  <>
                    <h2 className="font-semibold">
                      Performance · {points[0].date} – {points.at(-1)!.date}
                    </h2>
                    <p>
                      Enter deposits less withdrawals since the first closing balance through the
                      last. Exclude dividends and trades.
                    </p>
                    <div className={grid}>
                      <label className={caption}>
                        Net deposits
                        <input
                          type="number"
                          step="0.01"
                          className={field}
                          value={flow}
                          onChange={(e) => setFlow(e.target.value)}
                        />
                      </label>
                      <Stat
                        label="Investment gain"
                        value={money(
                          flow
                            ? gain(
                                points[0].current_balance!,
                                points.at(-1)!.current_balance!,
                                Number(flow),
                              )
                            : undefined,
                          account.currency,
                        )}
                      />
                    </div>
                    <details>
                      <summary className={panel}>Balance history</summary>
                      {points.map((p) => (
                        <p key={p.date}>
                          {p.date} · {money(p.current_balance, account.currency)}
                        </p>
                      ))}
                    </details>
                  </>
                )}
              </section>
              <section className={card} key={account.id}>
                <h2 className="text-lg font-semibold">Manual trade history</h2>
                <p className={caption}>
                  Record opening shares as a buy. Each trade or quote sets a price. Changes compare
                  the last two entered prices. Dividends are cash amounts.
                </p>
                {rows.map((r) => (
                  <div key={r.ticker} className={grid}>
                    <Stat label={r.shares + ' shares'} value={r.ticker} />
                    <Stat label="Value" value={money(r.value, account.currency)} />
                    <Stat label="Price change" value={pct(r.move)} />
                    <Stat label="Dividends" value={money(r.dividends, account.currency)} />
                  </div>
                ))}
                {!rows.length && (
                  <p className="rounded-lg bg-muted p-4">
                    No trade records for this account. Your manual trades stay separate from the
                    holdings table.
                  </p>
                )}
                <details>
                  <summary className={panel}>＋ Add trade or quote</summary>
                  <form
                    className={grid}
                    onSubmit={(e) => {
                      e.preventDefault()
                      const data = new FormData(e.currentTarget)
                      const ticker = str(data, 'ticker').toUpperCase()
                      if (!ticker) return void toast.error('Ticker required')
                      if (
                        saveTrades([
                          ...trades,
                          {
                            id: crypto.randomUUID(),
                            date: str(data, 'date'),
                            ticker,
                            price: Number(data.get('price')),
                            quantity: num(data, 'quantity') ?? 0,
                            kind,
                          },
                        ])
                      )
                        e.currentTarget.reset()
                    }}
                  >
                    <label className={caption}>
                      Activity
                      <select
                        className={field}
                        value={kind}
                        onChange={(e) => setKind(e.target.value as Trade['kind'])}
                      >
                        {['Buy', 'Sell', 'Dividend', 'Quote'].map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                    <label className={caption}>
                      Symbol
                      <input className={field} name="ticker" maxLength={20} required />
                    </label>
                    <label className={caption}>
                      Date
                      <input
                        className={field}
                        type="date"
                        name="date"
                        max={today}
                        defaultValue={today}
                        required
                      />
                    </label>
                    {(kind === 'Buy' || kind === 'Sell') && (
                      <Amount label="Shares" name="quantity" required step="any" min={0.00000001} />
                    )}
                    <Amount
                      label={kind === 'Dividend' ? 'Total dividend' : 'Price per share'}
                      name="price"
                      step="any"
                      required
                    />
                    <Button>Record activity</Button>
                  </form>
                </details>
                {trades.length > 0 && (
                  <details>
                    <summary className={panel}>Activity history</summary>
                    {[...trades]
                      .sort((a, b) => b.date.localeCompare(a.date))
                      .map((t) => (
                        <div
                          className="flex justify-between items-center flex-wrap py-2 border-t"
                          key={t.id}
                        >
                          {t.date} · {t.kind} {t.quantity || ''} {t.ticker} ·{' '}
                          {money(t.price, account.currency)}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (window.confirm('Remove this record?'))
                                saveTrades(trades.filter((v) => v.id !== t.id))
                            }}
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                  </details>
                )}
              </section>
            </>
          )}
        </>
      )}
    </main>
  )
}
