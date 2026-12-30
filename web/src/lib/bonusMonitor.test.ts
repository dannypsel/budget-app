import { it, expect } from 'vitest'
import type { ChurnBonus, ChurnCard } from '@/types/domain'
import type { Charge } from './churnActivity'
import { bonusState } from './bonusMonitor'
const card = { account_id: 'a', opened_date: '2026-01-01' } as ChurnCard
const bonus = {
  status: 'completed',
  spend_by_date: '2026-03-31',
  spend_required: 15000,
} as ChurnBonus
const today = '2026-02-20'
const buy = { id: 'buy', amount: 15036.57, effective_date: '2026-02-01', account_id: 'a' } as Charge
const refund = { ...buy, id: 'ref', amount: -100, effective_date: today, pending: true }
it('preserves receipt, warns within $200 and reopens through pending and posted refunds', () => {
  expect(bonusState(card, bonus, [buy], today)).toMatchObject({
    met: true,
    received: true,
    lowBuffer: true,
    risk: false,
  })
  expect(bonusState(card, bonus, [buy], today, true)).toMatchObject({
    met: false,
    risk: true,
    received: true,
    left: 63.43,
  })
  expect(bonusState(card, bonus, [buy, refund], today)).toMatchObject({
    met: false,
    risk: true,
    received: true,
    left: 63.43,
  })
  expect(
    bonusState(
      card,
      bonus,
      [buy, { ...refund, pending_retired: true }, { ...refund, pending: false, id: 'posted' }],
      today,
    ).left,
  ).toBe(63.43)
  expect(bonusState(card, bonus, [buy, refund, { ...buy, amount: 63.43 }], today).risk).toBe(false)
  expect(bonusState(card, bonus, [{ ...buy, amount: 15200 }], today).lowBuffer).toBe(false)
  expect(bonusState(card, bonus, [], today).risk).toBe(false)
})
it('only applies late refund evidence for the same account, offer and dates', () => {
  const rows = [buy, { ...refund, effective_date: '2026-04-10' }]
  const monitored = {
    ...bonus,
    bonus_monitors: {
      late_ids: ['ref'],
      account_id: 'a',
      start_date: card.opened_date!,
      end_date: bonus.spend_by_date,
      spend_cents: 1493657,
      target_cents: 1500000,
      at_risk: true,
    },
  }
  expect(bonusState(card, monitored, rows, '2026-04-11')).toMatchObject({
    risk: true,
    expired: true,
    left: 63.43,
  })
  expect(bonusState({ ...card, account_id: 'other' }, monitored, rows, '2026-04-11').risk).toBe(
    false,
  )
})
