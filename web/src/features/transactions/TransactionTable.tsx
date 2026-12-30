import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, ChevronDown, ChevronRight, Circle, Flag, Paperclip } from 'lucide-react'
import { GridHeaders } from './GridHeaders'
import {
  gridLayout,
  registerCheck,
  registerSource,
  type Field,
  type RegisterColumns,
  type RegisterSort,
} from './gridLayout'
import { transferLabel, referenceFor, transferAccount } from '@/lib/transferRoute'
import { CategoryBadge } from '@/components/finance/CategoryBadge'
import { groupRegister, monthLabel, PENDING, rowDate } from './registerGroups'
import { cn } from '@/lib/utils'
import {
  excludedFromReports,
  displayName,
  hasSplits,
  isReimbursement,
  isTransfer,
  txnSplits,
  merchantKey,
  txnTags,
  USER_FLAG_COLORS,
  type Account,
  type Transaction,
  type UUID,
} from '@/types/domain'

export type { RegisterSort, RegisterColumns } from './gridLayout'

const amountFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function RegisterAmount({ amount, reimbursement }: { amount: number; reimbursement?: boolean }) {
  const income = amount < 0 && !reimbursement
  return (
    <span className={cn('tabular-nums', income ? 'font-medium text-money-income' : 'text-foreground')}>
      {amount < 0 ? '+' : ''}
      {amountFmt.format(Math.abs(amount))}
    </span>
  )
}

function CategoryCell({ t }: { t: Transaction }) {
  if (isReimbursement(t)) return <span>Reimbursement{t.categories?.name ? ` · ${t.categories.name}` : ''}</span>
  if (isTransfer(t))
    return (
      <span title={t.transfer_peer ? 'Linked transfer' : 'One-sided transfer'}>
        {transferLabel(t)}
        {!t.transfer_peer && referenceFor(t)?.account && (
          <span className="ml-1 text-xs text-muted-foreground">· Simplifi</span>
        )}
      </span>
    )
  if (hasSplits(t))
    return (
      <span className="flex flex-wrap items-center gap-1">
        <span className="text-muted-foreground">Split</span>
        {txnSplits(t).map((s) => (
          <CategoryBadge key={s.id} category={s.categories} />
        ))}
      </span>
    )
  return <span className={cn(!t.categories && 'text-muted-foreground')}>{t.categories?.name ?? 'Uncategorized'}</span>
}

function exclusionLabel(t: Transaction): string {
  if (isTransfer(t)) return 'Transfer'
  if (t.hidden) return 'Hidden'
  if (t.exclude_from_totals || excludedFromReports(t) || t.categories?.exclude_from_reports) return 'Excluded'
  return ''
}

