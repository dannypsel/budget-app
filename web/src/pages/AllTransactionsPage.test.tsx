import { Documents } from '@/lib/documents'
vi.mock('@/lib/documents', async (original) => ({
  ...await original<typeof import('@/lib/documents')>(),
  useDocuments: () => testDocuments,
}))
let testDocuments: Documents
// Search on the Transactions page: an active query swaps the day-grouped month list
// for server-side results (useTransactionSearch), hides the month nav, and clears back.
// The matching SQL itself is covered by the backend integration tests (section 11).

import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi, afterEach, beforeEach } from 'vitest'
import AllTransactionsPage from './AllTransactionsPage'
import { makeTxn, makeCategory } from '@/test/factories'

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'register-test' } }) }))
import { registerEdit } from '@/data/register'
vi.mock('@/data/register', async original => ({
  ...await original<typeof import('@/data/register')>(),
  registerEdit: vi.fn(),
}))
vi.mock('@/data/transactions', () => ({
  uncategorizedSameMerchant: vi.fn().mockResolvedValue([]),
  SEARCH_LIMIT: 200,
}))

const monthTxn = makeTxn({ id: 'txn-month', merchant_name: 'Month Coffee' })
const hitTxn = makeTxn({
  id: 'txn-hit',
  merchant_name: 'Search Hit',
  category_id: 'cat-1',
  categories: makeCategory(),
})
const rangeTxns = [
  makeTxn({ id: 'txn-big', merchant_name: 'Big Purchase', amount: 900 }),
  makeTxn({ id: 'txn-small', merchant_name: 'Small Purchase', amount: 12 }),
]

