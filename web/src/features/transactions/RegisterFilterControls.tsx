import { useMemo, useState } from 'react'
import { CalendarRange, ChevronLeft, ChevronRight, Plus, SlidersHorizontal, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ToolbarButton } from '@/components/simplifi/Toolbar'
import { USER_FLAGS, USER_FLAG_COLORS, displayName, isTransfer } from '@/types/domain'
import { parseLocalDate, toISODate, formatMonthLabel } from '@/lib/dates'
import { transferAccount, transferLabel } from '@/lib/transferRoute'
import { hierarchical } from '@/lib/categoryTree'
import { cn } from '@/lib/utils'
import { allFields, fields, type Field } from './gridLayout'
import {
  advanced,
  blank,
  datePresets,
  newCondition,
  registerTagNames,
  noValue,
  numeric,
  operators,
  tabs,
  validCondition,
  type Advanced,
  type DateRange,
  type FilterContext,
  type Filters,
  type Tab,
} from './registerFilterLogic'

const input = 'h-9 w-full min-w-0 rounded-md border border-border bg-card px-2 text-sm text-foreground'
const activeStyle = 'bg-primary/10 text-primary font-semibold'
const entry = 'rounded-md px-3 py-2 text-left text-sm hover:bg-accent'
type Section = Tab | 'Advanced' | 'Columns'
const sections: Section[] = [...tabs, 'Advanced', 'Columns']
const advancedKeys = Object.keys(advanced) as Advanced[]

function sectionCount(f: Filters, name: Section) {
  if (name === 'Columns') return f.conditions.length
  if (name === 'Advanced') return advancedKeys.filter((k) => f.advanced[k] !== undefined).length
  return f.selected[name]?.length || 0
}
const count = (f: Filters) => sections.reduce((n, section) => n + sectionCount(f, section), 0)

