import { useRef, useState, type CSSProperties } from 'react'
import { ArrowDown, ArrowUp, CheckCircle2, EllipsisVertical, Settings } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
  allFields,
  clamp,
  defaultColumns,
  fields,
  flexible,
  gridLayout,
  maxWidth,
  minWidth,
  reorder,
  sorts,
  type Density,
  type Field,
  type RegisterColumns,
  type RegisterSort,
} from './gridLayout'

interface Props {
  layout: ReturnType<typeof gridLayout>
  columns: RegisterColumns
  onColumnsChange?: (c: RegisterColumns) => void
  sort: RegisterSort
  onSortChange?: (s: RegisterSort) => void
  onColumnFilter?: (k: Field) => void
}

function WidthHandle({ field, width, change }: { field: Field; width: number; change: (w?: number) => void }) {
  const start = useRef<number | null>(null)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${fields[field][0]}`}
      tabIndex={0}
      aria-valuemin={minWidth(field)}
      aria-valuemax={Math.max(width, maxWidth)}
      aria-valuenow={width}
      className="absolute inset-y-0 -right-px z-10 w-2 touch-none cursor-col-resize border-r-2 border-transparent group-hover/head:border-border hover:!border-primary focus-visible:border-primary"
      onDoubleClick={() => change()}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          change(width + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 40 : 8))
        } else if (e.key === 'Home') change()
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        start.current = e.clientX
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (start.current == null) return
        const delta = clamp(field, width + e.clientX - start.current) - width
        e.currentTarget.style.transform = `translateX(${delta}px)`
        e.currentTarget.style.borderColor = 'currentColor'
      }}
      onPointerUp={(e) => {
        if (start.current != null && e.clientX !== start.current) change(width + e.clientX - start.current)
      }}
      onLostPointerCapture={(e) => {
        start.current = null
        e.currentTarget.style.transform = ''
        e.currentTarget.style.borderColor = ''
      }}
    />
  )
}

function fitColumn(header: HTMLTableCellElement) {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return header.clientWidth
  const style = getComputedStyle(header)
  ctx.font = style.fontSize + ' ' + style.fontFamily
  let width = ctx.measureText(header.innerText).width + 58
  const table = header.closest('table')
  if (table) {
    for (const row of table.rows) {
      const cell = row.cells[header.cellIndex]
      if (cell?.tagName === 'TD' && cell.colSpan === 1) {
        for (const line of cell.innerText.split('\n')) width = Math.max(width, ctx.measureText(line).width + 42)
      }
    }
  }
  return width
}

export function GridHeaders({ layout, columns, onColumnsChange, sort, onSortChange, onColumnFilter }: Props) {
  const { visible, order, offsets, widths, pinned } = layout
  const headers = useRef(new Map<Field, HTMLTableCellElement>())
  const dragging = useRef<Field | null>(null)
  const [target, setTarget] = useState<Field | null>(null)
  function move(from: Field, to: Field) {
    if (from === to) return
    const pins = pinned.filter((k) => k !== from)
    if (pinned.includes(to)) pins.push(from)
    onColumnsChange?.({ ...columns, order: reorder(order, from, to), pinned: pins })
  }
  return (
    <>
      {visible.map((k, i) => {
        const name = k === 'tags' ? 'Classifications' : fields[k][0]
        const options = sorts[k]
        const active = !!options?.includes(sort)
        const desc = sort.endsWith('-desc')
        const width = widths.get(k)!
        const right = offsets.get(k)
        const isPinned = pinned.includes(k)
        const style: CSSProperties = { right }
        const setWidth = (w?: number | 'flex') =>
          onColumnsChange?.({
            ...columns,
            widths: { ...columns.widths, [k]: typeof w === 'number' ? clamp(k, w) : w },
          })
        const title = k === 'reviewed' ? <CheckCircle2 className="size-4" aria-hidden /> : name
        const direction =
          active && (desc ? <ArrowDown className="size-3 shrink-0" /> : <ArrowUp className="size-3 shrink-0" />)
        return (
          <th
            key={k}
            ref={(el) => {
              if (el) headers.current.set(k, el)
              else headers.current.delete(k)
            }}
            scope="col"
            aria-label={name}
            aria-sort={active ? (desc ? 'descending' : 'ascending') : undefined}
            className={cn(
              'group/head select-none border-b border-border px-2 py-3 font-semibold',
              right != null ? 'sticky z-20 border-l bg-card' : 'relative',
              target === k && 'bg-accent ring-2 ring-inset ring-primary',
            )}
            style={style}
            onDragOver={(e) => {
              if (dragging.current) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setTarget(k)
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (dragging.current) move(dragging.current, k)
              dragging.current = null
              setTarget(null)
            }}
          >
            <div
              className={cn('flex items-center', onColumnsChange && 'cursor-grab active:cursor-grabbing')}
              draggable={!!onColumnsChange}
              onDragStart={(e) => {
                dragging.current = k
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', name)
              }}
              onDragEnd={() => {
                dragging.current = null
                setTarget(null)
              }}
            >
              {options && onSortChange ? (
                <button
                  type="button"
                  aria-label={`Sort by ${name.toLowerCase()}`}
                  onClick={() => onSortChange(sort === options[0] ? options[1] : options[0])}
                  className={cn(
                    'flex min-w-0 flex-1 items-center gap-1 hover:text-primary cursor-pointer',
                    k === 'amount' && 'justify-end',
                  )}
                >
                  <span className="truncate">{title}</span>
                  {direction}
                </button>
              ) : (
                <span className={cn('flex-1 truncate', k === 'amount' && 'text-right')}>{title}</span>
              )}
              {onColumnsChange && (
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={name + ' column menu'}
                      className="shrink-0 cursor-pointer rounded px-0.5 py-1 opacity-0 hover:bg-accent focus:opacity-100 group-hover/head:opacity-100 data-[state=open]:opacity-100"
                    >
                      <EllipsisVertical className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        const th = headers.current.get(k)
                        if (th) setWidth(fitColumn(th))
                      }}
                    >
                      Fit to contents
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setWidth(flexible(columns, k) ? width : 'flex')}>
                      Switch to {flexible(columns, k) ? 'fixed' : 'flexible'} width
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setWidth()}>Reset width</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={i === 0} onSelect={() => move(k, visible[i - 1])}>
                      Move left
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={i === visible.length - 1} onSelect={() => move(k, visible[i + 1])}>
                      Move right
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        onColumnsChange({
                          ...columns,
                          pinned: isPinned ? pinned.filter((p) => p !== k) : [...pinned, k],
                        })
                      }
                    >
                      {isPinned ? 'Unpin from right' : 'Pin to right'}
                    </DropdownMenuItem>
                    {onColumnFilter && <DropdownMenuItem onSelect={() => onColumnFilter(k)}>Filter</DropdownMenuItem>}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            {onColumnsChange && <WidthHandle field={k} width={width} change={setWidth} />}
          </th>
        )
      })}
      <th scope="col" className="sticky right-0 z-20 border-b border-border bg-card text-center">
        {onColumnsChange && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Customize columns"
                className="rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <Settings className="size-4" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-64 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto"
            >
              <DropdownMenuLabel>Customize columns</DropdownMenuLabel>
              {allFields.map((k) => {
                const required = k === 'payee' || k === 'date' || k === 'amount'
                return (
                  <DropdownMenuCheckboxItem
                    key={k}
                    disabled={required}
                    className="py-1"
                    checked={required || !!columns[k]}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={(v) => onColumnsChange({ ...columns, [k]: v })}
                  >
                    {fields[k][0]}
                  </DropdownMenuCheckboxItem>
                )
              })}
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Row height</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                className="flex"
                value={columns.density ?? 'MD'}
                onValueChange={(v) => onColumnsChange({ ...columns, density: v as Density })}
              >
                {['SM', 'MD', 'LG'].map((d) => (
                  <DropdownMenuRadioItem key={d} value={d} onSelect={(e) => e.preventDefault()}>
                    {d}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuCheckboxItem
                checked={!!columns.details}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(details) => onColumnsChange({ ...columns, details })}
              >
                Show split details
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onColumnsChange(defaultColumns)}>
                Reset columns to defaults
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </th>
    </>
  )
}
