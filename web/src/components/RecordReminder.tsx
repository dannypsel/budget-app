import { useState } from 'react'
import { useCreateManualTransaction } from '@/data/hooks'
import type { Event } from '@/lib/planLedger'
import { formatCurrency } from '@/lib/money'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, DialogDescription, DialogContent } from '@/components/ui/dialog'

export function RecordReminder({
  entry,
  account,
  categoryId,
  close,
  link,
}: {
  entry: Event
  account: string
  categoryId?: string
  close: () => void
  link: (id: string) => void
}) {
  const create = useCreateManualTransaction()
  const [error, fail] = useState(false)
  const incoming = entry.kind === 'Payroll'
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !create.isPending) close()
      }}
    >
      <DialogContent>
        <DialogTitle>Record {incoming ? 'deposit' : 'payment'}</DialogTitle>
        <DialogDescription>
          This adds a manual transaction and links the reminder. No money moves. If your bank
          already shows this entry, cancel and link the existing transaction instead.
        </DialogDescription>
        <p>
          {entry.name} · {formatCurrency(entry.net / 100)} · {account} · {entry.date}
        </p>
        {error && (
          <p role="alert">
            Could not confirm this transaction. Check the register before trying again.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={close} disabled={create.isPending}>
            Cancel
          </Button>
          <Button
            disabled={create.isPending || error}
            onClick={async () => {
              try {
                const id = await create.mutateAsync({
                  merchant: entry.name,
                  date: entry.date,
                  amount: ((incoming ? -1 : 1) * entry.net) / 100,
                  accountId: entry.account,
                  categoryId: categoryId ?? null,
                  pending: false,
                })
                link(id)
              } catch {
                fail(true)
              }
            }}
          >
            Add to transactions
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
