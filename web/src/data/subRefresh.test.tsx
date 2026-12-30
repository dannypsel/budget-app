import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useBonusQualifyingSpend, useBonusesQualifyingSpend, useSetCategory } from './hooks'
import type { Transaction } from '@/types/domain'

const db = vi.hoisted(() => ({ category: 'Transfer', date: '2026-11-03' }))
vi.mock('./transactions', () => ({
  setCategory: async (_txn: Transaction, id: string) => {
    db.category = id === 'rent-id' ? 'Rent' : 'Transfer'
  },
}))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
    from: () => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      overrideTypes: () => ({
        data: [{
          id: 'txn', amount: 1481, pending: true, effective_date: db.date, categories: { name: db.category },
          plaid_category_detail: 'TRANSFER_OUT_OTHER_TRANSFER_OUT',
        }],
      }),
    }),
  },
}))

it('refreshes mounted single and batch trackers when the transaction category changes', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  const { result, unmount } = renderHook(() => ({
    single: useBonusQualifyingSpend('card', db.date, db.date),
    batch: useBonusesQualifyingSpend([{ key: 'bonus', accountId: 'card', startDate: db.date, endDate: db.date }]),
    edit: useSetCategory(),
  }), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  const totals = () => [result.current.single.data, result.current.batch.data?.get('bonus')]
  await waitFor(() => expect(totals()).toEqual([0, 0]))
  await act(async () => {
    await result.current.edit.mutateAsync({ txn: { id: 'txn' } as Transaction, categoryId: 'rent-id' })
  })
  await waitFor(() => expect(totals()).toEqual([1481, 1481]))
  unmount()
  client.clear()
})
