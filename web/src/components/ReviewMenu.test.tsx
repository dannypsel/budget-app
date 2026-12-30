import { Documents } from '@/lib/documents'
vi.mock('@/lib/documents', async (original) => ({
  ...await original<typeof import('@/lib/documents')>(),
  useDocuments: () => testDocuments,
}))
let testDocuments: Documents
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render, screen, renderHook, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import NotificationBell from './NotificationBell'
import { Watchlists, Notifications } from './ReviewTools'
import ReviewPage from '@/pages/ReviewPage'
import type { Transaction } from '@/types/domain'
import { toISODate } from '@/lib/dates'
import { watch } from '@/lib/ledger'
import { useThresholdAlerts, plannedBills } from '@/lib/thresholdAlerts'
import type { Prefs } from '@/lib/reviewPrefs'

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'tester' } }) }))
vi.mock('@/data/hooks', () => ({
  useMarkAllNotificationsRead: () => ({}),
  useMarkNotificationRead: () => ({}),
  useNotifications: () => ({ data: [] }),
  useUnreadNotificationCount: () => 0,
  useCategories: () => ({
    data: [
      { id: 'c', name: 'Produce' },
      { id: 'd', name: 'Dining' },
    ],
  }),
  useAccountsWithBalance: () => ({
    data: [{ id: 'a', name: 'Checking', currentBalance: 15, type: 'depository', currency: 'USD' }],
    isSuccess: true,
  }),
  useTransactionsMonth: () => ({ data: [], isSuccess: true }),
  useTransactionsRange: () => ({ data: [] }),
  useTransactionsByAccount: () => ({ data: rows, isSuccess: true }),
}))
const today = toISODate(new Date())
const rows = [
  {
    id: 'test1',
    date: today,
    effective_date: today,
    category_id: 'c',
    categories: { id: 'c', name: 'Produce' },
    amount: 8,
    merchant_name: 'Farm',
  },
  {
    id: 'test2',
    date: today,
    effective_date: today,
    category_id: 'd',
    categories: { id: 'd', name: 'Dining' },
    amount: 12,
    merchant_name: 'Bistro',
    pending: true,
  },
] as Transaction[]
const key = 'review'
const prefs = () => JSON.parse(testDocuments.getItem(key) ?? '{}')
beforeEach(() => {
  testDocuments = new Documents([], async () => {}, () => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('tracks both suggested categories, edits a saved card, sorts the list and confirms deletion', async () => {
  const user = userEvent.setup()
  render(<Watchlists rows={rows} today={today} />)
  await user.click(screen.getByText('Track all suggestions'))
  expect(prefs().watches).toEqual(['Dining', 'Produce'])
  await user.click(screen.getByLabelText('Produce options'))
  await user.click(screen.getByRole('menuitem', { name: 'Edit' }))
  const name = screen.getByLabelText('Name')
  await user.clear(name)
  await user.type(name, 'Food')
  await user.click(screen.getByRole('checkbox', { name: 'Dining' }))
  await user.selectOptions(screen.getByLabelText('Target amount'), 'true')
  await user.type(screen.getByLabelText('Monthly target'), '50')
  await user.click(screen.getByText('Save changes'))
  expect(prefs().watchRules[1]).toMatchObject({ name: 'Food', values: ['c', 'd'], target: 50 })
  expect(screen.getByText('$30.00 remaining')).toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Sort watchlists'), 'Yearly total (high to low)')
  expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Food')
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  for (const expected of [2, 1]) {
    await user.click(screen.getByLabelText('Food options'))
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(prefs().watches).toHaveLength(expected)
  }
})
it('uses posting dates, saves, excludes pending, resets and reopens a statement check', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <ReviewPage section="Statements" />
    </MemoryRouter>,
  )
  await user.type(screen.getByLabelText('Opening balance'), '100')
  await user.type(screen.getByLabelText('Statement closing balance'), '92')
  expect(screen.getByText(/Balanced ·/)).toBeInTheDocument()
  await user.click(screen.getByText('Save check'))
  expect(prefs().statements[0]).toMatchObject({ account: 'a', count: 1, balance: 92 })
  for (const name of [
    'Uncheck all posted entries',
    'Check all posted entries',
    'Reset check',
    'Statement history (1)',
  ]) {
    await user.click(screen.getByLabelText('Statement actions'))
    await user.click(screen.getByRole('menuitem', { name }))
    if (name.startsWith('Uncheck')) expect(screen.getByText(/Difference ·/)).toBeInTheDocument()
  }
  await user.click(screen.getByRole('button', { name: 'Reopen' }))
  expect(screen.getByText(/Balanced ·/)).toBeInTheDocument()
})
it('filters watch cards by category id, period, posted status and tag', () => {
  const rule = { name: 'All', by: 'Category' as const, values: ['c', 'd'], postedOnly: true }
  expect(watch(rows, 'All', today, rule).current).toBe(8)
  expect(watch(rows, 'All', today, { ...rule, end: '2000-01-01' }).hits).toHaveLength(0)
  expect(watch(rows, 'All', today, { ...rule, by: 'Tag' }).hits).toHaveLength(0)
})
it('does not request permission on mount and honors denial and clearing', async () => {
  const user = userEvent.setup()
  const requestPermission = vi.fn(() => Promise.resolve('denied'))
  vi.stubGlobal('Notification', { permission: 'default', requestPermission })
  testDocuments.setItem(key, JSON.stringify({ low: '45' }))
  render(<Notifications />)
  expect(requestPermission).not.toHaveBeenCalled()
  await user.click(screen.getByLabelText('Low account balance options'))
  await user.click(screen.getByText('Enable browser notifications'))
  expect(requestPermission).toHaveBeenCalledOnce()
  expect(screen.getByRole('status')).toHaveTextContent('blocked')
  await user.click(screen.getByLabelText('Low account balance options'))
  await user.click(screen.getByText('Clear threshold'))
  expect(prefs().low).toBe('')
})
it('sends a single private notification per active threshold and persists reads', () => {
  const send = vi.fn()
  class Alert {
    static permission = 'granted'
    constructor(...args: unknown[]) {
      send(...args)
    }
  }
  vi.stubGlobal('Notification', Alert)
  testDocuments.setItem(
    key,
    JSON.stringify({ browserRules: ['low'], low: '30', discreetAlerts: true }),
  )
  const { result, rerender } = renderHook(useThresholdAlerts)
  expect(result.current.unread).toHaveLength(1)
  expect(result.current.warnings[0].label).not.toContain('Checking')
  act(() => result.current.mark())
  rerender()
  expect(send).toHaveBeenCalledOnce()
  expect(JSON.stringify(send.mock.calls)).not.toContain('Checking')
  expect(result.current.unread).toHaveLength(0)
})
it('derives upcoming reminders only for eligible scheduled bills', () => {
  const series = ['Bill', 'Bill', 'Payroll', 'Subscription'].map((kind, i) => ({
    kind,
    id: String(i),
    frequency: 'Once',
    account: 'a',
    name: 'Invoice ' + i,
    gross: 2000,
    deductions: 0,
    date: today,
  }))
  const plan = JSON.stringify({
    series,
    exceptions: { ['0@' + today]: { skip: true }, ['1@' + today]: { link: 'tx' } },
  })
  expect(
    plannedBills(plan, today, { due: '5', closed: [] } as unknown as Prefs).map((x) => x.name),
  ).toEqual(['Invoice 3'])
})
it('opens a new watchlist, validates time limits and records a category selection', async () => {
  const user = userEvent.setup()
  render(<Watchlists rows={rows} today={today} />)
  await user.click(screen.getByRole('button', { name: 'New Watchlist' }))
  await user.click(screen.getByRole('checkbox', { name: 'Produce' }))
  await user.click(screen.getByRole('checkbox', { name: 'Set time range' }))
  await user.click(screen.getByRole('button', { name: 'Add watchlist' }))
  expect(screen.getByRole('alert')).toHaveTextContent('valid time range')
  await user.type(screen.getByLabelText('Start date'), today)
  await user.click(screen.getByRole('button', { name: 'Add watchlist' }))
  expect(prefs().watchRules[0]).toMatchObject({ name: 'Produce', values: ['c'], start: today })
})
it('reads local alerts from the bell independently of backend reminders', async () => {
  const user = userEvent.setup()
  testDocuments.setItem(key, JSON.stringify({ low: '20', high: '0', discreetAlerts: true }))
  render(
    <MemoryRouter>
      <NotificationBell />
    </MemoryRouter>,
  )
  await user.click(screen.getByLabelText('Notifications, 2 unread'))
  expect(screen.getByText('A deposit account is below your minimum.')).toBeInTheDocument()
  await user.click(screen.getAllByText('Mark read')[0])
  expect(prefs().seen).toHaveLength(1)
  await user.click(screen.getByText('Mark all read'))
  expect(prefs().seen).toHaveLength(2)
  expect(screen.getByText('Notification settings')).toHaveAttribute(
    'href',
    '/settings?section=notifications',
  )
})

it('keeps both starter cards when adding a custom watchlist, reloading and tracking all', async () => {
  const user = userEvent.setup()
  const food = rows.map((t,i) => ({
    ...t, categories: { ...t.categories!, name: i ? 'Dining & Drinks' : 'Groceries' },
  }))
  const view = render(<Watchlists rows={food} today={today} />)
  await user.click(screen.getByRole('button', { name: 'New Watchlist' }))
  await user.type(screen.getByLabelText('Name'), 'Coffee')
  await user.selectOptions(screen.getByLabelText('Watch by'), 'Keyword')
  await user.type(screen.getByLabelText('Watch term'), 'espresso')
  await user.click(screen.getByRole('button', { name: 'Add watchlist' }))
  for (const name of ['Coffee','Dining & Drinks','Groceries'])
    expect(screen.getByRole('heading', { name })).toBeInTheDocument()
  view.unmount()
  render(<Watchlists rows={[]} today={today} />)
  await user.click(screen.getByText('Track all suggestions'))
  expect(prefs().watchRules).toMatchObject([
    {name:'Coffee', by:'Keyword', values:['espresso']},
    {name:'Groceries', by:'Category', values:['c']},
    {name:'Dining & Drinks', by:'Category', values:['d']},
  ])
})

it('restores hidden suggestions alongside legacy watches without duplicates or resurrecting deletions', async () => {
  const user = userEvent.setup()
  testDocuments.setItem(key, JSON.stringify({ watches: ['dining', 'Books'] }))
  render(<Watchlists rows={rows} today={today} />)
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(3)
  await user.click(screen.getByText('+ Track'))
  expect(prefs().watches).toEqual(['dining','Books','Produce'])
  vi.spyOn(window,'confirm').mockReturnValue(true)
  await user.click(screen.getByLabelText('Produce options'))
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
  expect(screen.queryByText('Produce')).not.toBeInTheDocument()
  expect(prefs().watches).toEqual(['dining','Books'])
})

it('renames a suggestion without losing the other and remembers an explicit dismissal', async () => {
  const user = userEvent.setup()
  const view = render(<Watchlists rows={rows} today={today} />)
  await user.click(screen.getByLabelText('Produce options'))
  await user.click(screen.getByRole('menuitem', { name: 'Edit' }))
  await user.clear(screen.getByLabelText('Name'))
  await user.type(screen.getByLabelText('Name'), 'Fruit')
  await user.click(screen.getByText('Save changes'))
  expect(prefs().watches).toEqual(['Fruit'])
  expect(prefs().watchRules[0]).toMatchObject({ name: 'Fruit', values: ['c'] })
  await user.click(screen.getByLabelText('Dining options'))
  await user.click(screen.getByRole('menuitem', { name: 'Dismiss suggestion' }))
  view.unmount()
  render(<Watchlists rows={rows} today={today} />)
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1)
  expect(screen.getByRole('heading', { name: 'Fruit' })).toBeInTheDocument()
})
