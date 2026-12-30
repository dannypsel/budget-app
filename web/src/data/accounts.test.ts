import { expect, it, vi } from 'vitest'
import { summarizePending } from './accounts'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

it('counts offsetting pending rows and sums signed cents by account', () => {
  const result = summarizePending([
    { account_id: 'card', amount: 12.31 },
    { account_id: 'bank', amount: -10.01 },
    { account_id: 'card', amount: -12.31 },
  ])
  expect(result.get('card')).toEqual({ count: 2, total: 0 })
  expect(result.get('bank')).toEqual({ count: 1, total: -10.01 })
  expect(summarizePending([]).size).toBe(0)
})