export function TransactionTable({
  transactions,
  accountsById,
  onSelect,
  selectedIds,
  onToggleSelect,
  onSetSelection,
  onToggleReviewed,
  columns,
  onColumnsChange,
  sort = 'date-desc',
  onSortChange,
  renderTags,
  renderEditor,
  onColumnFilter,
  recurringKeys,
  renderActions,
  localExclusions,
  attachmentCounts,
  grouped = true,
}: {
  transactions: Transaction[]
  accountsById: Map<UUID, Account>
  onSelect?: (t: Transaction) => void
  selectedIds?: Set<UUID>
  onToggleSelect?: (t: Transaction) => void
  /** Header checkbox: select / clear every visible row. */
  onSetSelection?: (ids: Set<UUID>) => void
  onToggleReviewed?: (t: Transaction) => void
  columns: RegisterColumns
  onColumnsChange?: (c: RegisterColumns) => void
  sort?: RegisterSort
  onSortChange?: (s: RegisterSort) => void
  renderEditor?: (t: Transaction, field: Field, display: ReactNode) => ReactNode
  onColumnFilter?: (key: Field) => void
  recurringKeys?: Set<string>
  renderTags?: (t: Transaction) => ReactNode
  renderActions?: (t: Transaction) => ReactNode
  localExclusions?: (t: Transaction) => string
  attachmentCounts?: Map<UUID, number>
  /** Pending + month headers (date sorts only). */
  grouped?: boolean
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const groups = useMemo(
    () => (grouped ? groupRegister(transactions) : [['__all__', transactions] as [string, Transaction[]]]),
    [transactions, grouped],
  )
  const selectable = !!(selectedIds && onToggleSelect)
  const wrapper = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  useLayoutEffect(() => {
    const node = wrapper.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const { density = 'MD' } = columns
  const padding = { SM: 'py-1', MD: 'py-3', LG: 'py-5' }[density]
  const layout = gridLayout(columns, available, selectable)
  const { visible, offsets, widths } = layout
  const colCount = visible.length + (selectable ? 2 : 1)
  const ordered = useMemo(() => groups.flatMap(([key, rows]) => (collapsed.has(key) ? [] : rows)), [groups, collapsed])
  const allSelected = selectable && ordered.length > 0 && ordered.every((t) => selectedIds!.has(t.id))
  const partial = !allSelected && ordered.some((t) => selectedIds?.has(t.id))
  const anchor = useRef<UUID | null>(null)
  useLayoutEffect(() => {
    if (!selectedIds?.size) anchor.current = null
  }, [selectedIds])

  function toggle(t: Transaction, shift: boolean, checked: boolean) {
    const from = ordered.findIndex((row) => row.id === anchor.current)
    if (shift && onSetSelection && from >= 0) {
      const to = ordered.indexOf(t)
      const next = new Set(selectedIds)
      for (const row of ordered.slice(Math.min(from, to), Math.max(from, to) + 1)) {
        if (checked) next.add(row.id)
        else next.delete(row.id)
      }
      onSetSelection(next)
    } else {
      anchor.current = t.id
      onToggleSelect?.(t)
    }
  }

  function renderField(k: Field, t: Transaction) {
    const edit = (display: ReactNode) => (renderEditor ? renderEditor(t, k, display) : display)
    const flag = t.user_flag && (
      <Flag
        className="size-3.5 shrink-0"
        style={{ color: USER_FLAG_COLORS[t.user_flag], fill: USER_FLAG_COLORS[t.user_flag] }}
        aria-label={t.user_flag.toLowerCase() + ' flag'}
      />
    )
    const count = attachmentCounts?.get(t.id)
    switch (k) {
      case 'date':
        return edit(rowDate(t.effective_date))
      case 'account': {
        const account = accountsById.get(t.account_id)
        const label = account ? transferAccount(account) : ''
        return <span title={label}>{label}</span>
      }
      case 'check':
        return registerCheck(t)
      case 'flag':
        return edit(flag)
      case 'reviewed':
        return (
          <button
            type="button"
            disabled={!onToggleReviewed}
            onClick={() => onToggleReviewed?.(t)}
            aria-label={`Mark ${displayName(t)} as ${t.reviewed ? 'unreviewed' : 'reviewed'}`}
            aria-pressed={!!t.reviewed}
            className={cn(
              'flex items-center',
              t.reviewed ? 'text-secondary' : 'text-muted-foreground/50 hover:text-muted-foreground',
            )}
          >
            {t.reviewed ? <CheckCircle2 className="size-5" aria-hidden /> : <Circle className="size-5" aria-hidden />}
          </button>
        )
      case 'status':
        return t.pending ? 'Pending' : 'Cleared'
      case 'source':
        return registerSource(t)
      case 'statement': {
        const name = t.original_description || t.description || ''
        return <span title={name}>{name}</span>
      }
      case 'payee':
        return edit(
          <span className="flex items-center gap-1.5 text-foreground">
            {!columns.flag && flag}
            <span className="truncate" title={displayName(t)}>
              {displayName(t)}
            </span>
            {!columns.attachments && !!count && (
              <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has attachments" />
            )}
          </span>,
        )
      case 'category':
        return edit(
          <>
            <CategoryCell t={t} />
            {t.pending && !grouped && !columns.status && (
              <span className="ml-2 text-xs font-semibold text-warning">Pending</span>
            )}
          </>,
        )
      case 'split':
        return hasSplits(t) ? `Split · ${txnSplits(t).length}` : ''
      case 'customTags':
        return edit(
          txnTags(t)
            .map((tag) => tag.name)
            .join(', '),
        )
      case 'tags':
        return renderTags?.(t)
      case 'notes':
        return edit(<span title={t.notes ?? ''}>{t.notes}</span>)
      case 'attachments':
        return count ? (
          <span className="inline-flex items-center gap-1">
            <Paperclip className="size-4" />
            {count}
          </span>
        ) : (
          ''
        )
      case 'exclusion':
        return exclusionLabel(t) || localExclusions?.(t)
      case 'recurring':
        return recurringKeys?.has(merchantKey(t)) ? 'Recurring' : ''
      case 'amount':
        return <RegisterAmount amount={t.amount} reimbursement={isReimbursement(t)} />
    }
  }

  return (
    <div ref={wrapper} className="w-full min-w-0 overflow-x-auto">
      <table
        aria-label="Transactions"
        className="table-fixed border-separate border-spacing-0 text-sm"
        style={{ width: layout.total }}
      >
        <colgroup>
          {selectable && <col style={{ width: 40 }} />}
          {visible.map((k) => (
            <col key={k} style={{ width: widths.get(k) }} />
          ))}
          <col style={{ width: 40 }} />
        </colgroup>
        <thead>
          <tr className="text-left text-foreground">
            {selectable && (
              <th scope="col" className="border-b border-border py-3 pl-3">
                <input
                  type="checkbox"
                  aria-label="Select all transactions"
                  disabled={!ordered.length}
                  ref={(el) => {
                    if (el) el.indeterminate = partial
                  }}
                  checked={allSelected}
                  onChange={() => {
                    anchor.current = null
                    onSetSelection?.(allSelected ? new Set() : new Set(ordered.map((t) => t.id)))
                  }}
                  className="size-4 cursor-pointer accent-primary"
                />
              </th>
            )}
            <GridHeaders {...{ layout, columns, onColumnsChange, sort, onSortChange, onColumnFilter }} />
          </tr>
        </thead>
        {groups.map(([key, rows]) => {
          const isCollapsed = collapsed.has(key)
          return (
            <tbody key={key}>
              {grouped && (
                <tr className="bg-surface-container-low">
                  <td colSpan={colCount} className="py-0">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => {
                        // Do not leave invisible selections in a bulk edit or deletion.
                        if (!isCollapsed && selectedIds?.size && onSetSelection) {
                          const selection = new Set(selectedIds)
                          for (const t of rows) selection.delete(t.id)
                          if (selection.size !== selectedIds.size) onSetSelection(selection)
                        }
                        setCollapsed((prev) => {
                          const next = new Set(prev)
                          if (next.has(key)) next.delete(key)
                          else next.add(key)
                          return next
                        })
                      }}
                      className={cn(
                        'flex w-full items-center gap-3 px-3 text-left font-semibold text-foreground',
                        padding,
                      )}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="size-4" aria-hidden />
                      ) : (
                        <ChevronDown className="size-4" aria-hidden />
                      )}
                      <h2 className="text-sm">{key === PENDING ? 'Pending' : monthLabel(key)}</h2>
                    </button>
                  </td>
                </tr>
              )}
              {!isCollapsed &&
                rows.map((t) => (
                  <Fragment key={t.id}>
                    <tr
                      onClick={() => onSelect?.(t)}
                      className={cn(
                        'group/row cursor-pointer transition-colors hover:bg-accent',
                        selectedIds?.has(t.id) && 'bg-primary/5',
                      )}
                    >
                      {selectable && (
                        <td className="border-b border-border pl-3" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedIds!.has(t.id)}
                            onChange={(e) => toggle(t, (e.nativeEvent as MouseEvent).shiftKey, e.currentTarget.checked)}
                            aria-label={`Select ${displayName(t)}`}
                            className="size-4 cursor-pointer accent-primary"
                          />
                        </td>
                      )}
                      {visible.map((k) => {
                        const right = offsets.get(k)
                        return (
                          <td
                            key={k}
                            data-field={k}
                            className={cn(
                              'truncate border-b border-border px-2 text-foreground',
                              padding,
                              k === 'amount' && 'text-right tabular-nums',
                              right != null && 'sticky z-10 border-l bg-card group-hover/row:bg-accent',
                            )}
                            style={{ right }}
                            onClick={(e) => {
                              if (k === 'reviewed' || k === 'tags') e.stopPropagation()
                              // Clicking the padding around an inline editor should also start editing.
                              if (!renderEditor || e.target !== e.currentTarget) return
                              const host = e.currentTarget.querySelector('[data-register-cell]')
                              if (!host) return
                              e.stopPropagation()
                              host.querySelector('button')?.click()
                            }}
                          >
                            {renderField(k, t)}
                          </td>
                        )
                      })}
                      <td
                        className="sticky right-0 z-10 border-b border-border bg-card px-1 group-hover/row:bg-accent"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {renderActions?.(t)}
                      </td>
                    </tr>
                    {columns.details &&
                      txnSplits(t).map((split, i) => (
                        <tr key={split.id} className="bg-muted/40 text-xs text-muted-foreground">
                          <td colSpan={colCount} className="border-b border-border px-12 py-2">
                            <button
                              type="button"
                              className="flex w-full items-center gap-4 text-left hover:text-primary"
                              onClick={() => onSelect?.(t)}
                            >
                              <span>Split {i + 1}</span>
                              <span className="font-semibold">{split.categories?.name || 'Uncategorized'}</span>
                              {split.tag_names?.length ? (
                                <span className="truncate">{split.tag_names.join(', ')}</span>
                              ) : null}
                              {split.notes && (
                                <span className="truncate" title={split.notes}>
                                  {split.notes}
                                </span>
                              )}
                              {(split.exclude_from_totals || split.exclude_from_reports) && (
                                <span>
                                  Excluded from{' '}
                                  {[
                                    split.exclude_from_totals && 'Spending Plan',
                                    split.exclude_from_reports && 'Reports',
                                  ]
                                    .filter(Boolean)
                                    .join(' & ')}
                                </span>
                              )}
                              <span className="ml-auto">
                                <RegisterAmount amount={split.amount} />
                              </span>
                            </button>
                          </td>
                        </tr>
                      ))}
                  </Fragment>
                ))}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}
