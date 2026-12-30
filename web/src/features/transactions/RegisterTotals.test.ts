import { expect, it } from 'vitest'
import { makeTxn } from '@/test/factories'
import { sumNetSpend } from '@/types/domain'
import { applyExcludes, expandSplits } from '@/lib/reports'
import { summarize } from '@/lib/planLedger'
import { transferLabel } from '@/lib/transferRoute'
import { transactionsToCsv } from '@/lib/exportCsv'

it('separates report exclusions from plan exclusions without changing the underlying transaction', () => {
  const txn = makeTxn({
    amount: 70,
    transaction_splits: [
      { transaction_id: 't', id: 'one', category_id: 'a', amount: 40, exclude_from_totals: true },
      { transaction_id: 't', id: 'two', category_id: 'b', amount: 30, exclude_from_reports: true },
    ],
  })
  expect(sumNetSpend([txn])).toBe(30)
  const report = applyExcludes([txn], { excludeIgnored: true, excludeTransfers: true })
  expect(report[0].amount).toBe(40)
  expect(expandSplits(report).map((row) => row.category_id)).toEqual(['a'])
  expect(
    summarize({ series: [], exceptions: {}, goals: [], months: {} }, '2026-12-01', '2026-11-01', [], [txn], [])
      .spend,
  ).toBe(3000)
  expect(txn.amount).toBe(70)
})

it('exports the manually selected destination even when no opposite entry is available', () => {
  const txn = makeTxn({
    transfer_group_id: 'group',
    transfer_kind: 'one_sided',
    register_destination: { id: 'card', name: 'Travel Rewards' },
  })
  expect(transferLabel(txn)).toBe('Travel Rewards')
  expect(transactionsToCsv([txn])).toContain('Travel Rewards')
})
