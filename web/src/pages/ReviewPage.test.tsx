import { Documents } from '@/lib/documents'
vi.mock('@/lib/documents', async (original) => ({
  ...await original<typeof import('@/lib/documents')>(),
  useDocuments: () => testDocuments,
}))
let testDocuments: Documents
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import ReviewPage from './ReviewPage'

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'review-test' } }) }))
vi.mock('@/data/hooks', () => ({
  useAccountsWithBalance: () => ({ data: [] }),
  useTransactionsRange: () => ({ data: [] }),
  useTransactionsByAccount: () => ({ data: [] }),
}))

const key = 'review'
beforeEach(() => {
  testDocuments = new Documents([], async () => {}, () => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it.each(['Refunds', 'Bill inbox', 'Recurring'])(
  'retired %s links fall back to statements without exposing inactive workflows',
  (tab) => {
    render(
      <MemoryRouter initialEntries={['/review?tab=' + encodeURIComponent(tab)]}>
        <ReviewPage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Statements' })).toBeInTheDocument()
    expect(screen.queryByText(/Refunds|Bill inbox|Recurring|Spaces & sharing/)).toBeNull()
  },
)

it('persists private alerts and pause while preserving previously saved tracking records', async () => {
  const legacy = { refunds: [{ id: 'test-refund' }], bills: [{ id: 'test-bill' }], low: '35' }
  testDocuments.setItem(key, JSON.stringify(legacy))
  render(
    <MemoryRouter initialEntries={['/review?tab=Alerts']}>
      <ReviewPage />
    </MemoryRouter>,
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('switch', { name: /Private alerts/ }))
  await user.click(screen.getByRole('switch', { name: /Pause all notifications/ }))
  expect(JSON.parse(testDocuments.getItem(key)!)).toMatchObject({
    ...legacy,
    discreetAlerts: true,
    alertsPaused: true,
  })
  expect(screen.queryByText(/Refunds|Bill inbox|Recurring|Spaces & sharing/)).toBeNull()
})
