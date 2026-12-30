import { useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { MoreHorizontal, RefreshCw, RefreshCwOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { cents } from '@/lib/planLedger'
import type { TargetEdit, TargetRule } from '@/lib/expenseTargets'
import { formatCurrency } from '@/lib/money'

const titles = {
  month: "Edit this month's expense",
  series: 'Edit expense series',
  rollover: 'Change rollover amount',
  skip: "Delete this month's expense",
  end: 'Delete series',
}
type Mode = keyof typeof titles
type Props = {
  category: string
  amount: number
  rule?: TargetRule | null
  rollover?: number
  spent: number
  remaining: number
  autoReleased?: boolean
  released?: boolean
  summary?: string
  suggested?: boolean
  categories: string[]
  apply: (edit: TargetEdit) => boolean
}
const field = 'block w-full rounded-lg border bg-background p-2'
export function ExpenseMenu({
  category,
  amount,
  rule,
  rollover = 0,
  spent,
  remaining,
  autoReleased,
  released,
  summary,
  suggested,
  categories,
  apply,
}: Props) {
  const [mode, show] = useState<Mode | null>(null)
  const label = rule?.nickname || category
  const remove = mode === 'skip' || mode === 'end'
  function save(edit: TargetEdit) {
    if (apply(edit)) show(null)
  }
  return (
    <>
      {summary && (
        <>
          <div className="flex min-w-0 items-center gap-1">
            <strong className="[overflow-wrap:anywhere]">{label}</strong>
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`Rollover ${rule?.rollover ? 'on' : 'off'} for ${label}. Edit expense series`}
                  aria-haspopup="dialog"
                  className={`grid size-9 shrink-0 place-items-center rounded-full hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-primary ${rule?.rollover ? 'bg-primary/10 text-primary' : 'text-muted-foreground'}`}
                  onClick={() => show('series')}
                >
                  {rule?.rollover ? <RefreshCw size={16} aria-hidden /> : <RefreshCwOff size={16} aria-hidden />}
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-60" collisionPadding={10}>
                {rule?.rollover
                  ? 'Rollover on. Unspent funds and overspending carry into next month.'
                  : 'Rollover off. This month’s balance won’t carry into next month.'}
              </TooltipContent>
            </Tooltip>
          </div>
          <span className="text-right tabular-nums [@container(max-width:350px)]:col-span-full [@container(max-width:350px)]:row-start-2 [@container(max-width:350px)]:text-left">{summary}</span>
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" aria-label={'Expense options for ' + label}>
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {suggested ? (
            <DropdownMenuItem onSelect={() => save({ kind: 'month', amount })}>
              Use target
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={autoReleased || !!rule?.rollover || remaining <= 0}
              onSelect={() => save({ kind: released ? 'restore' : 'release' })}
            >
              {released ? 'Restore unspent funds' : 'Release unspent funds'}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => show('month')}>{titles.month}</DropdownMenuItem>
          {!suggested &&
            (rule?.rollover ? (
              <DropdownMenuItem onSelect={() => show('rollover')}>
                {titles.rollover}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => show('skip')}>{titles.skip}</DropdownMenuItem>
            ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => show('series')}>{titles.series}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={!!mode}
        onOpenChange={(open) => {
          if (!open) show(null)
        }}
      >
        {mode && (
          <DialogContent className="max-h-[90dvh] overflow-auto">
            <DialogTitle>{titles[mode]}</DialogTitle>
            <DialogDescription>
              {label} ·{' '}
              {mode === 'rollover'
                ? 'Override the calculated balance for this month. Enter 0 to reset it.'
                : mode === 'series' || mode === 'end'
                  ? 'Applies from this month forward. Previous months stay unchanged.'
                  : 'Applies to this month only.'}
            </DialogDescription>
            <form
              className="grid gap-4"
              key={mode}
              onSubmit={(event) => {
                event.preventDefault()
                const data = new FormData(event.currentTarget)
                const value = cents(Number(data.get('amount')))
                if (mode === 'series') {
                  save({
                    kind: mode,
                    category: String(data.get('category')),
                    rule: {
                      nickname: String(data.get('nickname')).trim(),
                      amount: value,
                      rollover: data.has('roll'),
                    },
                  })
                } else if (mode === 'end' || mode === 'skip') save({ kind: mode })
                else save({ kind: mode, amount: value })
              }}
            >
              {remove ? (
                <p>
                  Remove this planned expense? Your transactions and saved budgets will stay intact.
                </p>
              ) : (
                <>
                  {mode === 'series' && (
                    <>
                      <label>
                        Name (optional)
                        <input
                          className={field}
                          name="nickname"
                          defaultValue={rule?.nickname ?? ''}
                        />
                      </label>
                      <label>
                        Select category
                        <select className={field} name="category" defaultValue={category}>
                          {[...new Set([category, ...categories])].map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  {mode === 'month' && (
                    <p>
                      Category · {category} · {formatCurrency(spent / 100)} spent
                    </p>
                  )}
                  <label>
                    {mode === 'rollover'
                      ? 'Rollover amount'
                      : mode === 'month'
                        ? 'Target amount this month'
                        : 'Target amount'}
                    <input
                      name="amount"
                      className={field}
                      type="number"
                      required
                      min={mode === 'rollover' ? -1e9 : 0}
                      max={1e9}
                      step=".01"
                      defaultValue={(
                        (mode === 'rollover'
                          ? rollover
                          : mode === 'series'
                            ? (rule?.amount ?? amount)
                            : amount) / 100
                      ).toFixed(2)}
                    />
                  </label>
                  {mode === 'series' && (
                    <label>
                      <input name="roll" type="checkbox" defaultChecked={rule?.rollover} /> Roll
                      remaining balance over each month, including overspending
                    </label>
                  )}
                </>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {mode === 'month' && (
                  <Button type="button" variant="outline" onClick={() => show('series')}>
                    {titles.series}
                  </Button>
                )}
                {mode === 'series' && !suggested && (
                  <Button type="button" variant="outline" onClick={() => show('end')}>
                    {titles.end}
                  </Button>
                )}
                <Button type="button" variant="ghost" onClick={() => show(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant={remove ? 'destructive' : 'default'}>
                  {remove ? 'Delete' : 'Update'}
                </Button>
              </div>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}
