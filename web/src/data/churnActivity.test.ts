import { it, expect, vi } from 'vitest'
import { cardActivity, fetchQualifyingSpend } from './churning'
const mock = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getUser: mock.getUser }, from: mock.from },
}))
it('scopes paged card evidence to the signed-in user and account and includes active pending spend', async () => {
  const date = '2026-01-01'
  const rows = Array.from({ length: 501 }, (_, i) => ({
    id: String(i),
    amount: 1,
    date,
    effective_date: date,
    pending: i === 1,
  }))
  const q = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn((a, b) => ({
      overrideTypes: () => ({ data: rows.slice(a, b + 1), error: null }),
    })),
  }
  mock.getUser.mockResolvedValue({ data: { user: { id: 'alice' } } })
  mock.from.mockReturnValue(q)
  expect(await fetchQualifyingSpend({ accountId: 'card', startDate: date, endDate: date })).toBe(
    501,
  )
  expect(q.select.mock.calls[0][0]).toContain('categories(name)')
  expect(q.select.mock.calls[0][0]).not.toContain('plaid_category')
  expect(q.eq).toHaveBeenCalledWith('user_id', 'alice')
  expect(q.eq).toHaveBeenCalledWith('account_id', 'card')
  expect(q.range.mock.calls).toEqual([
    [0, 499],
    [500, 999],
  ])
  expect(q.or).toHaveBeenCalledWith(
    'and(effective_date.gte.2026-01-01,effective_date.lte.2026-01-01),and(date.gte.2026-01-01,date.lte.2026-01-01)',
  )
})
it('fails closed when signed out', async () => {
  mock.getUser.mockResolvedValue({ data: { user: null } })
  await expect(cardActivity('card', '2026-01-01', '2026-02-01')).rejects.toThrow('Not signed in')
})
