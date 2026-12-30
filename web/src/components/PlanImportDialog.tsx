import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/money'
import type { Ledger } from '@/lib/planLedger'
import { readPlan, importPlan, type PlanImport } from '@/lib/planImport'
export function PlanImportDialog({
  plan,
  accounts,
  save,
  close,
}: {
  plan: Ledger
  accounts: { id: string; name: string; mask: string | null }[]
  save: (plan: Ledger, month: string) => void
  close: () => void
}) {
  const [data, set] = useState<PlanImport>()
  const [error, fail] = useState('')
  const options = accounts.map((a) => (
    <option key={a.id} value={a.id}>
      {a.name} {a.mask}
    </option>
  ))
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-auto">
        <DialogTitle>Review plan import</DialogTitle>
        <DialogDescription>
          Use a PocketLens planning JSON file. Only checked entries are imported. No
          bank transactions are created. A recurring target replaces the series from the selected
          month forward. An opening rollover replaces that month’s starting balance.
        </DialogDescription>
        <input
          type="file"
          accept=".json"
          aria-label="Planning JSON"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            set(undefined)
            fail('')
            if (!file) return
            try {
              if (file.size > 1_000_000) throw Error('Use a file smaller than 1 MB.')
              set(readPlan(await file.text()))
            } catch (e) {
              fail(String(e))
            }
          }}
        />
        {data && (
          <form
            className="grid gap-2"
            onSubmit={(ev) => {
              ev.preventDefault()
              try {
                save(
                  importPlan(
                    plan,
                    data,
                    new FormData(ev.currentTarget),
                    accounts.map((a) => a.id),
                  ),
                  data.month,
                )
              } catch (e) {
                fail(String(e))
              }
            }}
          >
            <strong>
              {data.month} · {data.targets.length} targets · {data.reminders.length} reminders
            </strong>
            {data.targets.map((t, i) => (
              <label key={i} className="border-t py-2">
                <input type="checkbox" name={'target' + i} />{' '}
                {t.name && t.name !== t.category ? t.name + ' · ' : ''}
                {t.category} · {formatCurrency(t.amount)} ·{' '}
                {t.rollover == null
                  ? 'This month'
                  : t.rollover
                    ? 'Recurring with rollover'
                    : 'Recurring'}
                {t.openingRollover !== undefined && (
                  <span className="block text-sm">
                    Opening rollover {formatCurrency(t.openingRollover)} · Before spending{' '}
                    {formatCurrency(t.amount + t.openingRollover)}
                  </span>
                )}
              </label>
            ))}
            {data.reminders.map((r, i) => (
              <div key={i} className="grid gap-2 border-t py-2">
                <label>
                  <input type="checkbox" name={'reminder' + i} /> {r.name} · {r.date} ·{' '}
                  {formatCurrency(r.amount)} · {r.frequency ?? 'Once'} ·{' '}
                  {r.kind === 'Payroll' ? 'Income' : r.kind} {r.account}
                </label>
                <select
                  aria-label={'Account for ' + r.name}
                  name={'account' + i}
                  className="border rounded p-2 bg-card"
                >
                  <option value="">Select account</option>
                  {options}
                </select>
                {r.kind === 'Transfer' && (
                  <select
                    aria-label={'Destination for ' + r.name}
                    name={'destination' + i}
                    className="border rounded p-2 bg-card"
                  >
                    <option value="">Select destination</option>
                    {options}
                  </select>
                )}
              </div>
            ))}
            <Button>Import checked entries</Button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
      </DialogContent>
    </Dialog>
  )
}
