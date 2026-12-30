import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { makeTxn } from '@/test/factories'
import TransactionReviewPage from './TransactionReviewPage'

const api = vi.hoisted(() => ({
  save: vi.fn(),
  category: vi.fn().mockResolvedValue(undefined),
  flag: vi.fn(),
  tag: vi.fn(),
  totals: vi.fn(),
  reports: vi.fn(),
}))
vi.mock('@/data/txnExtras', () => ({
  fetchTags: async () => [],
  setTxnFlag: api.flag,
  addTxnTagByName: api.tag,

}))
vi.mock('@/data/transactions', () => ({ setExcludeFromReports: api.reports, setExcludeFromTotals: api.totals }))
vi.mock('@/data/hooks', () => ({
  useCategories: () => ({ data: [{ id: 'food', name: 'Food' }] }),
  useAccounts: () => ({ data: [{ name: 'Bank', mask: '1000', id: 'a-1' }] }),
  useTransactionsRange: () => ({
    data: [
      makeTxn({ merchant_name: 'Hidden', hidden: true }),
      makeTxn({ merchant_name: 'Done', reviewed: true }),
      makeTxn({ id: 'first', merchant_name: 'Market', pending: true }),
      makeTxn({ id: 'second', merchant_name: 'Cafe', amount: 5 }),
    ],
  }),
  useSetReviewed: () => ({ mutateAsync: api.save }),
  useBulkSetCategoryByIds: () => ({ mutateAsync: api.category }),
}))
vi.mock('@/components/finance/CategoryPickerDialog', () => ({
  CategoryPickerDialog: ({ onPick }: { onPick: (id: string) => void }) => (
    <button onClick={() => onPick('food')}>Food</button>
  ),
}))
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
beforeEach(() => {
  vi.clearAllMocks()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TransactionReviewPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
})
it('skips locally, marks one row, and undoes the saved review', async () => {
  expect(screen.getByText('2 left')).toBeVisible()
  click('Skip')
  expect(api.save).not.toHaveBeenCalled()
  expect(screen.getByText('Cafe')).toBeVisible()
  click('Mark as reviewed')
  expect(await screen.findByText('End of this round')).toBeVisible()
  expect(api.save).toHaveBeenCalledWith({ ids: ['second'], reviewed: true })
  click('Undo last action')
  expect(await screen.findByText('Cafe')).toBeVisible()
  expect(api.save).toHaveBeenLastCalledWith({ ids: ['second'], reviewed: false })
})
it('keeps the same card after a failed write', async () => {
  api.save.mockRejectedValueOnce(new Error('offline'))
  click('Mark as reviewed')
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.getByText('Market')).toBeVisible()
})
it('filters pending items and lets you revisit skips', () => {
  click('Review filters')
  fireEvent.click(screen.getByLabelText('Posted transactions only'))
  click('Save filters')
  expect(screen.getByText('1 left')).toBeVisible()
  click('Skip')
  click('Review skipped')
  expect(screen.getByText('Cafe')).toBeVisible()
})
it('corrects the category without marking the transaction', () => {
  click('Food')
  expect(api.category).toHaveBeenCalledWith({ ids: ['first'], categoryId: 'food' })
  expect(api.save).not.toHaveBeenCalled()
})
it('ignores vertical drags, skips left and reviews right', async () => {
  function swipe(x: number, y: number) {
    const el = screen.getByRole('article')
    el.setPointerCapture = vi.fn()
    const send = (type: string, dx: number, dy: number) =>
      fireEvent(
        el,
        Object.assign(new MouseEvent(type, { bubbles: true, clientX: 150 + dx, clientY: 200 + dy }), {
          isPrimary: true,
          pointerId: 1,
        }),
      )
    send('pointerdown', 0, 0)
    send('pointermove', x, y)
    send('pointerup', x, y)
  }
  swipe(90, 180)
  expect(screen.getByText('Market')).toBeVisible()
  swipe(-95, 4)
  expect(screen.getByText('Cafe')).toBeVisible()
  swipe(90, 2)
  expect(await screen.findByText('End of this round')).toBeVisible()
  expect(api.save).toHaveBeenCalledExactlyOnceWith({ ids: ['second'], reviewed: true })
})

it('sets a flag on the visible transaction without reviewing', () => {
  click('Flag')
  click('red flag')
  expect(api.flag).toHaveBeenCalledWith('first', 'RED', null)
  expect(api.save).not.toHaveBeenCalled()
})
it('adds tags on the card', () => {
  click('Add tags')
  fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'Travel' } })
  click('Add')
  expect(api.tag).toHaveBeenCalledWith('first', 'Travel', expect.any(String))
})
it('toggles report exclusion without modifying totals', () => {
  click('Reports')
  expect(api.reports).toHaveBeenCalledWith('first', true)
  expect(api.totals).not.toHaveBeenCalled()
})
it('toggles totals directly', () => {
  click('Totals')
  expect(api.totals).toHaveBeenCalledWith('first', true)
})
