import { ReviewMenu, Action } from './ReviewMenu'
import { BellRing, CirclePlus, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { WatchEditor } from './WatchEditor'
import type { WatchRule } from '@/lib/reviewPrefs'
import { Switch } from '@/components/ui/switch'
import { useReviewPrefs } from '@/lib/reviewPrefs'
import { formatCurrency as money } from '@/lib/money'
import { expandSplits } from '@/lib/reports'
import { watch, suggestedWatches, cents } from '@/lib/ledger'
import type { Transaction } from '@/types/domain'

export function Notifications() {
  const [p, save] = useReviewPrefs()
  const muted = p.mutedRules ?? []
  const [notice, say] = useState('')
  const browser = p.browserRules ?? []
  async function changeChannel(key: string) {
    say('')
    if (browser.includes(key)) return save({ browserRules: browser.filter((k) => k !== key) })
    try {
      if (typeof Notification === 'undefined')
        return say('This browser does not support desktop notifications.')
      if (
        Notification.permission !== 'granted' &&
        (await Notification.requestPermission()) !== 'granted'
      )
        return say('Notifications blocked. Check browser permissions.')
      save({ browserRules: [...browser, key] })
    } catch {
      say('Could not enable browser notifications.')
    }
  }
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-4 rounded-xl bg-emerald-50 p-5 text-emerald-950">
        <BellRing size={32} className="text-emerald-600" />
        <span className="flex-1">
          <b className="block text-lg">Pause all notifications</b>Temporarily hide local alerts
          without losing your settings.
        </span>
        <Switch
          checked={!!p.alertsPaused}
          onCheckedChange={(alertsPaused) => save({ alertsPaused })}
        />
      </label>
      <h2 className="pt-2 text-lg font-semibold">Customize</h2>
      {(['low', 'high', 'due'] as const).map((key, i) => {
        const title = ['Low account balance', 'Monthly spending limit', 'Upcoming bills'][i]
        const enabled = !!p[key] && !muted.includes(key)
        return (
          <div
            className="flex flex-wrap items-center gap-4 rounded-xl border px-4 py-5 shadow-sm"
            key={key}
          >
            <label className="flex-1 basis-48">
              <b className="block text-base">{title}</b>
              {
                [
                  'Deposit account below',
                  'Monthly spending at or above',
                  'Scheduled bills due within days',
                ][i]
              }
            </label>
            <div className="flex w-36 items-center gap-1">
              {i < 2 && '$'}
              <input
                aria-label={title + ' threshold'}
                type="number"
                min="0"
                step={i === 2 ? 1 : 0.01}
                placeholder="Off"
                value={p[key]}
                onChange={(e) =>
                  save({
                    [key]: e.target.value
                      ? String(
                          i === 2
                            ? Math.min(365, Math.max(0, Math.trunc(+e.target.value)))
                            : Math.max(0, +e.target.value),
                        )
                      : '',
                    mutedRules: muted.filter((x) => x !== key),
                  })
                }
              />
              {i === 2 && 'days'}
            </div>
            <span className="rounded-md bg-violet-50 px-3 py-1 text-violet-900">
              In app{browser.includes(key) ? ' + browser' : ''}
            </span>
            <ReviewMenu label={title + ' options'}>
              <Action onSelect={() => void changeChannel(key)}>
                {browser.includes(key) ? 'Disable' : 'Enable'} browser notifications
              </Action>
              <Action
                onSelect={() => save({ [key]: '', browserRules: browser.filter((k) => k !== key) })}
              >
                Clear threshold
              </Action>
            </ReviewMenu>
            <Switch
              aria-label={title}
              checked={enabled}
              onCheckedChange={(on) =>
                save({
                  mutedRules: on ? muted.filter((x) => x !== key) : [...muted, key],
                  [key]: p[key] || ['100', '1000', '3'][i],
                })
              }
            />
          </div>
        )
      })}
      {notice && <p role="status">{notice}</p>}
      <label className="flex items-center gap-3 rounded-xl border p-4">
        <EyeOff size={20} />
        <span className="flex-1">
          <b className="block text-base">Private alerts</b>Hide personal details in dashboard and
          bell alerts.
        </span>
        <Switch
          checked={!!p.discreetAlerts}
          onCheckedChange={(discreetAlerts) => save({ discreetAlerts })}
        />
      </label>
      <p className="text-muted-foreground">
        Threshold alerts appear in the bell when you refresh. Browser notifications require
        permission and PocketLens open in a supported desktop browser. No account details appear in
        them. Card reminders and their email digest are managed separately.
      </p>
    </div>
  )
}

