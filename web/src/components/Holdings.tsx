import { useState } from 'react'
import { EllipsisVertical, Eye, EyeOff } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatCurrency } from '@/lib/money'
import {
  groupPositions,
  latest,
  metric,
  readHoldings,
  type Snapshot,
  type Lot,
  type Entry,
  type Edits,
} from '@/lib/holdings'

type Account = { id: string; name: string; currency: string }
type Props = {
  accounts: Account[]
  selected: string
  select: (id: string) => void
  snapshots: Snapshot[]
  loading: boolean
  error: boolean
  edits: Edits
  save: (edits: Edits) => boolean
  day: string
  hidden: boolean
  hide: () => void
  retry: () => void
}
const field = 'min-w-0 rounded-lg border bg-background p-2 text-sm'
const columns = {
  ticker: 'Symbol',
  name: 'Name',
  quantity: 'Shares',
  price: 'Price',
  percent: 'Gain %',
  value: 'Value',
  basis: 'Total cost',
  dayPercent: 'Day %',
  gain: 'Gain $',
  dayValue: 'Day $',
}
type Column = keyof typeof columns
const statuses = {
  ok: 'Synced',
  unsupported: 'Holdings unsupported by this institution',
  permission: 'Check investment permissions with the institution',
  unavailable: 'Holdings update unavailable',
}
function Menu({ details, edit }: { details?: () => void; edit: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Holding actions" className="p-3">
        <EllipsisVertical size={18} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {details && <DropdownMenuItem onSelect={details}>View Details</DropdownMenuItem>}
        <DropdownMenuItem onSelect={edit}>Edit holding</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
export function Holdings({
  accounts,
  selected,
  select,
  snapshots,
  loading,
  error,
  edits,
  save,
  day,
  hidden,
  hide,
  retry,
}: Props) {
  const [search, setSearch] = useState(''),
    [sort, setSort] = useState<Column>('value'),
    [asc, setAsc] = useState(false)
  const [focus, setFocus] = useState<Entry>(),
    [editing, edit] = useState(false)
  const [upload, setUpload] = useState<{ account: string; lots: Lot[] }>()
  const account = accounts.find((a) => a.id === selected)
  const base = snapshots.filter((s) => accounts.some((a) => a.id === s.account_id)).flatMap(latest)
  const manual = accounts.flatMap((a) =>
    Object.entries(edits)
      .filter(
        ([key, lot]) =>
          key === JSON.stringify([a.id, lot.id, lot.currency]) && lot.id.startsWith('manual:'),
      )
      .map(([key, lot]) => ({ ...lot, key, account: a.id, local: true })),
  )
  const shadowed = manual.filter((m) =>
    base.some(
      (b) =>
        m.account === b.account &&
        m.currency === b.currency &&
        b.ticker &&
        b.ticker.toUpperCase() === m.ticker?.toUpperCase(),
    ),
  )
  const all = [
    ...base.map((e) =>
      edits[e.key] ? { ...e, ...edits[e.key], priorPrice: undefined, local: true } : e,
    ),
    ...manual.filter((m) => !shadowed.includes(m)),
  ]
  const data = all
    .filter(
      (e) =>
        (!account || e.account === account.id) &&
        [e.name, e.ticker].some((x) => x?.toLowerCase().includes(search.trim().toLowerCase())),
    )
    .sort((a, b) => {
      const x = metric(a)[sort],
        y = metric(b)[sort]
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
      return (asc ? 1 : -1) * (typeof x === 'number' ? x - Number(y) : x.localeCompare(String(y)))
    })
  const cell = (e: Entry, k: Column) => {
    const v = metric(e)[k]
    if (v == null) return '—'
    if (typeof v === 'string') return v
    if (hidden) return '••••'
    if (k === 'quantity') return v.toLocaleString(undefined, { maximumFractionDigits: 8 })
    if (k === 'percent' || k === 'dayPercent') return v.toFixed(2) + '%'
    return e.currency ? formatCurrency(v, e.currency) + ' ' + e.currency : v.toString()
  }
  const matching = (a: Entry, b: Entry) => a.id === b.id && a.currency === b.currency
  function start(e: Entry, form: boolean) {
    setFocus(e)
    edit(form)
  }
  function merge(id: string, lots: Lot[]) {
    const rows = groupPositions(id, lots)
    if (
      rows.some((r) =>
        all.some(
          (e) => e.account === id && (e.key === r.key || e.ticker?.toUpperCase() === r.ticker),
        ),
      )
    ) {
      toast.error('A symbol already exists in this account. Edit the existing holding instead.')
      return false
    }
    return save({ ...edits, ...Object.fromEntries(rows.map((r, i) => [r.key, lots[i]])) })
  }
  return (
    <section className="min-w-0 rounded-xl bg-card p-5 shadow-card space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <h2 className="font-semibold text-lg mr-auto">Holdings</h2>
        <select
          className={field}
          aria-label="Filter holdings by account"
          value={account?.id || ''}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <input
          className={field}
          aria-label="Search holdings"
          placeholder="Search holdings"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          className="p-2"
          aria-label={hidden ? 'Show portfolio values' : 'Hide portfolio values'}
          aria-pressed={hidden}
          onClick={hide}
        >
          {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
        <Button
          disabled={!account || hidden || loading}
          onClick={() =>
            account &&
            start(
              {
                key: '',
                account: account.id,
                id: '',
                ticker: '',
                name: '',
                currency: account.currency,
                quantity: null,
                price: null,
                value: null,
                basis: null,
                priced: day,
              },
              true,
            )
          }
        >
          + Add holding
        </Button>
      </div>
      {loading ? (
        <p>Loading holdings…</p>
      ) : error ? (
        <p role="status">
          Bank holdings unavailable. Balances and manual entries remain separate.{' '}
          <button className="text-primary" onClick={retry}>
            Retry
          </button>
        </p>
      ) : (
        accounts
          .filter((a) => !account || a === account)
          .map((a) => {
            const s = snapshots.find((r) => r.account_id === a.id)
            return (
              <p className="text-xs text-muted-foreground" key={a.id}>
                {a.name} · {s ? statuses[s.status] : 'No bank snapshot'}
                {s?.captured_at && ' · Last snapshot ' + new Date(s.captured_at).toLocaleString()}
              </p>
            )
          })
      )}
      <p className="text-xs text-muted-foreground">
        Day figures require prices for consecutive weekdays. Select an account to add or import
        holdings. Local edits override displayed positions until reset. They never change bank
        balances or trade history.
      </p>
      {shadowed
        .filter((m) => !account || m.account === account.id)
        .map((m) => (
          <p className="text-sm" key={m.key}>
            {accounts.find((a) => a.id === m.account)?.name} · {m.ticker} has a bank position. Its
            separate manual copy is hidden.{' '}
            <button
              className="text-primary"
              onClick={() => {
                if (window.confirm('Remove only this duplicate manual entry?')) {
                  const next = { ...edits }
                  delete next[m.key]
                  save(next)
                }
              }}
            >
              Remove manual copy
            </button>
          </p>
        ))}
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right text-sm">
          <thead>
            <tr>
              {(Object.keys(columns) as Column[]).map((k) => (
                <th
                  className="p-2 text-left"
                  key={k}
                  aria-sort={sort === k ? (asc ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    onClick={() => {
                      setAsc(k === sort ? !asc : k === 'name' || k === 'ticker')
                      setSort(k)
                    }}
                  >
                    {columns[k]}
                    {sort === k ? (asc ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
              <th>Account</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.map((e) => (
              <tr key={e.key} className="border-t text-left">
                {(Object.keys(columns) as Column[]).map((k) => (
                  <td className="p-2" key={k}>
                    {k === 'name' ? (
                      <button className="text-primary" onClick={() => start(e, false)}>
                        {cell(e, k)}
                      </button>
                    ) : (
                      cell(e, k)
                    )}
                  </td>
                ))}
                <td>
                  {accounts.find((a) => a.id === e.account)?.name}
                  {e.local ? ' · Manual' : ''}
                </td>
                <td className="sticky right-0 bg-card">
                  <Menu details={() => start(e, false)} edit={() => start(e, true)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data.length && !loading && (
        <p>{search ? 'No matching holdings.' : 'No positions to show for this selection.'}</p>
      )}
      {account && !hidden && !loading && (
        <details key={account.id}>
          <summary className="cursor-pointer text-primary">Import holdings CSV</summary>
          <p className="my-2">
            Use Symbol, Shares, Price and optional Total cost and Name in {account.currency}.
            Existing symbols are protected.
          </p>
          <input
            aria-label="Holdings CSV"
            type="file"
            accept=".csv"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              setUpload(undefined)
              if (!file) return
              try {
                if (file.size > 2000000) throw Error('File exceeds 2 MB')
                setUpload({
                  account: account.id,
                  lots: readHoldings(await file.text(), account.currency, day),
                })
              } catch (err) {
                toast.error(String(err))
              }
            }}
          />
          {upload && upload.account === account.id && (
            <>
              <p className="py-2">{upload.lots.map((l) => l.ticker).join(', ')}</p>
              <Button
                onClick={() => {
                  if (merge(account.id, upload.lots)) setUpload(undefined)
                }}
              >
                Import {upload.lots.length} holdings
              </Button>
            </>
          )}
        </details>
      )}
      <Dialog
        open={!!focus}
        onOpenChange={(v) => {
          if (!v) setFocus(undefined)
        }}
      >
        {focus && (
          <DialogContent className="max-w-2xl max-h-[90svh] overflow-auto">
            <DialogTitle>
              {editing ? (focus.key ? 'Edit holding' : 'Add holding') : focus.name}
            </DialogTitle>
            <DialogDescription>
              {accounts.find((a) => a.id === focus.account)?.name} ·{' '}
              {focus.currency || 'Unknown currency'} · {focus.priced || 'Price date unavailable'}
            </DialogDescription>
            {editing ? (
              hidden ? (
                <p>Show portfolio values before editing.</p>
              ) : (
                <form
                  className="grid gap-4"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const form = new FormData(e.currentTarget)
                    const ticker = String(form.get('ticker') || '')
                        .trim()
                        .toUpperCase(),
                      name = String(form.get('name') || '').trim()
                    const quantity = Number(form.get('quantity')),
                      price = Number(form.get('price'))
                    if ((!ticker && !focus.key) || !name || !Number.isFinite(quantity * price))
                      return toast.error('Check the name, ticker, shares and price.')
                    const lot: Lot = {
                      id: focus.id || 'manual:' + ticker,
                      name,
                      ticker: ticker || null,
                      currency: focus.currency,
                      quantity,
                      price,
                      value:
                        quantity === focus.quantity && price === focus.price
                          ? focus.value
                          : quantity * price,
                      basis: form.get('basis') ? Number(form.get('basis')) : null,
                      priced: price === focus.price ? focus.priced : day,
                    }
                    if (
                      focus.key ? save({ ...edits, [focus.key]: lot }) : merge(focus.account, [lot])
                    )
                      setFocus(undefined)
                  }}
                >
                  <p>
                    Saved in your account. Editing shares or price recalculates value as shares
                    × price.
                  </p>
                  {(['ticker', 'name', 'quantity', 'price', 'basis'] as const).map((k) => (
                    <label className="grid gap-1" key={k}>
                      {columns[k]}
                      <input
                        className={field}
                        name={k}
                        type={k === 'ticker' || k === 'name' ? 'text' : 'number'}
                        step="any"
                        min={k === 'price' ? 0 : undefined}
                        required={k !== 'basis' && !(k === 'ticker' && !!focus.key)}
                        readOnly={k === 'ticker' && !!focus.key}
                        defaultValue={focus[k] ?? ''}
                      />
                    </label>
                  ))}
                  <div className="flex gap-2">
                    <Button>Save holding</Button>
                    {focus.local && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          const next = { ...edits }
                          delete next[focus.key]
                          if (save(next)) setFocus(undefined)
                        }}
                      >
                        {focus.id.startsWith('manual:')
                          ? 'Remove manual holding'
                          : 'Restore bank values'}
                      </Button>
                    )}
                  </div>
                </form>
              )
            ) : (
              all
                .filter((e) => matching(focus, e))
                .map((e) => (
                  <div key={e.key} className="border-t py-3">
                    <div className="flex justify-between">
                      <b>{accounts.find((a) => a.id === e.account)?.name}</b>
                      <Menu edit={() => start(e, true)} />
                    </div>
                    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {(['quantity', 'price', 'value', 'basis', 'gain', 'percent'] as Column[]).map(
                        (k) => (
                          <div key={k}>
                            <dt>{columns[k]}</dt>
                            <dd>{cell(e, k)}</dd>
                          </div>
                        ),
                      )}
                    </dl>
                  </div>
                ))
            )}
          </DialogContent>
        )}
      </Dialog>
    </section>
  )
}
