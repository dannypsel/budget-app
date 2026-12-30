import { TooltipProvider } from '@/components/ui/tooltip'
import { Documents } from '@/lib/documents'
vi.mock('@/lib/documents', async (original) => ({
  ...await original<typeof import('@/lib/documents')>(),
  useDocuments: () => testDocuments,
}))
vi.mock('@/components/finance/TransactionDialogProvider', () => ({
  TransactionDialogProvider: ({children}: {children: React.ReactNode}) => children,
}))
const openTxn = vi.fn()
vi.mock('@/components/finance/transactionDialog', () => ({useOpenTransaction: () => openTxn}))
let testDocuments: Documents
import userEvent from '@testing-library/user-event'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import PlanPage from './PlanPage'
vi.mock('@/data/hooks', () => ({
  useTransactionsRange: () => ({ data: [] }),
  useMonthBudgets: () => ({ data: [] }),
  useAccountsWithBalance: () => ({
    data: [
      { name: 'Checking', id: 'a', type: 'depository', currentBalance: 500, bankBalance: 500 },
    ],
  }),
  useCategories: () => ({ data: [] }),
  useRecurringSeries: () => ({ data: [] }),
  useTransactionsMonthAll: () => ({
    data: [
      {
        amount: 40,
        account_id: 'a',
        id: 'purchase',
        categories: { name: 'Groceries' },
        effective_date: '2026-03-15',
      },
    ],
  }),
}))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'fixture' } }) }))
vi.mock('@/lib/reviewPrefs', () => ({
  useReviewPrefs: () => [{ plan: [], bills: [], refunds: [] }],
}))
const storage = 'plan'
const open = (view: string) =>
  render(
    <MemoryRouter initialEntries={['/spending-plan?view=' + view]}>
      <TooltipProvider><PlanPage /></TooltipProvider>
    </MemoryRouter>,
  )
beforeEach(() => {
  testDocuments = new Documents([], async () => {}, () => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
})
function addGroceries() {
  fireEvent.click(screen.getByText('＋ Expense'))
  fireEvent.change(screen.getByLabelText('Person or category'), { target: { value: 'Groceries' } })
  fireEvent.change(screen.getByLabelText('Monthly target'), { target: { value: '40' } })
  fireEvent.click(screen.getByRole('button', { name: 'Set target' }))
}
it('hides suggestions and keeps manual targets behind Add expense', () => {
  open('planned')
  expect(testDocuments.getItem(storage)).toBeNull()
  expect(screen.queryByText(/Suggested targets|Use target/)).toBeNull()
  expect(screen.queryByLabelText('Monthly target')).toBeNull()
  addGroceries()
  expect(screen.getByRole('button', { name: 'Expense options for Groceries' })).toBeEnabled()
  expect(Object.values(JSON.parse(testDocuments.getItem(storage)!).months)).toMatchObject([
    { people: { Groceries: 4000 } },
  ])
})

it('records a plain income deposit and leaves inactive records intact', () => {
  const goals = [{ id: 'a', target: 10000, changes: {} }]
  const dormant = { kind: 'Refund', id: 'refund' }
  testDocuments.setItem(
    storage,
    JSON.stringify({ goals, series: [dormant], months: {}, exceptions: {} }),
  )
  open('deposits')
  fireEvent.click(screen.getByRole('button', { name: /＋ Income/ }))
  expect(screen.queryByText(/gross pay|deductions|taxes|refund|payroll/i)).toBeNull()
  fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Job' } })
  fireEvent.input(screen.getByLabelText('Deposit amount'), { target: { value: '500' } })
  fireEvent.click(screen.getByText('Add to calendar'))
  const stored = JSON.parse(testDocuments.getItem(storage)!)
  expect(stored.goals).toEqual(goals)
  expect(stored.series[0]).toEqual(dormant)
  expect(stored.series[1]).toMatchObject({ kind: 'Payroll', gross: 50000, deductions: 0 })
  expect(screen.getAllByText('Job').length).toBeGreaterThan(0)
})
it.each(['cash', 'goals', 'payroll'])('does not expose dormant views via %s', (view) => {
  open(view)
  expect(screen.getByText(/Left this month/)).toBeInTheDocument()
  expect(screen.queryByText(/cash flow|goals|gross pay|payroll|refund/i)).toBeNull()
})

it('releases a saved target, restores it and confirms a single-month deletion', async () => {
  const user = userEvent.setup()
  open('planned')
  addGroceries()
  const menu = () =>
    user.click(screen.getByRole('button', { name: 'Expense options for Groceries' }))
  await menu()
  await user.click(screen.getByText("Edit this month's expense"))
  const amount = screen.getByLabelText('Target amount this month')
  fireEvent.change(amount, { target: { value: '90' } })
  await user.click(screen.getByText('Update'))
  await menu()
  await user.click(screen.getByText('Release unspent funds'))
  expect(screen.getByText('Released')).toBeInTheDocument()
  await menu()
  await user.click(screen.getByText('Restore unspent funds'))
  await menu()
  await user.click(screen.getByText("Delete this month's expense"))
  await user.click(screen.getByText('Delete'))
  expect(screen.queryByRole('button', { name: 'Expense options for Groceries' })).toBeNull()
})

it('substitutes a signed rollover adjustment for deletion and prevents releasing rollover', async () => {
  const user = userEvent.setup()
  open('planned')
  addGroceries()
  const menu = () =>
    user.click(screen.getByRole('button', { name: 'Expense options for Groceries' }))
  await menu()
  await user.click(screen.getByText('Edit expense series'))
  await user.click(screen.getByLabelText(/Roll remaining balance/))
  await user.click(screen.getByText('Update'))
  await menu()
  expect(screen.queryByText("Delete this month's expense")).toBeNull()
  expect(screen.getByText('Release unspent funds')).toHaveAttribute('aria-disabled', 'true')
  await user.click(screen.getByText('Change rollover amount'))
  fireEvent.change(screen.getByLabelText('Rollover amount'), { target: { value: '-5' } })
  await user.click(screen.getByText('Update'))
  for (const view of ['List', 'Card']) {
    await user.click(screen.getByRole('button', { name: view }))
    expect(screen.getByText('Monthly target $40.00')).toBeVisible()
    expect(screen.getByText('Rollover -$5.00')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /Rollover on for Groceries/ }))
    expect(screen.getByLabelText(/Roll remaining balance/)).toBeChecked()
    await user.click(screen.getByText('Cancel'))
  }
  await user.click(screen.getByRole('button', { name: /Rollover on for Groceries/ }))
  await user.click(screen.getByLabelText(/Roll remaining balance/))
  await user.click(screen.getByText('Update'))
  expect(screen.getByRole('button', { name: /Rollover off for Groceries/ })).toBeVisible()
  expect(screen.queryByText('Rollover -$5.00')).toBeNull()
})

