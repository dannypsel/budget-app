import type { Account } from '@/types/domain'

type CardAccount = Pick<Account, 'id' | 'name' | 'official_name' | 'mask' | 'is_active'> & {
  firstPosted?: string
}

export function cardAccountLabel(a: CardAccount) {
  return [
    a.name, a.official_name !== a.name && a.official_name,
    a.mask && '••' + a.mask, a.firstPosted && 'First posted ' + a.firstPosted,
    !a.is_active && 'Hidden', 'Ref ' + a.id.slice(0, 6),
  ].filter(Boolean).join(' · ')
}

export function cardLinkConflict(a: CardAccount, opened: string, last4: string, last5: string) {
  if (opened && a.firstPosted && a.firstPosted < opened)
    return 'Bank activity on ' + a.firstPosted + ' predates this card. Check the account and opening date.'
  if (a.mask && /^\d{4}$/.test(a.mask) &&
      ((last4 && last4 !== a.mask) || (last5 && last5.slice(-4) !== a.mask)))
    return 'The card digits disagree with this account. Check the card before linking.'
  return null
}
