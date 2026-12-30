import { useState } from 'react'
import { hierarchical } from '@/lib/categoryTree'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useQueryClient } from '@tanstack/react-query'
import { registerEdit } from '@/data/register'
import { MAX_ATTACHMENT_BYTES, uploadAttachment } from '@/data/txnExtras'
import { Paperclip, Split, X } from 'lucide-react'
import { SplitFields } from './SplitFields'
import { parseTags, splitDraft, startSplit, validMoney, type SplitDraft } from './splitDraft'
import { toISODate } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { USER_FLAGS, USER_FLAG_COLORS, type UserFlag, type Account, type Category, type UUID } from '@/types/domain'

const selectClass =
  'h-10 w-full rounded-md border border-border bg-card px-3 text-sm text-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary'

type CreateProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  accounts: Account[]
  categories: Category[]
}

export default function CreateTransactionDialog(props: CreateProps) {
  // Closing or cancelling must discard every field, including files.
  return props.open ? <NewTransaction {...props} /> : null
}

function NewTransaction({ onOpenChange, categories, accounts }: CreateProps) {
  const qc = useQueryClient()
  const [payee, setPayee] = useState('')
  const [amount, setAmount] = useState('')
  const [kind, setKind] = useState<'spend' | 'income'>('spend')
  const [date, setDate] = useState(() => toISODate(new Date()))
  const [accountId, setAccountId] = useState<UUID | ''>('')
  const [categoryId, setCategoryId] = useState<UUID | ''>('')
  const [pending, setPending] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  const [flag, setFlag] = useState<UserFlag | null>(null)
  const [excludePlan, setExcludePlan] = useState(false)
  const [excludeReports, setExcludeReports] = useState(false)
  const [notes, setNotes] = useState('')
  const [tags, setTags] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const [splits, setSplits] = useState<SplitDraft[]>([])
  const active = accounts.filter(a => a.is_active !== false)
  const effectiveAccountId = accountId || active[0]?.id || ''
  const signed = validMoney(amount) ? Number(amount) * (kind === 'income' ? -1 : 1) : 0
  const { valid, lines } = splitDraft(splits, signed)

  async function save() {
    if (saving) return
    if (!payee.trim()) return toast.error('Enter a payee.')
    if (!date) return toast.error('Enter a date.')
    if (!validMoney(amount) || Number(amount) <= 0) return toast.error('Enter a positive amount with up to two decimal places.')
    if (!active.some(a => a.id === effectiveAccountId)) return toast.error('Pick an active account.')
    if (splits.length && !valid) return toast.error('Choose a category for each split and balance the amounts.')
    setSaving(true)
    let id: string
    try {
      const ids = await registerEdit([], {
        new: { account_id: effectiveAccountId, date, amount: signed, pending },
        merchant_name: payee.trim(), category_id: splits.length ? null : categoryId || null,
        reviewed, user_flag: flag, notes: notes.trim() || null, tags: parseTags(tags),
        exclude_from_totals: excludePlan, exclude_from_reports: excludeReports, splits: lines,
      })
      id = ids[0]
    } catch (error) {
      setSaving(false)
      toast.error(error instanceof Error ? error.message : 'Could not add the transaction')
      return
    }
    // The row is committed. An upload failure must never offer to create it again.
    const results = await Promise.allSettled(files.map(file => uploadAttachment(id, file)))
    const failed = files.filter((_, i) => results[i].status === 'rejected')
    if (failed.length) toast.error('Transaction saved. Reattach these files from details — ' + failed.map(f => f.name).join(', '))
    else toast.success('Transaction added')
    void qc.invalidateQueries({ queryKey: ['sb'] })
    onOpenChange(false)
  }

  return (
    <Dialog open onOpenChange={next => { if (!saving) onOpenChange(next) }}>
      <DialogContent aria-describedby={undefined} className="max-h-[94dvh] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create transaction</DialogTitle>
        </DialogHeader>
        <fieldset disabled={saving} className="min-h-0 min-w-0 space-y-3 overflow-y-auto overscroll-contain px-1 py-1">
          <div className="space-y-1.5">
            <Label htmlFor="new-txn-payee">Payee</Label>
            <Input
              id="new-txn-payee"
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              autoFocus
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-txn-amount">Amount ($)</Label>
              <Input
                id="new-txn-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <div className="inline-flex gap-1 rounded-lg border border-outline-variant/50 p-1">
                {(
                  [
                    { v: 'spend', label: 'Expense' },
                    { v: 'income', label: 'Income' },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.v}
                    type="button"
                    onClick={() => setKind(o.v)}
                    className={cn(
                      'rounded-md px-3 py-1.5 text-sm transition-colors',
                      kind === o.v
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted',
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-txn-date">Date</Label>
              <Input
                id="new-txn-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-txn-account">Account</Label>
              <select
                id="new-txn-account"
                value={effectiveAccountId}
                onChange={(e) => setAccountId(e.target.value as UUID)}
                className={selectClass}
              >
                {active.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.mask && !a.name.endsWith(a.mask) ? ' •' + a.mask : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {!splits.length ? <div className="space-y-1.5">
            <Label htmlFor="new-txn-category">Category</Label>
            <select
              id="new-txn-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value as UUID | '')}
              className={selectClass}
            >
              <option value="">Uncategorized</option>
              {hierarchical(categories).map(({ c, label }) => (
                <option key={c.id} value={c.id}>
                  {label}
                </option>
              ))}
            </select>
            <button type="button" className="flex items-center gap-1 py-1 text-sm text-primary"
              onClick={() => setSplits(startSplit(categoryId))}><Split size={15} /> Split transaction</button>
          </div> : <section className="space-y-2 rounded-lg bg-muted p-3">
            <SplitFields categories={categories} amount={signed} rows={splits} setRows={setSplits} />
            <button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={() => setSplits([])}>
              Clear splits
            </button>
          </section>}
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <Switch checked={pending} onCheckedChange={setPending} /> Pending
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <Switch checked={reviewed} onCheckedChange={setReviewed} /> Mark as reviewed
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Follow-up flag">
            <span className="text-sm">Flag</span>
            {([null, ...USER_FLAGS] as const).map(color => (
              <button type="button" key={color ?? 'none'} role="radio" aria-checked={flag === color}
                aria-label={color ? color.toLowerCase() + ' flag' : 'No flag'} onClick={() => setFlag(color)}
                style={color ? { backgroundColor: USER_FLAG_COLORS[color] } : undefined}
                className={cn('grid size-6 place-items-center rounded-full border border-border',
                  flag === color && 'ring-2 ring-primary ring-offset-1 ring-offset-background')}>
                {!color && <X size={14} />}
              </button>
            ))}
          </div>
          <div className="space-y-1">
            <Label htmlFor="new-txn-tags">Tags</Label>
            <Input id="new-txn-tags" placeholder="Separate tags with commas" value={tags} onChange={e => setTags(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="new-txn-note">Note</Label>
            <textarea id="new-txn-note" rows={2} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              placeholder="Add a note" value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={excludePlan} onChange={e => setExcludePlan(e.target.checked)} /> Exclude from Spending Plan
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={excludeReports} onChange={e => setExcludeReports(e.target.checked)} /> Exclude from Reports
            </label>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-primary focus-within:ring-2">
            <Paperclip size={16} /> Add attachments
            <span className="text-xs text-muted-foreground">Images or PDFs · 10 MB each</span>
            <input type="file" className="sr-only" multiple accept="image/*,application/pdf" aria-label="Add attachments"
              onChange={e => {
                const selected = [...(e.target.files ?? [])]
                const allowed = selected.filter(f => f.size <= MAX_ATTACHMENT_BYTES && (f.type.startsWith('image/') || f.type === 'application/pdf'))
                if (allowed.length < selected.length) toast.error('Choose images or PDFs up to 10 MB each.')
                setFiles(prev => [...prev, ...allowed])
                e.target.value = ''
              }} />
          </label>
          {files.map((file, i) => (
            <div className="flex items-center justify-between gap-3 text-xs" key={i}>
              <span className="truncate">{file.name}</span>
              <button type="button" aria-label={'Remove ' + file.name} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={15} /></button>
            </div>
          ))}
        </fieldset>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || (!!splits.length && !valid)}>
            {saving ? 'Creating…' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