vi.mock('@/data/hooks', () => ({
  useTransactionsMonthAll: () => useQuery({queryKey:['sb','transactions','month'],initialData:[{...monthTxn}],queryFn:async()=>[{...monthTxn}] }),
  useSpendByCategory: () => ({ data: [] }),
  useUncategorized: () => ({ data: [] }),
  useCategories: () => ({ data: [] }),
  useAccounts: () => ({ data: [] }),
  useTags: () => ({ data: [] }),
  // Pulled in by the CategoryPickerDialog + TxnTagEditor it renders.
  useAccountsWithBalance: () => ({ data: [] }),
  useTransferGroupLegs: () => ({ data: null }),
  useToggleTransactionTag: () => ({ mutate: vi.fn() }),
  useUpsertTag: () => ({ mutateAsync: vi.fn() }),
  useSetCategory: () => ({ mutateAsync: vi.fn() }),
  // Pulled in by the per-row TransactionTagControls (need/want, fixed/variable).
  useSetTxnTags: () => ({ mutateAsync: vi.fn() }),
  useSetHidden: () => ({ mutateAsync: vi.fn() }),
  useSetReimbursement: () => ({ mutate: vi.fn() }),
  useSetExcludeFromTotals: () => ({ mutate: vi.fn() }),
  useUnlinkTransfer: () => ({ mutate: vi.fn(), isPending: false }),
  useSetExcludeFromReports: () => ({ mutate: vi.fn() }),
  useUpsertCategory: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useDeleteCategory: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useBulkCategorizeMerchant: () => ({ mutate: vi.fn() }),
  // Simplifi-parity additions: range presets, reviewed flag, bulk-by-ids, + New.
  useTransactionsRange: (_s: string, _e: string, opts?: { enabled?: boolean }) => ({
    data: opts?.enabled ? rangeTxns : [],
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useSetReviewed: () => ({ mutate: vi.fn() }),
  useBulkSetCategoryByIds: () => ({ mutate: vi.fn() }),
  useCreateManualTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSavedViews: () => ({ data: [] }),
  useCreateSavedView: () => ({ mutateAsync: vi.fn() }),
  useDeleteSavedView: () => ({ mutate: vi.fn() }),
  // Deterministic fake: empty results for "zzz", one hit for anything else.
  useTransactionSearch: (q: string) =>
    q.trim()
      ? { data: q.trim() === 'zzz' ? [] : [hitTxn], isPending: false }
      : { data: undefined, isPending: true },
  useRecurringSeries: () => ({ data: [], isLoading: false }),
  // Accounts panel + transaction details (Simplifi parity).
  useSeparateAccounts: () => ({ data: [] }),
  usePlaidItems: () => ({ data: [] }),
  useAddRule: () => ({ mutate: vi.fn(), isPending: false }),
  useSetRecurringStatus: () => ({ mutate: vi.fn() }),
}))

vi.mock('@/data/txnExtras', async (orig) => ({
  ...(await orig<typeof import('@/data/txnExtras')>()),
  fetchAttachments: vi.fn().mockResolvedValue([]),
  fetchAttachmentCounts: vi.fn().mockResolvedValue(new Map()),
}))

beforeEach(() => {
  testDocuments = new Documents([], async () => {}, () => {})
  monthTxn.exclude_from_totals=false
  monthTxn.exclude_from_reports=false
  vi.mocked(registerEdit).mockReset().mockImplementation(async(ids,patch)=>{
    if(ids.includes(monthTxn.id)) Object.assign(monthTxn,patch)
    return ids
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

async function openSearch() {
  await userEvent.click(screen.getByLabelText('Show search'))
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AllTransactionsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('an active query swaps the list to search results, and clearing restores the month', async () => {
  renderPage()
  expect(screen.getByText('Month Coffee')).toBeInTheDocument()

  await openSearch()
  await userEvent.type(screen.getByLabelText('Search transactions'), 'hit')
  // results appear once the 250ms debounce fires
  expect(await screen.findByText('Search Hit')).toBeInTheDocument()
  expect(screen.queryByText('Month Coffee')).not.toBeInTheDocument()

  await userEvent.click(screen.getByLabelText('Clear search'))
  expect(screen.getByText('Month Coffee')).toBeInTheDocument()
  expect(screen.queryByText('Search Hit')).not.toBeInTheDocument()
})

it('shows a designed no-matches state', async () => {
  renderPage()
  await openSearch()
  await userEvent.type(screen.getByLabelText('Search transactions'), 'zzz')
  expect(await screen.findByText('No matches for “zzz”.')).toBeInTheDocument()
})

it('search syntax filters client-side over the implied date window', async () => {
  renderPage()
  await openSearch()
  await userEvent.type(screen.getByLabelText('Search transactions'), 'amount>500')
  expect(await screen.findByText('Big Purchase')).toBeInTheDocument()
  expect(screen.queryByText('Small Purchase')).not.toBeInTheDocument()
  expect(screen.queryByText('Search Hit')).not.toBeInTheDocument()
})

it('documents the search syntax in the Shortcuts drawer', async () => {
  renderPage()
  await openSearch()
  await userEvent.click(screen.getByLabelText('Search syntax help'))
  expect(await screen.findByText('payee:walmart,target')).toBeInTheDocument()
  await userEvent.click(screen.getByText('is:pending'))
  expect(screen.getByLabelText('Search transactions')).toHaveValue('is:pending')
})

it('opens the transaction menu independently, excludes from each destination and uses the calendar routes', async () => {

  renderPage()
  const user = userEvent.setup()
  await user.click(screen.getByLabelText(/More actions for Month Coffee/))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('Create a rule from this transaction')).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  for (const [name, action] of [
    ['Mark as one-time bill', 'one-time'],
    ['Create new series', 'series'],
    ['Link to existing series', 'link'],
  ]) {
    expect(screen.getByRole('menuitem', { name })).toHaveAttribute(
      'href',
      '/spending-plan?view=calendar&transaction=txn-month&action=' + action + '&month=2026-06',
    )
  }
  const plan = screen.getByRole('menuitemcheckbox', { name: 'Spending Plan' })
  const reports = screen.getByRole('menuitemcheckbox', { name: 'Reports' })
  await user.click(plan)
  await waitFor(()=>expect(plan).toHaveAttribute('aria-checked', 'true'))
  expect(reports).toHaveAttribute('aria-checked', 'false')
  await user.click(reports)
  await user.click(plan)
  await waitFor(()=>expect(plan).toHaveAttribute('aria-checked','false'))
  expect(reports).toHaveAttribute('aria-checked','true')
  expect(vi.mocked(registerEdit).mock.calls).toEqual([
    [['txn-month'], {exclude_from_totals:true}],
    [['txn-month'], {exclude_from_reports:true}],
    [['txn-month'], {exclude_from_totals:false}],
  ])
  await user.click(screen.getByText('Edit transaction'))
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
})

it('shows import and export from the toolbar menu', async () => {
  renderPage()
  await userEvent.click(screen.getByLabelText('More actions'))
  expect(screen.getByRole('menuitem', { name: 'Import CSV' })).toBeEnabled()
  expect(screen.getByRole('menuitem', { name: 'Export CSV' })).toBeEnabled()
})

it('opens the existing payee rule form for a categorized search result and cancels without saving', async () => {
  renderPage()
  const user = userEvent.setup()
  await openSearch()
  await user.type(screen.getByLabelText('Search transactions'), 'hit')
  await user.click(await screen.findByLabelText(/More actions for Search Hit/))
  await user.click(screen.getByRole('menuitem', { name: 'Create a rule from this transaction' }))
  expect(screen.getByLabelText('Rule keyword')).toHaveValue('Search Hit')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
