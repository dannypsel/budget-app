import { useState, type ReactNode } from 'react'
import { formatDayHeader, formatMonthLabel, parseLocalDate, toISODate } from '@/lib/dates'
import type { Event } from '@/lib/planLedger'

const statuses = {
  Due: 'bg-primary',
  Matched: 'bg-emerald-600',
  Skipped: 'bg-muted-foreground',
}

function status(event: Event) {
  return event.skip ? 'Skipped' : event.link ? 'Matched' : 'Due'
}

interface Props {
  start: string
  today: string
  events: Event[]
  children: (event: Event) => ReactNode
}

export function PaymentCalendar({ start, today, events, children }: Props) {
  const [selected, setSelected] = useState('')
  const first = parseLocalDate(start)
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const entries = selected ? events.filter((e) => e.date === selected) : events
  return (
    <>
      <div className="mx-auto w-full max-w-xl space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{formatMonthLabel(first)}</h3>
          <button
            type="button"
            onClick={() => setSelected('')}
            aria-pressed={!selected}
            className="rounded-lg px-2 py-2 text-xs font-semibold text-primary hover:bg-accent aria-pressed:bg-accent"
          >
            Full month
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
          {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
            <span key={d} className="pb-1 text-muted-foreground">{d}</span>
          ))}
          {Array.from({ length: days }, (_, i) => {
            const date = toISODate(new Date(first.getFullYear(), first.getMonth(), i + 1))
            const items = events.filter((e) => e.date === date)
            const marks = Array.from(new Set(items.map(status)))
            const active = selected === date
            return (
              <button
                key={date}
                type="button"
                style={i === 0 ? { gridColumnStart: first.getDay() + 1 } : undefined}
                aria-label={formatDayHeader(date) + ', ' + items.length + (items.length === 1 ? ' entry' : ' entries') + (marks.length ? ', ' + marks.join(', ') : '')}
                aria-pressed={active}
                aria-current={date === today ? 'date' : undefined}
                onClick={() => setSelected(active ? '' : date)}
                className={`flex min-h-10 flex-col items-center justify-center gap-1 rounded-lg hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-accent ring-2 ring-primary' : ''} ${date === today ? 'font-bold underline underline-offset-2' : ''}`}
              >
                {i + 1}
                <span className="flex h-1.5 gap-0.5">
                  {marks.map((mark) => <span key={mark} className={`size-1.5 rounded-full ${statuses[mark]}`} />)}
                </span>
              </button>
            )
          })}
        </div>
        <div className="flex flex-wrap justify-center gap-4 text-xs text-muted-foreground">
          {Object.entries(statuses).map(([label, color]) => (
            <span key={label} className="flex items-center gap-1"><span className={`size-2 rounded-full ${color}`} />{label}</span>
          ))}
        </div>
      </div>
      <h3 aria-live="polite" className="font-medium">
        {selected ? formatDayHeader(selected) : 'Month agenda'} · {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
      </h3>
      {!entries.length && <p>No scheduled entries this {selected ? 'day' : 'month'}.</p>}
      {entries.map(children)}
    </>
  )
}
