import { expect, it, vi } from 'vitest'
import { fetchAccountsWithLatestBalance, summarizePending } from './accounts'
import { supabase } from '@/lib/supabase'

vi.mock('@/lib/supabase', () => ({ supabase: { from: vi.fn() } }))

it('keeps real hidden holds while dropping archived authorizations', () => {
  const active = { account_id: 'card', amount: 10, hidden: true, exclude_from_totals: true }
  const retired = { ...active, pending_retired: true }
  expect(summarizePending([active, retired, retired]).get('card')).toEqual({ total: 10, count: 1 })
})

it('pages pending rows, omits both retired holds and includes the last active debit', async () => {
  const rows = [
    { account_id: 'card', amount: 10, pending_retired: true },
    { account_id: 'card', amount: 10, pending_retired: true },
    ...Array.from({ length: 999 }, () => ({ account_id: 'bank', amount: 0.01 })),
  ]
  const range = vi.fn((from, to) => ({ data: rows.slice(from, to + 1) }))
  const order = vi.fn(() => ({ range }))
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table === 'latest_balances') return { select: () => ({ data: [
      { account_id: 'card', current_balance: 110 }, { account_id: 'bank', current_balance: 100 },
    ] }) }
    if (table === 'accounts') return { select: () => ({ eq: () => ({ order: () => ({ data: [
      { id: 'card', type: 'credit' }, { id: 'bank', type: 'depository' },
    ] }) }) }) }
    return { select: () => ({ eq: () => ({ order }) }) }
  }) as typeof supabase.from)
  const [card, bank] = await fetchAccountsWithLatestBalance()
  expect(order).toHaveBeenCalledWith('id')
  expect(range.mock.calls).toEqual([[0, 999], [1000, 1999]])
  expect(card).toMatchObject({ currentBalance: 110, pendingCount: 0 })
  expect(bank).toMatchObject({ currentBalance: 90.01, pendingCount: 999 })
  const adjusted=await fetchAccountsWithLatestBalance('include-pending',['bank'])
  expect(adjusted[1]).toMatchObject({currentBalance:100,pendingCount:999,bankBalance:100})
  expect((await fetchAccountsWithLatestBalance('bank'))[1].currentBalance).toBe(100)
})
