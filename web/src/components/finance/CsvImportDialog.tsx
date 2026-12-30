// Select a source and date window before choosing a destination. Never
// infer the card from a Simplifi nickname or a last-four match.
import { csvSources, guessColumn, parseAmountLoose, parseDateLoose } from '@/lib/csvImport'
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Upload } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { parseCsv, type ParsedCsv } from '@/lib/csv'
import { manualOverlaps, importTransactions, type ImportRow } from '@/data/transactions'
import { detectCreditsAfterImport } from '@/data/churning'
import { autoCategorize } from '@/data/aiCategorize'
import type { Account, UUID } from '@/types/domain'

export type CsvImportDialogProps = {
  open: boolean
  accounts: Account[]
  fixedAccountId?: string
  onOpenChange: (open: boolean) => void
}

export default function CsvImportDialog({ open, accounts, fixedAccountId, onOpenChange }: CsvImportDialogProps) {
  const qc = useQueryClient()
  const [accountId, setAccountId] = useState<string>(fixedAccountId || '')
  const [parsed, setParsed] = useState<ParsedCsv | null>(null)
  const [fileName, setFileName] = useState('')
  const [dateCol, setDateCol] = useState('')
  const [amountCol, setAmountCol] = useState('')
  const [merchantCol, setMerchantCol] = useState('')
  const [spendNegative, setSpendNegative] = useState(true)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [source, setSource] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const { index, labels } = useMemo(() => csvSources(parsed), [parsed])
  const activeAccounts = useMemo(() => accounts.filter((a) => a.is_active), [accounts])

  const debit = parsed?.headers.findIndex(h => /^debit$/i.test(h.trim())) ?? -1
  const credit = parsed?.headers.findIndex(h => /^credit$/i.test(h.trim())) ?? -1
  const paired = debit >= 0 && credit >= 0
  const mappedRows = useMemo<(ImportRow & { skipped: boolean })[]>(() => {
    if (!parsed || !dateCol || (!paired && !amountCol) || !merchantCol) return []
    const di = parsed.headers.indexOf(dateCol)
    const ai = parsed.headers.indexOf(amountCol)
    const mi = parsed.headers.indexOf(merchantCol)
    if (di < 0 || (!paired && ai < 0) || mi < 0) return []
    if (index >= 0 && !source) return []
    return parsed.rows.filter(r => index < 0 || r[index].trim() === source).map((r) => {
      const date = parseDateLoose(r[di] ?? '')
      let amount = parseAmountLoose(r[ai] ?? '')
      // DB convention: positive = spend. Bank exports usually show spending as
      // negative, so flip by default (matches our own CSV export format).
      if (paired) {
        const dr = r[debit]?.trim() || ''
        const cr = r[credit]?.trim() || ''
        const d = dr ? parseAmountLoose(dr) : 0
        const c = cr ? parseAmountLoose(cr) : 0
        amount = d == null || c == null || !!d === !!c ? null : Math.abs(d) - Math.abs(c)
      } else if (amount != null && spendNegative) amount = -amount
      const merchant = (r[mi] ?? '').trim()
      const skipped = date == null || amount == null || merchant === ''
      return { date: date ?? '', amount: amount ?? 0, merchant, skipped, sourceAccount: source || undefined }
    })
      .filter(r => !r.date || ((!fromDate || r.date >= fromDate) && (!toDate || r.date <= toDate)))
  }, [parsed, dateCol, amountCol, merchantCol, paired, debit, credit, spendNegative, index, source, fromDate, toDate])

  const validCount = mappedRows.filter((r) => !r.skipped).length
  const skippedCount = mappedRows.filter((r) => r.skipped).length

  function reset() {
    setAccountId(fixedAccountId || '')
    setSource('')
    setFromDate('')
    setToDate('')
    setParsed(null)
    setFileName('')
    setDateCol('')
    setAmountCol('')
    setMerchantCol('')
    setError(null)
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    reset()
    try {
      const text = await file.text()
      const p = parseCsv(text)
      if (p.headers.length === 0 || p.rows.length === 0) {
        setError('That file has no data rows.')
        return
      }
      const sources = csvSources(p)
      if (sources.index >= 0 && p.rows.some(r => !r[sources.index].trim())) {
        setError('Some rows have no source account. Fill those in before importing.')
        return
      }
      if (sources.labels.length === 1) setSource(sources.labels[0])
      setParsed(p)
      setFileName(file.name)
      setDateCol((v) => v || guessColumn(p.headers, ['date', 'posted', 'transaction date']))
      setAmountCol((v) => v || guessColumn(p.headers, ['amount']))
      setMerchantCol(
        (v) => v || guessColumn(p.headers, ['merchant', 'description', 'payee', 'memo', 'name']),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.')
    }
  }

  async function onImport() {
    if (index >= 0 && !source) {
      setError('Choose a source account first.')
      return
    }
    if (!activeAccounts.some(a => a.id === accountId)) {
      setError('Pick an account first.')
      return
    }
    const rows = mappedRows.filter((r) => !r.skipped)
    if (rows.length === 0) {
      setError('No valid rows to import — check the column mapping.')
      return
    }
    setImporting(true)
    setError(null)
    try {
      const account = activeAccounts.find(a => a.id === accountId)
      if (account?.plaid_account_id?.startsWith('manual:card:')) {
        const matches = await manualOverlaps(accountId, rows)
        if (matches.length && !window.confirm([
          'Possible duplicates in this account',
          ...matches.slice(0, 5),
          ...(matches.length > 5 ? [String(matches.length - 5) + ' more'] : []),
          'These manual entries match CSV dates and amounts. Importing both could double count spending. Cancel to review the file or choose OK to import anyway.',
        ].join('\n'))) return
      }
      const result = await importTransactions(accountId as UUID, rows)
      // Refresh every supabase-backed query (transactions lists, spending plan, …).
      await qc.invalidateQueries({ queryKey: ['sb'] })
      toast.success(
        `Imported ${result.inserted} transaction${result.inserted === 1 ? '' : 's'}` +
          (result.duplicates > 0 ? `, skipped ${result.duplicates} duplicate${result.duplicates === 1 ? '' : 's'}` : ''),
      )
      // Best-effort credit auto-detection against the freshly imported rows.
      // Never breaks the import flow: failures stay silent.
      try {
        const detected = await detectCreditsAfterImport()
        if (detected > 0) {
          toast.success(
            `${detected} credit${detected === 1 ? '' : 's'} auto-detected as used`,
          )
          await qc.invalidateQueries({ queryKey: ['sb', 'churning'] })
        }
      } catch {
        /* detection is optional — the import already succeeded */
      }
      // Best-effort AI categorization of the freshly imported rows (rules and
      // merchant memory apply first; the backend never raises). Silent unless
      // it actually categorized something.
      try {
        const stats = await autoCategorize()
        if (stats && (stats.rules_applied > 0 || stats.ai_applied > 0 || stats.from_cache > 0)) {
          const n = stats.rules_applied + stats.ai_applied + stats.from_cache
          toast.success(`Auto-categorized ${n} transaction${n === 1 ? '' : 's'}`)
          await qc.invalidateQueries({ queryKey: ['sb'] })
        }
      } catch {
        /* categorization is optional — the import already succeeded */
      }
      reset()
      onOpenChange(false)
    } catch (e) {
      setError((e as { message?: string }).message || 'Import failed.')
    } finally {
      setImporting(false)
    }
  }

  const headers = parsed?.headers ?? []

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset()
        onOpenChange(v)
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-xl">
        <DialogHeader>
          <DialogTitle>Import transactions from CSV</DialogTitle>
          <DialogDescription>
            For bank exports when Plaid sync isn't available. Parsed in your browser —
            nothing leaves this device except the rows saved to your database.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="csv-file">CSV file</Label>
            <Input
              id="csv-file"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            {fileName && (
              <p className="text-xs text-muted-foreground">
                {fileName} — {parsed?.rows.length ?? 0} rows
              </p>
            )}
          </div>

          {index >= 0 && (
            <div className="grid gap-2">
              <Label htmlFor="csv-source">Source account in file</Label>
              <select id="csv-source" className="h-10 rounded-md border bg-card px-2"
                value={source} onChange={e => {
                  setSource(e.target.value)
                  setAccountId(fixedAccountId || '')
                  setFromDate('')
                  setToDate('')
                  setError(null)
                }}>
                <option value="">Choose one source account</option>
                {labels.map(label => <option key={label} value={label}>{label}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">
                Import one account at a time. If the label spans multiple cards, select only the dates for this card.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label>From<input className="block w-full" type="date" value={fromDate}
                  onChange={e => setFromDate(e.target.value)} /></label>
                <label>Through<input className="block w-full" type="date" value={toDate}
                  onChange={e => setToDate(e.target.value)} /></label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="csv-account">Destination account</Label>
            <Select disabled={!!fixedAccountId} value={accountId} onValueChange={setAccountId}>
              <SelectTrigger id="csv-account">
                <SelectValue placeholder="Choose an account" />
              </SelectTrigger>
              <SelectContent>
                {activeAccounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                    {a.mask ? ` ••${a.mask}` : ''} · Ref {a.id.slice(0, 6)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {parsed && (
            <>
              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    ['Date', dateCol, setDateCol],
                    ['Amount', amountCol, setAmountCol],
                    ['Merchant / description', merchantCol, setMerchantCol],
                  ] as const
                ).filter(([label]) => !paired || label !== 'Amount').map(([label, value, setValue]) => (
                  <div key={label} className="flex flex-col gap-1.5">
                    <Label>{label}</Label>
                    <Select value={value} onValueChange={setValue}>
                      <SelectTrigger>
                        <SelectValue placeholder="Column…" />
                      </SelectTrigger>
                      <SelectContent>
                        {headers.map((h) => (
                          <SelectItem key={h} value={h}>
                            {h || '(blank header)'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>

              {paired ? <p className="text-sm">Debits count as spending. Credits reduce spending.</p> : <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={spendNegative}
                  onCheckedChange={(v) => setSpendNegative(v === true)}
                />
                Spending shown as negative in this file (typical bank export)
              </label>}

              {mappedRows.length > 0 && (
                <div className="rounded-md border border-border p-3 text-sm">
                  <p className="font-medium">
                    {validCount} row{validCount === 1 ? '' : 's'} ready
                    {skippedCount > 0 && (
                      <span className="text-muted-foreground">
                        {' '}
                        — {skippedCount} skipped (bad date/amount/merchant)
                      </span>
                    )}
                  </p>
                  <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {mappedRows
                      .filter((r) => !r.skipped)
                      .slice(0, 5)
                      .map((r, i) => (
                        <li key={i}>
                          {r.date} · {r.merchant} ·{' '}
                          {r.amount >= 0 ? '' : '−'}${Math.abs(r.amount).toFixed(2)}{' '}
                          {r.amount >= 0 ? 'spent' : 'credit'}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void onImport()} disabled={importing || !accountId || validCount === 0 || (index >= 0 && !source)}>
            <Upload aria-hidden="true" className="mr-2 h-4 w-4" />
            {importing ? 'Importing…' : `Import ${validCount} row${validCount === 1 ? '' : 's'}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
