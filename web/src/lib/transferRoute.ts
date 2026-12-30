import type { Account, Transaction } from '@/types/domain'

type LabelAccount = Pick<Account, 'name' | 'mask' | 'transfer_alias'>
export function transferAccount(a?: LabelAccount) {
  if (!a) return 'Unknown account'
  if (a.transfer_alias?.trim()) return a.transfer_alias.trim()
  return a.mask && /^(credit card|360 checking|checking)$/i.test(a.name)
    ? a.name + ' ' + a.mask
    : a.name
}

export function referenceFor(t: Transaction) {
  const ref = t.transfer_reference
  return ref?.source === 'Simplifi' &&
    t.transfer_group_id &&
    !t.transfer_opt_out &&
    t.transfer_group_id === ref.group_id &&
    Number(ref.amount) === Number(t.amount) &&
    ref.day === t.effective_date
    ? ref
    : undefined
}

/** A bank link is authoritative. A statement reference can describe a missing
 * leg but never grants navigation or changes balances. Keep explicit generic
 * transfer labels distinct from the actual route in the details panel. */
export function transferLabel(t: Transaction) {
  if (t.transfer_kind === "one_sided" && t.register_destination) return t.register_destination.name
  const ref = referenceFor(t)
  if (ref && ref.account === null && t.transfer_kind !== 'manual')
    return ref.neutral === 'Credit Card Payment' ? 'Credit Card Payment' : 'Transfer'
  // Auto-matched legacy groups can contain a categorized purchase. Preserve
  // its explicit classification and expose the route separately in details.
  if (
    !ref &&
    t.transfer_kind !== 'manual' &&
    t.categories?.name &&
    t.categories.name !== 'Credit Card Payment'
  )
    return t.categories.name
  return (
    t.transfer_peer?.account ||
    ref?.account ||
    (t.categories?.name === 'Credit Card Payment' ? 'Credit Card Payment' : 'Transfer')
  )
}

export type Leg = Pick<
  Transaction,
  'id' | 'transfer_group_id' | 'account_id' | 'amount' | 'effective_date' | 'iso_currency_code'
> & {
  accounts: LabelAccount | null
}
export function attachPeers(rows: Transaction[], legs: Leg[]) {
  const groups = new Map<string, Leg[]>()
  for (const leg of legs) {
    if (!leg.transfer_group_id) continue
    const group = groups.get(leg.transfer_group_id) ?? []
    group.push(leg)
    groups.set(leg.transfer_group_id, group)
  }
  return rows.map((t) => {
    if (!t.transfer_group_id) return t
    const group = groups.get(t.transfer_group_id)
    const other = group?.find((l) => l.id !== t.id)
    if (
      group?.length !== 2 ||
      !group.some((l) => l.id === t.id) ||
      !other ||
      other.account_id === t.account_id ||
      !other.accounts ||
      Math.abs(Number(t.amount) + Number(other.amount)) >= 0.005 ||
      (t.iso_currency_code &&
        other.iso_currency_code &&
        t.iso_currency_code !== other.iso_currency_code)
    )
      return { ...t, transfer_peer: undefined }
    return {
      ...t,
      transfer_peer: {
        id: other.id,
        account: transferAccount(other.accounts),
        day: other.effective_date,
      },
    }
  })
}
