import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAccountsWithBalance } from '@/data/hooks'
import { useReviewPrefs } from '@/lib/reviewPrefs'
import { formatCurrency } from '@/lib/money'
import { newBills, readBillCalendar, type DraftBill } from '@/lib/billFeed'

export default function BillFeed() {
  const [prefs, save] = useReviewPrefs()
  const { data: accounts = [] } = useAccountsWithBalance()
  const [account, setAccount] = useState('')
  const [drafts, setDrafts] = useState<DraftBill[]>([])
  const [message, setMessage] = useState('')
  const [omitted, setOmitted] = useState<string[]>([])
  const candidates = newBills(drafts, account, prefs.bills)
  const added = candidates.filter((b) => !omitted.includes(b.id))
  return (
    <details className="rounded-xl border p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Import a biller calendar</summary>
      <div className="mt-3 grid min-w-0 gap-3">
        <p className="text-muted-foreground">
          Choose a biller's .ics export with individual due dates and one USD amount per event, such
          as “Internet $60.00”. Recurring series are skipped. This local import does not subscribe
          to the provider or make payments.
        </p>
        <label>
          Payment account
          <select
            className="block w-full rounded-lg border bg-background p-2"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
          >
            <option value="">Choose an account</option>
            {accounts
              .filter((a) => !prefs.closed.includes(a.id))
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} {a.mask}
                </option>
              ))}
          </select>
        </label>
        <input
          className="w-full min-w-0"
          type="file"
          accept=".ics,text/calendar"
          aria-label="Biller calendar"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            setDrafts([])
            if (!file) return
            try {
              if (file.size > 512000) throw Error('Select a calendar smaller than 500 KB.')
              const { rows, skipped } = readBillCalendar(await file.text())
              setDrafts(rows)
              setOmitted([])
              setMessage(rows.length + ' recognized · ' + skipped + ' unsupported')
            } catch (err) {
              setMessage(err instanceof Error ? err.message : 'Could not read this file.')
            }
          }}
        />
        <span role="status">{message}</span>
        {drafts.length > 0 && account && (
          <>
            <p>
              Review amounts and dates. {drafts.length - candidates.length} duplicates skipped.
              Existing entries stay unchanged.
            </p>
            {candidates.map((b) => (
              <label key={b.id} className="flex flex-wrap gap-2">
                <input
                  type="checkbox"
                  checked={!omitted.includes(b.id)}
                  onChange={(e) =>
                    setOmitted(
                      e.target.checked ? omitted.filter((id) => id !== b.id) : [...omitted, b.id],
                    )
                  }
                />
                <span className="break-all">
                  {b.name} · {b.due} · {formatCurrency(b.amount, 'USD')}
                </span>
              </label>
            ))}
            <Button
              type="button"
              disabled={!added.length}
              onClick={() => {
                save({ bills: [...prefs.bills, ...added] })
                setMessage('Check the bill inbox for the imported reminders.')
                setDrafts([])
              }}
            >
              Import {added.length} bills
            </Button>
          </>
        )}
      </div>
    </details>
  )
}
