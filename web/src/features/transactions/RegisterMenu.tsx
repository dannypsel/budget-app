import { Link } from 'react-router-dom'
import { CalendarPlus, Link2, Pencil, Repeat, WandSparkles } from 'lucide-react'
import { Action, ReviewMenu } from '@/components/ReviewMenu'
import { DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { displayName, isTransfer, type Transaction } from '@/types/domain'
import { planIncome, planTransfer } from '@/lib/planLedger'
import type { Prefs } from '@/lib/reviewPrefs'

type Exclusion = 'transactionPlan' | 'transactionReports'
type Props = {
  txn: Transaction
  edit: () => void
  rule: () => void
  unlink?: () => void
  exclude?: (key: Exclusion, checked: boolean) => void
  prefs: Prefs
  save: (patch: Partial<Prefs>) => void
}

export function RegisterMenu({ txn, edit, rule, unlink, exclude, prefs, save }: Props) {
  const transfer = isTransfer(txn)
  const eligible =
    !txn.hidden &&
    !txn.exclude_from_totals &&
    !planTransfer(txn) &&
    !prefs.plan.includes(txn.account_id) &&
    !prefs.transactionPlan?.includes(txn.id) &&
    (txn.amount > 0 || planIncome(txn))
  const canCreateRule = !!txn.category_id && !transfer
  function set(key: Exclusion, checked: boolean) {
    if (exclude) return exclude(key, checked)
    const values = prefs[key] ?? []
    save({ [key]: checked ? [...values, txn.id] : values.filter((id) => id !== txn.id) })
  }
  function calendar(action: 'one-time' | 'series' | 'link') {
    return (
      '/spending-plan?' +
      new URLSearchParams({
        view: 'calendar',
        transaction: txn.id,
        action,
        month: txn.effective_date.slice(0, 7),
      })
    )
  }
  return (
    <ReviewMenu label={'More actions for ' + displayName(txn) + ' · ' + txn.effective_date}>
      <Action onSelect={edit}>
        <Pencil size={16} className="mr-2" />
        Edit transaction
      </Action>
      {transfer && unlink && <Action onSelect={unlink}>Unlink transaction</Action>}
      <Action disabled={!canCreateRule} onSelect={rule}>
        <WandSparkles size={16} className="mr-2" />
        Create a rule from this transaction
      </Action>
      {!canCreateRule && (
        <p className="px-2 pb-2 text-xs text-muted-foreground">
          {transfer ? 'Rules do not apply to transfers.' : 'Choose a category first.'}
        </p>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Exclude from</DropdownMenuLabel>
      {(['transactionPlan', 'transactionReports'] as const).map((key, i) => {
        const accountExcluded = (i ? prefs.reports : prefs.plan).includes(txn.account_id)
        return (
          <DropdownMenuCheckboxItem
            key={key}
            checked={
              accountExcluded ||
              !!prefs[key]?.includes(txn.id) ||
              (!!exclude && (transfer || txn.hidden || !!(i ? txn.exclude_from_reports : txn.exclude_from_totals)))
            }
            disabled={accountExcluded || (!!exclude && (transfer || txn.hidden))}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(value) => set(key, !!value)}
          >
            {i ? 'Reports' : 'Spending Plan'}
            {accountExcluded ? ' · account excluded' : ''}
          </DropdownMenuCheckboxItem>
        )
      })}
      <p className="px-2 py-1 text-xs text-muted-foreground">
        {exclude ? 'Account exclusions still apply.' : 'Applies on this device. Other filters still apply.'}
      </p>
      <DropdownMenuSeparator />
      {!eligible ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          Reminders require an included expense or income entry.
        </p>
      ) : (
        <>
          {txn.pending ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">New reminders require a posted transaction.</p>
          ) : (
            <>
              <Action asChild>
                <Link to={calendar('one-time')}>
                  <CalendarPlus size={16} className="mr-2" />
                  {txn.amount < 0 ? 'Mark as one-time income' : 'Mark as one-time bill'}
                </Link>
              </Action>
              <Action asChild>
                <Link to={calendar('series')}>
                  <Repeat size={16} className="mr-2" />
                  Create new series
                </Link>
              </Action>
            </>
          )}
          <Action asChild>
            <Link to={calendar('link')}>
              <Link2 size={16} className="mr-2" />
              Link to existing series
            </Link>
          </Action>
        </>
      )}
    </ReviewMenu>
  )
}
