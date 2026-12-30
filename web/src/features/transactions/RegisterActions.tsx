import { useState, type ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { hierarchical } from '@/lib/categoryTree'
import { formatCurrency } from '@/lib/money'
import { findTransferCandidates } from '@/data/transfers'
import { registerEdit, routeTransfer } from '@/data/register'
import {
  displayName,
  hasSplits,
  isTransfer,
  USER_FLAGS,
  type Account,
  type Transaction,
  type Category,
} from '@/types/domain'
import { transferAccount, transferLabel } from '@/lib/transferRoute'

const input = 'block w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm'
const labels = {
  reviewed: 'Reviewed',
  merchant_name: 'Payee name',
  category_id: 'Category',
  tags: 'Tags',
  notes: 'Note',
  user_flag: 'Follow-up flag',
  exclusions: 'Exclusion',
}
export type ActionField = keyof typeof labels | 'delete'
export function RegisterBatch({
  rows,
  initial,
  categories,
  close,
  done,
}: {
  rows: Transaction[]
  initial: ActionField
  categories: Category[]
  close: () => void
  done: (patch: Record<string, unknown>) => void
}) {
  const qc = useQueryClient()
  const [enabled, setEnabled] = useState(new Set<ActionField>([initial]))
  const [values, setValues] = useState<Record<string, string>>({
    reviewed: 'true',
    category_id: 'choose',
    user_flag: 'choose',
    exclude_from_reports: 'keep',
    exclude_from_totals: 'keep',
  })
  const [remove, setRemove] = useState(initial === 'delete')
  const [message, setMessage] = useState('')
  const field = (name: string) => ({
    'aria-label': (labels as Record<string, string>)[name],
    className: input,
    value: values[name] ?? '',
    onChange: (e: { target: { value: string } }) => setValues({ ...values, [name]: e.target.value }),
  })
  const mutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      registerEdit(
        rows.map((t) => t.id),
        patch,
      ),
    onSuccess: async (_, patch) => {
      await qc.invalidateQueries({ queryKey: ['sb'] })
      done(patch)
      toast.success(remove ? 'Deleted' : 'Changes saved')
    },
    onError: (e) => setMessage(e.message),
  })
  function submit() {
    if (mutation.isPending) return
    if (remove) return mutation.mutate({ delete: true })
    const patch: Record<string, unknown> = {}
    for (const key of enabled) {
      const value = values[key]?.trim() ?? ''
      if ((key === 'category_id' || key === 'user_flag') && value === 'choose')
        return setMessage('Choose a value for ' + labels[key] + '.')
      if (key === 'exclusions') {
        for (const name of ['exclude_from_totals', 'exclude_from_reports'])
          if (values[name] !== 'keep') patch[name] = values[name] === 'yes'
      } else if (key === 'tags') {
        const tags = value
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
        if (!tags.length) return setMessage('Enter at least one tag.')
        patch.tags = tags
      } else if (key === 'reviewed') patch.reviewed = value === 'true'
      else if (key === 'merchant_name' && !value) return setMessage('Enter a payee name.')
      else patch[key] = value || null
    }
    if (!Object.keys(patch).length) return setMessage('Select a change to apply.')
    mutation.mutate(patch)
  }
  const controls: Record<keyof typeof labels, ReactNode> = {
    reviewed: (
      <select {...field('reviewed')}>
        <option value="true">Reviewed</option>
        <option value="false">Not reviewed</option>
      </select>
    ),
    merchant_name: <input {...field('merchant_name')} placeholder="Enter a payee" />,
    category_id: (
      <select {...field('category_id')}>
        <option value="choose" disabled>
          Choose category…
        </option>
        <option value="">Uncategorized</option>
        {hierarchical(categories).map(({ c, label }) => (
          <option key={c.id} value={c.id}>
            {label}
          </option>
        ))}
      </select>
    ),
    tags: (
      <>
        <input {...field('tags')} placeholder="Vacation, Business" />
        <small>Existing tags will be kept.</small>
      </>
    ),
    notes: <textarea {...field('notes')} placeholder="Replaces notes. Leave blank to clear." />,
    user_flag: (
      <select {...field('user_flag')}>
        <option value="choose" disabled>
          Choose flag…
        </option>
        <option value="">None</option>
        {USER_FLAGS.map((f) => (
          <option key={f}>{f}</option>
        ))}
      </select>
    ),
    exclusions: (
      <div className="space-y-3">
        {['exclude_from_totals', 'exclude_from_reports'].map((name, i) => (
          <label key={name} className="block">
            {i ? 'Reports' : 'Spending Plan'}
            <select {...field(name)}>
              <option value="keep">Leave unchanged</option>
              <option value="yes">Exclude</option>
              <option value="no">Include</option>
            </select>
          </label>
        ))}
      </div>
    ),
  }
  const linked = rows.some(isTransfer)
  const invalid = remove
    ? linked
    : (enabled.has('category_id') && rows.some(hasSplits)) ||
      (linked && (enabled.has('category_id') || enabled.has('exclusions')))
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !mutation.isPending) close()
      }}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogTitle>
          {remove
            ? 'Delete ' + rows.length + ' transaction' + (rows.length === 1 ? '' : 's') + '?'
            : 'Edit multiple transactions'}
        </DialogTitle>
        <DialogDescription>
          {rows.length} selected · {formatCurrency(rows.reduce((n, t) => n - t.amount, 0))}
        </DialogDescription>
        {remove ? (
          <>
            <ul className="max-h-44 overflow-auto text-sm">
              {rows.map((t) => (
                <li className="flex justify-between gap-3 py-1" key={t.id}>
                  <span>
                    {t.effective_date} · {displayName(t)}
                  </span>
                  <span>{formatCurrency(-t.amount)}</span>
                </li>
              ))}
            </ul>
            <p className="text-sm">
              This permanently removes these entries and their splits. A bank may send a synced transaction again.
            </p>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 border-b pb-4">
              {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={enabled.has(k)}
                    onChange={() => {
                      const next = new Set(enabled)
                      if (!next.delete(k)) next.add(k)
                      setEnabled(next)
                      setMessage('')
                    }}
                  />
                  {labels[k]}
                </label>
              ))}
            </div>
            {[...enabled].map(
              (k) =>
                k !== 'delete' && (
                  <div key={k} className="space-y-1 text-sm">
                    <div className="font-medium">{labels[k]}</div>
                    {controls[k]}
                  </div>
                ),
            )}
          </>
        )}
        {(invalid || message) && (
          <p role="alert" className="text-sm text-destructive">
            {invalid
              ? linked
                ? 'Unlink transfers before deleting, excluding or recategorizing them.'
                : 'Edit split categories individually.'
              : message}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {!remove && (
            <Button
              variant="ghost"
              className="mr-auto text-destructive"
              disabled={mutation.isPending}
              onClick={() => {
                setRemove(true)
                setMessage('')
              }}
            >
              Delete {rows.length}
            </Button>
          )}
          <Button variant="outline" disabled={mutation.isPending} onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={invalid || mutation.isPending}
            variant={remove ? 'destructive' : 'default'}
            onClick={submit}
          >
            {remove ? 'Delete permanently' : 'Apply'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function RouteDialog({
  txn,
  account,
  close,
}: {
  txn: Transaction
  account: Account | null
  close: () => void
}) {
  const qc = useQueryClient()
  const paired = isTransfer(txn) && txn.transfer_kind !== 'one_sided'
  const matches = useQuery({
    queryKey: ['sb', 'routeCandidates', txn.id, account?.id],
    enabled: !!account && !paired,
    queryFn: async () =>
      (await findTransferCandidates(txn)).filter(
        (t) =>
          t.account_id === account?.id &&
          !t.is_reimbursement &&
          !t.hidden &&
          !hasSplits(t) &&
          (!t.register_destination || t.register_destination.id === txn.account_id) &&
          (t.iso_currency_code ?? 'USD') === (txn.iso_currency_code ?? 'USD'),
      ),
  })
  const [choice, setChoice] = useState('')
  const save = useMutation({
    mutationFn: () => routeTransfer(txn.id, account?.id ?? null, choice || null),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['sb'] })
      toast.success(account ? 'Transfer saved' : 'Transfer unlinked')
      close()
    },
  })
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !save.isPending) close()
      }}
    >
      <DialogContent>
        <DialogTitle>{account ? 'Transfer · ' + transferAccount(account) : 'Unlink transfer?'}</DialogTitle>
        <DialogDescription>
          {displayName(txn)} · {txn.effective_date} · {formatCurrency(-txn.amount)}
        </DialogDescription>
        {!account ? (
          <p>Remove the link to {transferLabel(txn)} and return both sides to ordinary transactions?</p>
        ) : paired ? (
          <p>
            Already linked to {transferLabel(txn)}. Unlink the existing pair from the row menu before changing
            accounts.
          </p>
        ) : matches.isLoading ? (
          <p>Looking for matching transactions…</p>
        ) : matches.isError ? (
          <p role="alert">Could not check for matches. Please retry.</p>
        ) : matches.data?.length ? (
          <fieldset className="space-y-3 text-sm">
            <legend className="mb-2 font-medium">Choose the matching entry within five days</legend>
            {matches.data.map((t) => (
              <label key={t.id} className="flex gap-2 rounded-md border p-3">
                <input type="radio" name="peer" checked={choice === t.id} onChange={() => setChoice(t.id)} />
                {t.effective_date} · {displayName(t)} · {formatCurrency(-t.amount)}
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="text-sm">
            No matching entry within five days. Save only the destination and exclude this payment from spending.
            No second transaction will be created.
          </p>
        )}
        {save.error && (
          <p role="alert" className="text-destructive">
            {save.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={close}>
            Cancel
          </Button>
          {(!account || !paired) && (
            <Button
              disabled={
                save.isPending || (!!account && (!matches.isSuccess || (!!matches.data?.length && !choice)))
              }
              onClick={() => save.mutate()}
            >
              {!account ? 'Unlink' : matches.data?.length ? 'Link both sides' : 'Save destination'}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
