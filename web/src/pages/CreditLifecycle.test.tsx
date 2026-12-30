import { it, vi, expect } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ChurningPage from './ChurningPage'
import { toISODate } from '@/lib/dates'
const closed = vi.hoisted(() => [] as string[])
vi.mock('@/lib/reviewPrefs', () => ({ useReviewPrefs: () => [{ closed }] }))
const update = vi.hoisted(() => vi.fn())
vi.mock('@/data/hooks', async () => {
  const { useState } = await import('react')
  const card = {
    id: 'card',
    card_name: 'Amex Business Gold',
    owner_name: 'Alex',
    opened_date: '2025-01-01',
    last4: '1004',
    account_id: 'feed',
  }
  return {
    sbKeys: { allChurnCredits: ['sb', 'churning', 'credits', 'all'] },
    useChurnCards: () => ({ data: [card], isSuccess: true }),
    useCardAccounts: () => ({
      data: [
        {
          id: 'plain',
          name: 'Hilton Honors Card',
          plaid_item_id: 'bank',
          is_active: true,
          firstPosted: '2020-01-01',
        },
        { id: 'feed', mask: '1004', plaid_item_id: 'login', is_active: true },
      ],
      isSuccess: true,
    }),
    useAllChurnBonuses: () => {
      const [status, setStatus] = useState('in_progress')
      update.mockImplementation(async ({ patch }) => setStatus(patch.status))
      return {
        data: [
          {
            id: 'bonus',
            card_id: 'card',
            description: 'Welcome',
            spend_by_date: '2099-12-31',
            spend_required: 10,
            status,
          },
        ],
        isSuccess: true,
      }
    },
    useUpdateChurnBonus: () => ({ mutateAsync: update }),
    useUpdateChurnCredit: () => ({ mutateAsync: vi.fn() }),
    useCreateChurnCredit: () => ({ mutateAsync: vi.fn() }),
  }
})
vi.mock('@/lib/documents', () => ({
  useDocuments: () => ({
    getItem: (key: string) =>
      key === 'churnPreferences' ? JSON.stringify({ owner: 'Alex' }) : null,
  }),
}))
vi.mock('@/data/discretionary', () => ({ fetchRewardPoints: async () => [] }))
vi.mock('./RewardsPage', () => ({ PointDialog: () => null }))
vi.mock('@/components/reports/ChurningReport', () => ({ ChurningMoneyCard: () => null }))
vi.mock('@/data/churning', () => ({
  benefitPostings: async () => [],
  fetchAllChurnCredits: async () => [],
  cardActivity: async () => [
    {
      id: 'credit',
      date: toISODate(new Date()),
      amount: -20,
      account_id: 'feed',
      description: 'FLEXIBLE BUSINESS CREDIT',
    },
  ],
}))
it('retains the bank credit in the ledger after the signup bonus moves to Past cards', async () => {
  const user = userEvent.setup()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChurningPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByText('+$20')
  await user.click(screen.getByRole('button', { name: 'Confirm bonus received' }))
  await waitFor(() => expect(screen.queryByText('Confirm bonus received')).toBeNull())
  expect(screen.getByText(/Past cards \(1\)/)).toBeInTheDocument()
  expect(await screen.findByText('+$20')).toBeVisible()
  expect(update).toHaveBeenCalledWith({ id: 'bonus', patch: { status: 'completed' } })
})
it('keeps hidden trackers, skips empty products, archives closed cards and resumes on reopen', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChurningPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(page())
  await screen.findByText('+$20')
  expect(screen.queryByRole('option', { name: /Hilton Honors/ })).toBeNull()
  closed.push('feed')
  try {
    view.rerender(page())
    expect(screen.queryByText('+$20')).toBeNull()
    expect(screen.queryByText('Confirm bonus received')).toBeNull()
    expect(screen.getByText('Closed')).toBeInTheDocument()
    expect(screen.getByText(/Past cards \(1\)/)).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Card product' })).toBeNull()
  } finally {
    closed.length = 0
  }
  view.rerender(page())
  expect(await screen.findByText('+$20')).toBeVisible()
  expect(screen.getByText('Confirm bonus received')).toBeVisible()
})
it('separates spend met from receipt and moves the card back after a qualifying refund', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  update.mockClear()
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChurningPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByText('+$20')
  const purchase = {
    id: 'purchase',
    account_id: 'feed',
    amount: 11,
    pending: true,
    effective_date: toISODate(new Date()),
    date: toISODate(new Date()),
    description: 'Shop',
  }
  const queryKey = ['sb', 'transactions', 'churning']
  client.setQueriesData({ queryKey }, [purchase])
  expect(await screen.findByText('Spend met (1)')).toBeVisible()
  expect(screen.getByText('0 active')).toBeVisible()
  expect(screen.getByText('1004')).toHaveClass('sub-gold')
  expect(screen.getByText('Deadlines (0)')).toBeInTheDocument()
  client.setQueriesData({ queryKey }, [
    purchase,
    { ...purchase, id: 'refund', amount: -1.01, pending: false },
  ])
  await waitFor(() => expect(screen.queryByText('Spend met (1)')).toBeNull())
  expect(screen.getByText('1 active')).toBeVisible()
  expect(screen.getByText('$0.01')).toBeVisible()
  expect(update).not.toHaveBeenCalled()
})
it('starts each visit in Household even with a saved cardholder', async () => {
  const user = userEvent.setup()
  const open = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ChurningPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  const first = open()
  const household = () => screen.findByRole('button', { name: 'Household' })
  expect(await household()).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', { name: 'Alex' }))
  expect(await household()).toHaveAttribute('aria-pressed', 'false')
  first.unmount()
  open()
  expect(await household()).toHaveAttribute('aria-pressed', 'true')
})
