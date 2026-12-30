import { useState, useContext, useMemo } from 'react'
import { DocumentContext } from '@/lib/documents'
import type { Ledger } from '@/lib/planLedger'
import { allFields, type Field } from './gridLayout'
import { blank, filterRows, type DateRange, type Filters, type FilterContext } from './registerFilterLogic'
import { RegisterFilterControls } from './RegisterFilterControls'

function linkedBills(raw: string | null) {
  const ids = new Set<string>()
  if (!raw) return ids
  try {
    const plan: Ledger = JSON.parse(raw)
    const bills = new Set(
      plan.series.filter((s) => s.kind === 'Bill' || s.kind === 'Subscription').map((s) => s.id),
    )
    for (const [key, event] of Object.entries(plan.exceptions)) {
      if (!event.skip && event.link && bills.has(key.split('@')[0])) ids.add(event.link)
    }
  } catch {
    /* The rest of the register remains usable if the saved plan is unavailable. */
  }
  return ids
}

export function useRegisterFilters(
  context: FilterContext & { onDateRangeChange?: (range: DateRange | null) => void },
) {
  const [dateRange, setLocalRange] = useState<DateRange | null>(null)
  const [filters, setFilters] = useState<Filters>(blank)
  const [panel, show] = useState<'dates' | 'filters' | Field | null>(null)
  const plan = useContext(DocumentContext)?.getItem('plan') ?? null
  const linked = useMemo(() => linkedBills(plan), [plan])
  const {
    transactions,
    accountsById,
    categories,
    prefs,
    recurringKeys,
    attachmentCounts,
    billLinks = linked,
  } = context
  const rows = useMemo(
    () =>
      filterRows(
        { transactions, accountsById, categories, prefs, recurringKeys, attachmentCounts, billLinks },
        filters,
      ),
    [transactions, accountsById, categories, prefs, recurringKeys, attachmentCounts, billLinks, filters],
  )

  function setRange(value: DateRange | null) {
    setLocalRange(value)
    context.onDateRangeChange?.(value)
  }
  const controls = (
    <RegisterFilterControls
      context={context}
      panel={panel}
      show={show}
      dateRange={dateRange}
      setRange={setRange}
      filters={filters}
      setFilters={setFilters}
    />
  )
  return {
    rows,
    controls,
    openColumn: (key: string) => show(allFields.find((k) => k === key) ?? 'filters'),
    dateRange,
    clearDate: () => setRange(null),
  }
}