function Presets({
  current,
  apply,
  close,
}: {
  current: DateRange | null
  apply: (range: DateRange | null) => void
  close: () => void
}) {
  const today = new Date()
  const choices = datePresets(today)
  const [dates, setDates] = useState(current ?? choices['Month to date'])
  const [cursor, setCursor] = useState(parseLocalDate(dates.start))
  const [pickingEnd, setPickingEnd] = useState(false)
  const month = (by: number, day = 1) => new Date(cursor.getFullYear(), cursor.getMonth() + by, day)
  const valid = dates.start && dates.end && dates.start <= dates.end
  function pick(day: string) {
    if (!pickingEnd) setDates({ start: day, end: '' })
    else setDates(day < dates.start ? { start: day, end: dates.start } : { ...dates, end: day })
    setPickingEnd(!pickingEnd)
  }
  const isPreset = (p: DateRange) => p.start === dates.start && p.end === dates.end
  return (
    <>
      <div>
        <DialogTitle>Date range</DialogTitle>
        <DialogDescription>Choose a preset or select the first and last days to include.</DialogDescription>
      </div>
      <div className="grid min-h-0 gap-4 overflow-auto grid-cols-[minmax(0,1fr)] md:grid-cols-[150px_minmax(0,1fr)]">
        <div className="flex gap-1 overflow-auto md:flex-col">
          {Object.entries(choices).map(([label, value]) => (
            <button
              type="button"
              key={label}
              aria-pressed={isPreset(value)}
              className={cn(entry, 'shrink-0', isPreset(value) && activeStyle)}
              onClick={() => {
                setDates(value)
                setCursor(parseLocalDate(value.start))
                setPickingEnd(false)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="min-w-0">
          <div className="flex gap-2">
            {(['start', 'end'] as const).map((side) => (
              <label key={side} className="min-w-0 flex-1 text-sm">
                {side === 'start' ? 'Start date' : 'End date'}
                <input
                  type="date"
                  className={input}
                  value={dates[side]}
                  onChange={(e) => {
                    const iso = e.target.value
                    setDates({ ...dates, [side]: iso })
                    if (iso) setCursor(parseLocalDate(iso))
                    setPickingEnd(false)
                  }}
                />
              </label>
            ))}
          </div>
          <div className="relative mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[-1, 1].map((by) => (
              <button
                key={by}
                type="button"
                aria-label={by < 0 ? 'Previous month' : 'Next month'}
                className={cn(
                  'absolute top-0 rounded-md p-1.5 hover:bg-accent',
                  by < 0 ? 'left-0' : 'right-0',
                )}
                onClick={() => setCursor(month(by))}
              >
                {by < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
              </button>
            ))}
            {[0, 1].map((i) => (
              <div key={i} className={i ? 'hidden sm:block' : ''}>
                <h3 className="text-center text-sm font-semibold leading-7">{formatMonthLabel(month(i))}</h3>
                <div className="mt-3 grid grid-cols-7 gap-y-1 text-center text-xs">
                  {'SMTWTFS'.split('').map((day, k) => (
                    <span key={k} className="text-muted-foreground">
                      {day}
                    </span>
                  ))}
                  {Array.from({ length: month(i + 1, 0).getDate() }, (_, j) => {
                    const iso = toISODate(month(i, j + 1))
                    const endpoint = iso === dates.start || iso === dates.end
                    const inside = !!dates.start && dates.start <= iso && iso <= dates.end
                    return (
                      <button
                        type="button"
                        key={iso}
                        aria-label={iso}
                        aria-pressed={endpoint || inside}
                        className={cn(
                          'h-8 hover:ring-1 hover:ring-inset hover:ring-primary',
                          inside && 'bg-primary/10',
                          endpoint && 'rounded-full bg-primary font-semibold text-primary-foreground',
                          !endpoint && iso === toISODate(today) && 'font-bold underline underline-offset-4',
                        )}
                        style={j === 0 ? { gridColumnStart: month(i).getDay() + 1 } : undefined}
                        onClick={() => pick(iso)}
                      >
                        {j + 1}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          <p aria-live="polite" className="mt-3 text-sm text-muted-foreground">
            {pickingEnd
              ? 'Choose the end date, or click the same day again for one day.'
              : !valid
                ? 'Enter a start date on or before the end date.'
                : ''}
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t pt-3">
        {current && (
          <Button className="mr-auto" variant="ghost" onClick={() => apply(null)}>
            Clear dates
          </Button>
        )}
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button disabled={!valid} onClick={() => apply(dates)}>
          Apply Dates
        </Button>
      </div>
    </>
  )
}

function Builder({ draft, set }: { draft: Filters; set: (f: Filters) => void }) {
  const { conditions } = draft
  return (
    <div className="space-y-4 text-sm">
      {conditions.map((c, i) => {
        const multi = c.operator === 'is any of'
        return (
          <div key={i}>
            {i === 1 && (
              <select
                aria-label="Combine conditions"
                className={cn(input, 'mb-2 w-24')}
                value={draft.join}
                onChange={(e) => set({ ...draft, join: e.target.value as Filters['join'] })}
              >
                <option>And</option>
                <option>Or</option>
              </select>
            )}
            {i > 1 && <p className="mb-2 text-muted-foreground">{draft.join}</p>}
            <div className="grid grid-cols-[1fr_auto] items-end gap-2 sm:grid-cols-[1fr_1.1fr_1fr_auto]">
              <label className="min-w-0">
                Column
                <select
                  value={c.field}
                  className={input}
                  onChange={(e) =>
                    set({
                      ...draft,
                      conditions: conditions.map((r, j) =>
                        j === i ? newCondition(e.target.value as Field) : r,
                      ),
                    })
                  }
                >
                  {allFields.map((key) => (
                    <option key={key} value={key}>
                      {fields[key][0]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                Operator
                <select
                  value={c.operator}
                  className={input}
                  onChange={(e) =>
                    set({
                      ...draft,
                      conditions: conditions.map((r, j) =>
                        j === i ? { ...c, operator: e.target.value, value: '' } : r,
                      ),
                    })
                  }
                >
                  {operators(c.field).map((op) => (
                    <option key={op}>{op}</option>
                  ))}
                </select>
              </label>
              {noValue(c.operator) ? (
                <span />
              ) : (
                <label className="min-w-0">
                  Value
                  <input
                    className={input}
                    type={multi ? 'text' : numeric(c.field) ? 'number' : c.field === 'date' ? 'date' : 'text'}
                    step="any"
                    placeholder={multi ? 'Comma-separated' : 'Filter value'}
                    value={c.value}
                    onChange={(e) =>
                      set({
                        ...draft,
                        conditions: conditions.map((r, j) => (j === i ? { ...c, value: e.target.value } : r)),
                      })
                    }
                  />
                </label>
              )}
              <Button
                size="sm"
                aria-label={'Delete condition ' + (i + 1)}
                variant="ghost"
                onClick={() => set({ ...draft, conditions: conditions.filter((_, j) => i !== j) })}
              >
                <X />
              </Button>
            </div>
            {multi && (
              <p className="mt-1 text-xs text-muted-foreground">
                Separate values with commas.{c.field === 'date' && ' Use YYYY-MM-DD.'}
              </p>
            )}
          </div>
        )
      })}
      <div className="flex justify-between gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => set({ ...draft, conditions: [...conditions, newCondition('date')] })}
        >
          <Plus />
          Add filter
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!conditions.length}
          onClick={() => set({ ...draft, conditions: [] })}
        >
          Remove all
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Amount compares the size of a transaction, regardless of whether it is income or spending.
      </p>
    </div>
  )
}

function Picker({
  ctx,
  initial,
  applied,
  apply,
  close,
}: {
  ctx: FilterContext
  initial: Field | null
  applied: Filters
  apply: (f: Filters) => void
  close: () => void
}) {
  const [section, setSection] = useState<Section>(
    initial ? 'Columns' : (sections.find((section) => sectionCount(applied, section)) ?? 'Categories'),
  )
  const [draft, set] = useState<Filters>(() =>
    initial ? { ...applied, conditions: [...applied.conditions, newCondition(initial)] } : applied,
  )
  const [search, setSearch] = useState('')
  const { transactions, accountsById, categories } = ctx
  const choices = useMemo(() => {
    const sorted = (names: string[]) =>
      [...new Set(names)].sort((a, b) => a.localeCompare(b)).map((name) => ({ id: name, label: name }))
    const destinations = sorted(transactions.filter(isTransfer).map(transferLabel)).map(({ id, label }) => ({
      id: 'transfer:' + id,
      label: 'Transfer › ' + label,
    }))
    return {
      Categories: [
        { id: 'uncategorized', label: 'Uncategorized' },
        ...hierarchical(categories).flatMap(({ c, label }) =>
          c.name.toLowerCase() === 'transfer'
            ? [{ id: c.id, label }, ...destinations]
            : [{ id: c.id, label }],
        ),
        ...(!categories.some((c) => c.name.toLowerCase() === 'transfer') && destinations.length
          ? [{ id: 'transfers', label: 'Transfer' }, ...destinations]
          : []),
      ],
      Accounts: [...accountsById.values()]
        .map((a) => {
          const name = transferAccount(a)
          return { id: a.id, label: a.mask && !name.includes(a.mask) ? name + ' •' + a.mask : name }
        })
        .sort((a, b) => a.label.localeCompare(b.label)),
      Payees: sorted(transactions.map(displayName)),
      Tags: sorted(transactions.flatMap(registerTagNames)),
      Flags: [...USER_FLAGS, 'None'].map((id) => ({ id, label: id[0] + id.slice(1).toLowerCase() })),
    }
  }, [transactions, accountsById, categories])
  const tab = section === 'Columns' || section === 'Advanced' ? null : section
  const available = tab ? [...choices[tab]] : []
  if (tab)
    for (const id of draft.selected[tab] ?? []) {
      if (!available.some((x) => x.id === id)) available.push({ id, label: id })
    }
  const query = search.trim().toLowerCase()
  const visible = available.filter((x) => x.label.toLowerCase().includes(query))
  const [limit, setLimit] = useState(150)
  const valid = draft.conditions.every(validCondition)
  const total = count(draft)
  return (
    <>
      <div>
        <DialogTitle>Filters</DialogTitle>
        <DialogDescription>
          Combine selections across sections. Within each list, any selected value can match.
        </DialogDescription>
      </div>
      <div className="grid min-h-0 flex-1 gap-3 grid-cols-[minmax(0,1fr)] md:grid-cols-[145px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] max-md:grid-rows-[auto_minmax(0,1fr)]">
        <nav className="flex gap-1 overflow-auto md:flex-col" aria-label="Filter sections">
          {sections.map((name) => {
            const n = sectionCount(draft, name)
            return (
              <button
                key={name}
                type="button"
                aria-pressed={name === section}
                className={cn(entry, 'shrink-0', section === name && activeStyle)}
                onClick={() => {
                  setSection(name)
                  setSearch('')
                  setLimit(150)
                }}
              >
                {name}
                {n ? ' (' + n + ')' : ''}
              </button>
            )
          })}
        </nav>
        <section key={section} className="min-w-0 overflow-auto px-1">
          {tab ? (
            <>
              <div className="sticky top-0 z-10 bg-background pb-2">
                <input
                  type="search"
                  className={input}
                  aria-label={'Search ' + tab}
                  placeholder={'Search ' + tab.toLowerCase()}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setLimit(150)
                  }}
                />
                {tab === 'Categories' && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Parent categories include subcategories and matching split lines.
                  </p>
                )}
              </div>
              {visible.slice(0, limit).map(({ id, label }) => {
                const items = draft.selected[tab] ?? []
                return (
                  <label key={id} className={cn(entry, 'flex cursor-pointer items-center gap-3')}>
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={items.includes(id)}
                      onChange={(e) =>
                        set({
                          ...draft,
                          selected: {
                            ...draft.selected,
                            [tab]: e.target.checked ? [...items, id] : items.filter((k) => k !== id),
                          },
                        })
                      }
                    />
                    {tab === 'Flags' && id !== 'None' && (
                      <span
                        className="size-3 rounded-full"
                        style={{ backgroundColor: USER_FLAG_COLORS[id as keyof typeof USER_FLAG_COLORS] }}
                      />
                    )}
                    <span className="whitespace-pre-wrap break-words">{label}</span>
                  </label>
                )
              })}
              {!visible.length && (
                <p className="py-4 text-sm text-muted-foreground">No matches in this range.</p>
              )}
              {visible.length > limit && (
                <Button variant="ghost" onClick={() => setLimit(limit + 150)}>
                  Show more
                </Button>
              )}
            </>
          ) : section === 'Advanced' ? (
            advancedKeys.map((key) => (
              <div key={key} className="border-b py-2">
                {advanced[key].map((label, i) => (
                  <label key={label} className={cn(entry, 'flex cursor-pointer items-center gap-3')}>
                    <input
                      className="size-4 accent-primary"
                      type="checkbox"
                      checked={draft.advanced[key] === (i === 0)}
                      onChange={(e) =>
                        set({
                          ...draft,
                          advanced: { ...draft.advanced, [key]: e.target.checked ? i === 0 : undefined },
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            ))
          ) : (
            <Builder draft={draft} set={set} />
          )}
        </section>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
        <span className="mr-auto text-xs text-muted-foreground" aria-live="polite">
          {!valid
            ? 'Complete or remove empty column conditions.'
            : total
              ? total + ' selected'
              : 'No filters selected'}
        </span>
        {!!total && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              set(blank)
              setSearch('')
            }}
          >
            Clear all
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" disabled={!valid} onClick={() => apply(draft)}>
          Apply
        </Button>
      </div>
    </>
  )
}

export function RegisterFilterControls({
  context,
  panel,
  show,
  dateRange,
  setRange,
  filters,
  setFilters,
}: {
  context: FilterContext
  panel: 'dates' | 'filters' | Field | null
  show: (panel: 'dates' | 'filters' | Field | null) => void
  dateRange: DateRange | null
  setRange: (value: DateRange | null) => void
  filters: Filters
  setFilters: (value: Filters) => void
}) {
  const n = count(filters)
  const close = () => show(null)
  return (
    <>
      <ToolbarButton
        icon={CalendarRange}
        label="Custom dates"
        aria-pressed={!!dateRange}
        className={dateRange ? activeStyle : ''}
        onClick={() => show('dates')}
      />
      <ToolbarButton
        icon={SlidersHorizontal}
        label={n ? 'Advanced (' + n + ')' : 'Advanced'}
        aria-label="Advanced filters"
        aria-pressed={!!n}
        className={n ? activeStyle : ''}
        onClick={() => show('filters')}
      />
      {!!n && (
        <ToolbarButton icon={X} aria-label="Clear advanced filters" onClick={() => setFilters(blank)} />
      )}
      <Dialog
        open={!!panel}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        {panel && (
          <DialogContent
            className={cn('max-h-[92dvh] max-w-3xl p-4 sm:p-6', panel !== 'dates' && 'h-[min(570px,92dvh)]')}
          >
            {panel === 'dates' ? (
              <Presets
                current={dateRange}
                close={close}
                apply={(v) => {
                  setRange(v)
                  close()
                }}
              />
            ) : (
              <Picker
                ctx={context}
                initial={panel === 'filters' ? null : panel}
                applied={filters}
                close={close}
                apply={(f) => {
                  setFilters(f)
                  close()
                }}
              />
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}
