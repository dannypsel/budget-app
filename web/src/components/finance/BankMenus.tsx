import { subPreview } from '@/data/subPreview'
import { useState, type ReactNode } from 'react'
import {
  Ban,
  CirclePlus,
  EllipsisVertical,
  Eye,
  EyeOff,
  History,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useReviewPrefs } from '@/lib/reviewPrefs'
import { supabase } from '@/lib/supabase'
import type { Account, PlaidItem } from '@/types/domain'
import { InstitutionLogo } from './InstitutionLogo'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

function Actions({
  label,
  children,
  disabled,
}: {
  label: string
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={label}
          type="button"
          disabled={disabled}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted/60 hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary"
        >
          <EllipsisVertical className="h-4 w-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={10}
        className="w-[min(17rem,90vw)] rounded-xl p-2 shadow-lg [&_[role^=menuitem]]:min-h-9 [&_[role^=menuitem]]:cursor-pointer [&_[role^=menuitem]]:gap-2 [&_[role^=menuitem]]:rounded-md [&_svg]:h-4 [&_svg]:w-4"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AccountActions({
  account,
  onRename,
  onActive,
  busy,
}: {
  account: Account
  onRename: () => void
  onActive: (active: boolean) => void
  busy: boolean
}) {
  const [prefs, save] = useReviewPrefs()
  const [advanced, setAdvanced] = useState(false)
  const terms = prefs.accountTerms?.[account.id]
  const [noLimit, setNoLimit] = useState(terms?.noLimit ?? false)
  const includes = prefs.bankIncludesPending ?? []
  const closed = prefs.closed.includes(account.id)
  function toggle(key: 'reports' | 'plan' | 'closed') {
    const ids = prefs[key]
    save({
      [key]: ids.includes(account.id)
        ? ids.filter((id) => id !== account.id)
        : [...ids, account.id],
    })
  }
  return (
    <>
      {closed && (
        <span className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground">
          Account closed
        </span>
      )}
      <Actions
        label={'Account menu for ' + account.name + (account.mask ? ' •' + account.mask : '')}
        disabled={busy}
      >
        <DropdownMenuItem onSelect={onRename}>
          <Pencil />
          Edit account name
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            setNoLimit(terms?.noLimit ?? false)
            setAdvanced(true)
          }}
        >
          <History />
          Advanced options
        </DropdownMenuItem>
        {account.is_active && (
          <DropdownMenuItem asChild>
            <a href={import.meta.env.BASE_URL + 'accounts/' + encodeURIComponent(account.id)}>
              Account details &amp; type
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => onActive(!account.is_active)}>
          {account.is_active ? <EyeOff /> : <Eye />}
          {account.is_active ? 'Hide from totals' : 'Show in totals'}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Exclude transactions from
        </DropdownMenuLabel>
        {(['plan', 'reports'] as const).map((key) => (
          <DropdownMenuCheckboxItem
            key={key}
            checked={prefs[key].includes(account.id)}
            onCheckedChange={() => toggle(key)}
            onSelect={(e) => e.preventDefault()}
          >
            {key === 'plan' ? 'Spending Plan' : 'Reports'}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => toggle('closed')}>
          {closed ? <RotateCcw /> : <Ban />}
          {closed ? 'Reopen account' : 'Mark as closed'}
        </DropdownMenuItem>
        {account.is_active && (
          <DropdownMenuItem asChild>
            <a
              className="text-destructive"
              href={
                import.meta.env.BASE_URL +
                'accounts/' +
                encodeURIComponent(account.id) +
                '?review=delete'
              }
            >
              <Trash2 />
              Delete account…
            </a>
          </DropdownMenuItem>
        )}
        <p className="px-2 py-1 text-xs text-muted-foreground">
          Closing keeps history and bank access. {subPreview ? 'Closure changes stay in this preview tab.' : 'Closing pauses card tracking and reminders.'}
        </p>
      </Actions>
      <Dialog open={advanced} onOpenChange={setAdvanced}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>{account.name} · Advanced options</DialogTitle>
          <DialogDescription>
            Applies only to this account. The bank's original balance is preserved.
          </DialogDescription>
          <form
            className="space-y-5 text-sm"
            onSubmit={(e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              const updated = includes.filter((id) => id !== account.id)
              if (data.get('pending') === 'included') updated.push(account.id)
              save({
                bankIncludesPending: updated,
                ...(account.type === 'credit'
                  ? {
                      accountTerms: {
                        ...prefs.accountTerms,
                        [account.id]: {
                          apr: data.get('apr') ? Number(data.get('apr')) : undefined,
                          limit:
                            !noLimit && data.get('limit') ? Number(data.get('limit')) : undefined,
                          noLimit,
                        },
                      },
                    }
                  : {}),
              })
              setAdvanced(false)
            }}
          >
            <fieldset className="space-y-3">
              <legend className="font-semibold">Balance resolution</legend>
              <p>Does this bank include pending charges in its reported balance?</p>
              <label className="block">
                <input
                  type="radio"
                  name="pending"
                  value="separate"
                  defaultChecked={!includes.includes(account.id)}
                />{' '}
                No · Apply pending transactions in current balance mode
              </label>
              <label className="block">
                <input
                  type="radio"
                  name="pending"
                  value="included"
                  defaultChecked={includes.includes(account.id)}
                />{' '}
                Yes · Use the bank balance without adding them again
              </label>
            </fieldset>
            {account.type === 'credit' && (
              <fieldset className="grid gap-3">
                <label>
                  Interest rate (%){' '}
                  <input
                    type="number"
                    min="0"
                    step=".01"
                    name="apr"
                    className="w-full rounded border p-2 bg-background"
                    defaultValue={terms?.apr}
                  />
                </label>
                <label>
                  Credit limit{' '}
                  <input
                    type="number"
                    min=".01"
                    step=".01"
                    disabled={noLimit}
                    name="limit"
                    className="w-full rounded border p-2 bg-background"
                    defaultValue={terms?.limit}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={noLimit}
                    onChange={(e) => setNoLimit(e.target.checked)}
                  />{' '}
                  No preset credit limit
                </label>
              </fieldset>
            )}
            <Button>Save preferences</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

const periods = [
  ['always', 'Always (default)'],
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['never', 'Never'],
] as const
type Period = (typeof periods)[number][0]

function UpdateDialog({
  item,
  label,
  close,
}: {
  item: PlaidItem
  label: string
  close: () => void
}) {
  const [prefs, store] = useReviewPrefs()
  const proposed = prefs.scheduleDrafts?.[item.id]
  const [draft, setDraft] = useState<Period>()
  const setting = useQuery({
    queryKey: ['bank-update-interval', item.id],
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('plaid_items')
        .select('refresh_interval')
        .eq('id', item.id)
        .single()
      if (error || !periods.some(([v]) => v === data?.refresh_interval))
        throw new Error('Schedule unavailable')
      return data!.refresh_interval as Period
    },
  })
  const save = useMutation({
    mutationFn: async (period: Period) => {
      const { error } = await supabase.rpc('set_bank_refresh_interval', {
        bank_id: item.id,
        cadence: period,
      })
      if (error) throw error
    },
    onSuccess: () => {
      void setting.refetch()
      toast.success('Update interval saved')
      close()
    },
    onError: () => toast.error('Could not save the update interval. Please try again.'),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) close()
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-3xl gap-0 overflow-y-auto bg-card p-0">
        <DialogTitle className="border-b p-6">Manage updates</DialogTitle>
        <div className="space-y-3 p-6">
          <h4 className="font-semibold">When should PocketLens check this bank?</h4>
          <DialogDescription>
            Choose how often sign-in and scheduled refreshes may check this login. Always uses the
            standard refresh schedule. Monthly waits 30 days. Manual sync and bank notifications
            still work at every interval.
          </DialogDescription>
          <div className="space-y-4 rounded-xl border p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <InstitutionLogo logo={item.institution_logo} className="h-12 w-12" />
              <div>
                <h4 className="text-lg font-semibold">{label}</h4>
                <p className="text-sm text-muted-foreground">
                  {item.last_synced_at
                    ? 'Last update ' + new Date(item.last_synced_at).toLocaleString()
                    : 'No successful updates yet'}
                </p>
              </div>
            </div>
            <fieldset
              disabled={setting.isPending || save.isPending}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <legend className="mb-2 text-xs font-medium">Automatic update interval</legend>
              {periods.map(([value, title]) => (
                <label key={value} className="cursor-pointer">
                  <input
                    className="peer sr-only"
                    type="radio"
                    name="interval"
                    checked={(draft ?? setting.data ?? proposed) === value}
                    onChange={() => setDraft(value)}
                  />
                  <span className="inline-block rounded-md bg-muted px-2 py-1 peer-checked:bg-primary/15 peer-checked:text-primary peer-disabled:cursor-default peer-disabled:opacity-60 peer-focus-visible:ring-2">
                    {title}
                  </span>
                </label>
              ))}
            </fieldset>
            {setting.isError && (
              <p role="status" className="text-sm text-muted-foreground">
                Automatic scheduling is unavailable. No changes to server refreshes.{' '}
                {proposed && 'Draft: ' + proposed + '.'} Select an interval to save a draft in
                your account.
              </p>
            )}
          </div>
        </div>
        <div className="flex justify-end border-t p-5">
          {setting.isError && (
            <Button
              className="mr-2"
              disabled={!draft}
              onClick={() => {
                if (draft) {
                  store({ scheduleDrafts: { ...prefs.scheduleDrafts, [item.id]: draft } })
                  close()
                }
              }}
            >
              Save draft
            </Button>
          )}
          <Button
            disabled={!draft || !setting.data || draft === setting.data || save.isPending}
            onClick={() => draft && save.mutate(draft)}
          >
            {save.isPending ? 'Saving…' : 'Save updates'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function BankActions({
  item,
  label,
  reconnect,
  disconnect,
  linked = [],
}: {
  linked?: Account[]
  item: PlaidItem
  label: string
  reconnect: () => void
  disconnect: () => void
}) {
  const [prefs, save] = useReviewPrefs()
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<'reset' | 'close' | null>(null)
  const ids = linked.map((a) => a.id)
  const allClosed = ids.length > 0 && ids.every((id) => prefs.closed.includes(id))
  const [updates, setUpdates] = useState(false)
  return (
    <>
      <Actions label={'Login menu for ' + label}>
        {/* Plaid update mode enables account selection on this exact login. */}
        <DropdownMenuItem onSelect={reconnect}>
          <CirclePlus />
          Add a new account
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setEditing(true)}>
          <Pencil />
          Edit institution
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setConfirm('reset')}>
          <RotateCcw />
          Reset connection
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setUpdates(true)}>
          <History />
          Manage updates
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {ids.length > 0 && (
          <DropdownMenuItem onSelect={() => setConfirm('close')}>
            <Ban />
            {allClosed ? 'Reopen accounts' : 'Mark as closed'}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="text-destructive" onSelect={disconnect}>
          <Trash2 />
          Disconnect institution
        </DropdownMenuItem>
      </Actions>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogTitle>Edit institution</DialogTitle>
          <DialogDescription>
            Choose a display name for this login in Settings. Leave blank to restore
            the bank name.
          </DialogDescription>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              const name = String(new FormData(e.currentTarget).get('name') ?? '').trim()
              save({ institutionNames: { ...prefs.institutionNames, [item.id]: name } })
              setEditing(false)
            }}
          >
            <label>
              Name
              <input
                className="block w-full rounded border bg-background p-2"
                name="name"
                maxLength={80}
                defaultValue={prefs.institutionNames?.[item.id] ?? item.institution_name ?? label}
              />
            </label>
            <Button>Update</Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open) setConfirm(null)
        }}
      >
        <DialogContent>
          <DialogTitle>
            {confirm === 'reset'
              ? 'Reset connection'
              : allClosed
                ? 'Reopen accounts'
                : 'Mark as closed'}{' '}
            · {label}
          </DialogTitle>
          <DialogDescription>
            {confirm === 'reset'
              ? 'Continue to Plaid to reauthorize this login. PocketLens keeps your history and existing accounts.'
              : (allClosed ? 'Reopen ' : 'Close ') +
                ids.length +
                ' accounts in PocketLens. Your bank link, bank accounts and transaction history are unchanged.'}
            {subPreview && confirm === 'close' && ' Closure changes stay in this preview tab.'}
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (confirm === 'reset') reconnect()
                else if (confirm === 'close')
                  save({
                    closed: allClosed
                      ? prefs.closed.filter((id) => !ids.includes(id))
                      : [...new Set([...prefs.closed, ...ids])],
                  })
                setConfirm(null)
              }}
            >
              {confirm === 'reset'
                ? 'Continue to Plaid'
                : allClosed
                  ? 'Reopen accounts'
                  : 'Close accounts'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {updates && <UpdateDialog item={item} label={label} close={() => setUpdates(false)} />}
    </>
  )
}