it('opens reminder controls, links a bank transaction and dismisses only an unmatched occurrence', async () => {
  const user = userEvent.setup()
  testDocuments.setItem(
    storage,
    JSON.stringify({
      months: {},
      goals: [],
      exceptions: {},
      series: [
        {
          id: 'r',
          name: 'Food order',
          account: 'a',
          kind: 'Bill',
          frequency: 'Monthly',
          date: '2026-03-15',
          gross: 4000,
          deductions: 0,
          category: 'Groceries',
        },
      ],
    }),
  )
  open('calendar&month=2026-03')
  const menu = () => user.click(screen.getByRole('button', { name: /Options for Food order/ }))
  await menu()
  await user.click(screen.getByText('Exclude from Reports'))
  await menu()
  await user.click(screen.getByText('Dismiss reminder'))
  expect(JSON.parse(testDocuments.getItem(storage)!).exceptions['r@2026-03-15']).toMatchObject({
    excludeReports: true,
    skip: true,
  })
  await menu()
  await user.click(screen.getByText('Restore reminder'))
  await menu()
  await user.click(screen.getByText('Link to transaction'))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(dialog.querySelector('select')!, { target: { value: 'purchase' } })
  await user.click(screen.getByText('Done'))
  expect(JSON.parse(testDocuments.getItem(storage)!).exceptions['r@2026-03-15']).toMatchObject({
    link: 'purchase',
  })
  await menu()
  expect(screen.getByText('Dismiss reminder')).toHaveAttribute('aria-disabled', 'true')
  await user.click(screen.getByText('Unlink transaction'))
  expect(JSON.parse(testDocuments.getItem(storage)!).exceptions['r@2026-03-15'].link).toBeUndefined()
})

it('opens the register one-time handoff with the original amount and account', async () => {
  const user = userEvent.setup()
  open('calendar&month=2026-03&transaction=purchase&action=one-time')
  await user.click(screen.getByText('Create one-time reminder'))
  expect(screen.getByLabelText('Repeat')).toHaveValue('Once')
  expect(screen.getByLabelText('Account')).toBeDisabled()
  expect(screen.getByLabelText('Amount')).toHaveValue(40)
})

it('separates excess from other spending and opens the underlying target', async () => {
  const user = userEvent.setup()
  open('planned')
  addGroceries()
  await user.click(screen.getByRole('button', { name: 'Expense options for Groceries' }))
  await user.click(screen.getByText("Edit this month's expense"))
  fireEvent.change(screen.getByLabelText('Target amount this month'), {target:{value:'25'}})
  await user.click(screen.getByText('Update'))
  expect(screen.getByRole('heading', {name:/Planned Spend.*25/})).toBeInTheDocument()
  expect(screen.getByRole('button', {name:/Other Spend.*0.00/})).toBeInTheDocument()
  await user.click(screen.getByRole('button', {name:/Overspending.*15/}))
  await user.click(screen.getByRole('button', {name:/Groceries.*15.00 over/}))
  expect(screen.getByText('160%')).toBeInTheDocument()
  await user.click(screen.getByRole('button', {name:/Unknown.*Groceries/}))
  expect(openTxn).toHaveBeenCalledWith(expect.objectContaining({id:'purchase'}))
  await user.click(screen.getByText('Back to Overspending'))
  await user.click(screen.getByRole('button', {name:/Planned Spend/}))
  await user.click(screen.getByRole('button', {name:'View spending for Groceries'}))
  expect(screen.getByText('Back to Planned Spend')).toBeInTheDocument()
})
