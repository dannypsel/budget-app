import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import type { WatchRule } from '@/lib/reviewPrefs'
import type { Transaction } from '@/types/domain'
import { useCategories } from '@/data/hooks'

export function WatchEditor({
  initial,
  existing,
  rows,
  close,
  submit,
  editing,
}: {
  initial: WatchRule
  existing: string[]
  rows: Transaction[]
  close: () => void
  submit: (rule: WatchRule) => void
  editing: boolean
}) {
  const [name, setName] = useState(initial.name)
  const [by, setBy] = useState(initial.by)
  const [values, setValues] = useState(initial.values)
  const [search, setSearch] = useState('')
  const [range, setRange] = useState(!!(initial.start || initial.end))
  const [target, setTarget] = useState(!!initial.target)
  const { data: categories = [] } = useCategories()
  const options = new Map<string, string>()
  if (by === 'Category') {
    options.set('uncategorized', 'Uncategorized')
    for (const c of categories) options.set(c.id, c.name)
  }
  for (const t of rows) {
    if (by === 'Category' && t.categories)
      options.set(t.category_id ?? t.categories.id, t.categories.name)
    if (by === 'Tag')
      for (const x of t.transaction_tags ?? []) if (x.tags) options.set(x.tag_id, x.tags.name)
    const merchant = t.merchant_name || t.description
    if (by === 'Payee' && merchant) options.set(merchant, merchant)
  }
  if (by !== 'Keyword')
    for (const v of values)
      if (!options.has(v)) options.set(v, by === 'Payee' ? v : 'Unavailable ' + by.toLowerCase())
  const duplicate = existing.some((w) => w.toLowerCase() === name.trim().toLowerCase())
  const [error, setError] = useState('')
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogTitle>{editing ? 'Edit' : 'New'} Watchlist</DialogTitle>
        <DialogDescription>
          Track spending over the last 12 months. Credits reduce spending. Transfers and report
          exclusions are omitted.
        </DialogDescription>
        <form
          className="space-y-4 [&_select]:block [&_select]:w-full [&_select]:p-2 [&_select]:rounded-md [&_select]:bg-background [&_select]:border [&_input:not([type=checkbox])]:block [&_input:not([type=checkbox])]:p-2 [&_input:not([type=checkbox])]:rounded-md [&_input:not([type=checkbox])]:border [&_input:not([type=checkbox])]:bg-background [&_input:not([type=checkbox])]:w-full"
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const start = String(data.get('start') || '')
            const end = String(data.get('end') || '')
            if (range && ((!start && !end) || (end && start > end)))
              return setError('Enter a valid time range.')
            if (duplicate || !name.trim() || !values.length || !values[0].trim()) return
            submit({
              name: name.trim(),
              by,
              values,
              start,
              end,
              target: target ? Number(data.get('target')) : undefined,
              postedOnly: data.has('posted'),
            })
          }}
        >
          <label className="block">
            Watch by
            <select
              value={by}
              onChange={(e) => {
                setBy(e.target.value as WatchRule['by'])
                setSearch('')
                setValues([])
              }}
            >
              {(['Category', 'Payee', 'Tag', 'Keyword'] as const).map((kind) => (
                <option key={kind} value={kind}>
                  By {kind}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Name
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {duplicate && <p role="alert">Already tracked.</p>}
          {by === 'Keyword' ? (
            <label className="block">
              Watch term
              <input
                required
                value={values[0] ?? ''}
                onChange={(e) => setValues([e.target.value])}
              />
            </label>
          ) : (
            <fieldset>
              <legend>
                Select {by === 'Category' ? 'Categories' : by + 's'} · {values.length} selected
              </legend>
              <input
                aria-label="Search choices"
                placeholder="Search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="max-h-40 overflow-auto rounded border p-2">
                {!options.size && <p>No matching activity.</p>}
                {[...options]
                  .sort(
                    (a, b) =>
                      Number(values.includes(b[0])) - Number(values.includes(a[0])) ||
                      a[1].localeCompare(b[1]),
                  )
                  .filter(([, text]) => text.toLowerCase().includes(search.toLowerCase()))
                  .map(([id, text]) => (
                    <label key={id} className="flex gap-3 py-1">
                      <input
                        type="checkbox"
                        checked={values.includes(id)}
                        onChange={(e) => {
                          setValues(
                            e.target.checked ? [...values, id] : values.filter((v) => v !== id),
                          )
                          if (e.target.checked && !name.trim()) setName(text)
                        }}
                      />
                      {text}
                    </label>
                  ))}
              </div>
            </fieldset>
          )}
          <label className="block">
            <input type="checkbox" checked={range} onChange={(e) => setRange(e.target.checked)} />{' '}
            Set time range
          </label>
          {range && (
            <div className="grid grid-cols-2 gap-2">
              <label>
                Start date
                <input type="date" name="start" defaultValue={initial.start} />
              </label>
              <label>
                End date
                <input type="date" name="end" defaultValue={initial.end} />
              </label>
            </div>
          )}
          <label className="block">
            Target amount
            <select value={String(target)} onChange={(e) => setTarget(e.target.value === 'true')}>
              <option value="false">Don’t Set</option>
              <option value="true">Set</option>
            </select>
          </label>
          {target && (
            <label className="block">
              Monthly target
              <input
                required
                name="target"
                type="number"
                min="0.01"
                step="0.01"
                defaultValue={initial.target}
              />
            </label>
          )}
          <label className="block">
            <input type="checkbox" name="posted" defaultChecked={initial.postedOnly} /> Posted
            transactions only
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button disabled={duplicate || !name.trim() || !values[0]?.trim()}>
              {editing ? 'Save changes' : 'Add watchlist'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