export function Watchlists({ rows, today }: { rows: Transaction[]; today: string }) {
  const [p, save] = useReviewPrefs()
  const [draft, setDraft] = useState<{ initial: WatchRule; original?: string }>()
  const create = () => setDraft({ initial: { name: '', by: 'Category', values: [] } })
  const sort = p.watchSort ?? 'Alphabetical'
  const [period, setPeriod] = useState<Record<string, string>>({})
  const data = expandSplits(rows.filter((t) => !p.reports.includes(t.account_id) && !p.transactionReports?.includes(t.id)))
  const rules = p.watchRules ?? []
  // Rank the original pair before filtering so tracking one never introduces a third.
  // Keep untracked rules stable across changes to the transaction history.
  const key = (name: string) => name.trim().toLowerCase()
  const seen = new Set(p.watches.map(key))
  const suggestions = (p.watchSuggestions ?? suggestedWatches(data, []).map(suggest)).filter((r) => {
    if (seen.has(key(r.name))) return false
    seen.add(key(r.name))
    return true
  })
  function suggest(name: string): WatchRule {
    const ids = new Set(
      data
        .filter((t) => t.categories?.name.trim() === name)
        .map((t) => t.category_id ?? t.categories?.id)
        .filter((v): v is string => !!v),
    )
    return ids.size
      ? { name, by: 'Category', values: [...ids] }
      : { name, by: 'Payee', values: [name] }
  }
  function config(name: string): WatchRule {
    return rules.find((r) => r.name === name) ?? { name, by: 'Keyword', values: [name] }
  }
  const cards = [...p.watches.map(config), ...suggestions]
    .map((rule) => ({ w: rule.name, r: watch(data, rule.name, today, rule), rule }))
    .sort((a, b) =>
      sort === 'Alphabetical'
        ? a.w.localeCompare(b.w)
        : sort === 'Date created'
          ? 0
          : sort === 'Most spent'
            ? b.r.current - a.r.current
            : sort === 'Yearly total (low to high)'
              ? a.r.ytd - b.r.ytd
              : b.r.ytd - a.r.ytd,
    )
  function submit(rule: WatchRule) {
    save({
      watches: draft?.original && p.watches.includes(draft.original)
        ? p.watches.map((w) => (w === draft.original ? rule.name : w))
        : [...p.watches, rule.name],
      watchSuggestions: suggestions.filter(
        (r) => r.name !== draft?.original && key(r.name) !== key(rule.name),
      ),
      watchRules: [...rules.filter((r) => r.name !== draft?.original), rule],
    })
    setDraft(undefined)
  }
  function remove(w: string) {
    if (
      window.confirm(
        'Delete “' + w + '” from your watchlists? Your transactions will be preserved.',
      )
    )
      save({
        watchSuggestions: suggestions,
        watches: p.watches.filter((v) => v !== w),
        watchRules: rules.filter((r) => r.name !== w),
      })
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-xl font-semibold">
          {p.watches.length ? 'Active Watchlists' : suggestions.length ? 'Suggested Watchlists' : 'Watchlists'}
        </h2>
        <div>
          <select
            aria-label="Sort watchlists"
            value={sort}
            onChange={(e) => save({ watchSort: e.target.value })}
          >
            <option>Alphabetical</option>
            <option>Date created</option>
            <option>Yearly total (low to high)</option>
            <option>Yearly total (high to low)</option>
            <option>Most spent</option>
          </select>
        </div>
        <Button onClick={create}>
          <CirclePlus size={18} /> Watchlist
        </Button>
      </div>
      {suggestions.length > 1 && (
        <button
          className="text-primary"
          onClick={() => save({
            watches: [...p.watches, ...suggestions.map((r) => r.name)],
            watchRules: [...rules, ...suggestions],
            watchSuggestions: [],
          })}
        >
          Track all suggestions
        </button>
      )}
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map(({ w, r, rule }) => {
          const prefix = period[w] ?? today.slice(0, 7)
          const matches = r.hits.filter((t) => t.effective_date.startsWith(prefix))
          return (
            <div className="card-surface min-w-0 space-y-4 p-4" key={w}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="truncate text-xl font-semibold" title={w}>
                  {w}
                </h3>
                {suggestions.includes(rule) && (
                  <button className="text-primary" onClick={() => submit(rule)}>
                    + Track
                  </button>
                )}
                <ReviewMenu label={w + ' options'}>
                  <Action
                    onSelect={() =>
                      setDraft({ initial: rule, original: w })
                    }
                  >
                    Edit
                  </Action>
                  {p.watches.includes(w) ? (
                    <Action className="text-destructive" onSelect={() => remove(w)}>
                      Delete
                    </Action>
                  ) : (
                    <>
                      <Action onSelect={() => submit(rule)}>Track watchlist</Action>
                      <Action onSelect={() => save({ watchSuggestions: suggestions.filter((r) => r !== rule) })}>
                        Dismiss suggestion
                      </Action>
                    </>
                  )}
                </ReviewMenu>
              </div>
              <div className="grid grid-cols-2 gap-2 px-2 pt-2">
                <div>
                  Prior 11 months<b className="block text-lg">{money(r.avg)}</b>
                  <small>Monthly average</small>
                </div>
                <div>
                  Year to date<b className="block text-lg">{money(r.ytd)}</b>
                  <small>{today.slice(0, 4)} total</small>
                </div>
              </div>
              <div className="rounded-xl bg-sky-50 p-4 text-slate-900">
                This month
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <b className="block text-lg">{money(r.current)}</b>
                    <small>Spent so far</small>
                  </div>
                  <div>
                    <b className="block text-lg">{money(r.projection)}</b>
                    <small>Projected</small>
                  </div>
                </div>
              </div>
              {rule.target != null && (
                <div>
                  <p>Monthly target · {money(rule.target)}</p>
                  <progress
                    className="w-full"
                    aria-label={w + ' target'}
                    max={rule.target}
                    value={Math.max(0, r.current)}
                  />
                  <p>
                    {money(Math.abs(rule.target - r.current))}{' '}
                    {r.current > rule.target ? 'over target' : 'remaining'}
                  </p>
                </div>
              )}
              {(rule.start || rule.end) && (
                <p>
                  {rule.start || 'First available'} – {rule.end || 'Ongoing'}
                </p>
              )}
              <details>
                <summary className="cursor-pointer text-primary">
                  Purchases and credits · {matches.length} ·{' '}
                  {money(matches.reduce((sum, t) => sum + cents(t.amount), 0) / 100)}
                </summary>
                <div className="flex h-28 items-end gap-1">
                  {r.months.map((m, i) => (
                    <button
                      key={m}
                      className="min-w-0 flex-1 text-center text-xs"
                      title={m + ' ' + money(r.trend[i])}
                      onClick={() => setPeriod({ ...period, [w]: m })}
                    >
                      <span
                        className="mb-1 block rounded-t bg-primary"
                        style={{ height: Math.max(1, (80 * r.trend[i]) / Math.max(1, ...r.trend)) }}
                      />
                      {m.slice(5)}
                    </button>
                  ))}
                </div>
                <label className="my-3 block">
                  Drill down by period
                  <select
                    value={prefix}
                    onChange={(e) => setPeriod({ ...period, [w]: e.target.value })}
                  >
                    <option value="">All 12 months</option>
                    <option value={today.slice(0, 4)}>Year to date</option>
                    {[...r.months].reverse().map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
                {matches.map((t, i) => (
                  <div className="flex justify-between gap-2 border-t py-2" key={t.id + i}>
                    <span>
                      {t.effective_date} · {t.merchant_name || t.description}
                    </span>
                    <b>{money(t.amount)}</b>
                  </div>
                ))}
              </details>
            </div>
          )
        })}
        <button
          className="card-surface flex min-h-64 flex-col items-center justify-center gap-4 text-base font-semibold text-primary hover:border-primary"
          onClick={create}
        >
          <CirclePlus size={32} />
          New Watchlist
        </button>
      </div>
      {draft && (
        <WatchEditor
          initial={draft.initial}
          existing={p.watches.filter((w) => w !== draft.original)}
          editing={!!draft.original}
          rows={data}
          close={() => setDraft(undefined)}
          submit={submit}
        />
      )}
    </>
  )
}
