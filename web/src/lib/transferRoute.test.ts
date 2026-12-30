import { expect, it } from 'vitest'
import { makeTxn, makeCategory } from '@/test/factories'
import { attachPeers, referenceFor, transferLabel } from './transferRoute'
import { transactionsToCsv } from './exportCsv'

const out = makeTxn({
  id: 'out',
  account_id: 'bank',
  transfer_group_id: 'g',
  transfer_kind: 'one_sided',
  effective_date: '2026-02-01',
  amount: 80,
  transfer_opt_out: false,
  categories: makeCategory({ name: 'Credit Card Payment' }),
  transfer_reference: {
    source: 'Simplifi',
    group_id: 'g',
    day: '2026-02-01',
    amount: 80,
    account: 'Card',
    peer_day: '2026-01-31',
  },
})
const bank = { ...out, accounts: { name: 'Bank', mask: null } }
const card = {
  ...out,
  id: 'in',
  account_id: 'card',
  amount: -80,
  effective_date: '2026-01-31',
  accounts: { name: 'CREDIT CARD', mask: '1111', transfer_alias: 'Blue Card' },
}
it('uses verified references without inventing a second leg', () => {
  expect(transferLabel(out)).toBe('Card')
  expect(attachPeers([out], [bank])[0].transfer_peer).toBeUndefined()
  expect(referenceFor({ ...out, transfer_group_id: 'changed' })).toBeUndefined()
  expect(referenceFor({ ...out, amount: 10 })).toBeUndefined()
  expect(referenceFor({ ...out, transfer_opt_out: true })).toBeUndefined()
})
it('resolves opposite accounts across months even when only one side is on screen', () => {
  const [linked] = attachPeers([out], [card, bank])
  expect(linked.transfer_peer?.id).toBe('in')
  expect(transferLabel(linked)).toBe('Blue Card')
  expect(transactionsToCsv([linked])).toContain(',Blue Card,')
  expect(transferLabel(attachPeers([card], [card, bank])[0])).toBe('Bank')
})
it('rejects ambiguous, same-account or unbalanced pairs', () => {
  for (const legs of [
    [bank, card, card],
    [bank, { ...card, account_id: 'bank' }],
    [bank, { ...card, amount: -81 }],
  ])
    expect(attachPeers([out], legs)[0].transfer_peer).toBeUndefined()
})
it('keeps explicit neutral categories while offering access to a real peer', () => {
  const [linked] = attachPeers([out], [bank, card])
  const neutral = {
    ...linked,
    transfer_reference: { ...out.transfer_reference!, account: null, peer_day: null },
  }
  expect(transferLabel(neutral)).toBe('Transfer')
  expect(neutral.transfer_peer?.id).toBe('in')
  expect(transferLabel({ ...neutral, transfer_kind: 'manual' })).toBe('Blue Card')
})
