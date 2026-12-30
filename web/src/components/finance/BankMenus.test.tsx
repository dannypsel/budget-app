import { describe, expect, it, vi } from 'vitest'
import { QueryClientProvider, QueryClient } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BankActions, AccountActions } from './BankMenus'
import type { PlaidItem, Account } from '@/types/domain'

const { single, rpc, save } = vi.hoisted(() => ({ single: vi.fn(), rpc: vi.fn(), save: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  supabase: { rpc, from: () => ({ select: () => ({ eq: () => ({ single }) }) }) },
}))
vi.mock('@/lib/reviewPrefs', () => ({
  useReviewPrefs: () => [{ closed: [], plan: [], reports: [] }, save],
}))

async function loginMenu() {
  const reconnect = vi.fn()
  const disconnect = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BankActions
        item={{ id: 'login-id' } as PlaidItem}
        label="Example Bank"
        reconnect={reconnect}
        disconnect={disconnect}
      />
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Login menu for Example Bank' }))
  return { reconnect, disconnect }
}

describe('bank menus', () => {
  it.each(['Add a new account', 'Reset connection'])(
    'routes %s through update mode',
    async (name) => {
      const { reconnect, disconnect } = await loginMenu()
      await userEvent.click(screen.getByRole('menuitem', { name }))
      if (name === 'Reset connection') {
        expect(reconnect).not.toHaveBeenCalled()
        await userEvent.click(screen.getByText('Continue to Plaid'))
      }
      expect(reconnect).toHaveBeenCalledOnce()
      expect(disconnect).not.toHaveBeenCalled()
    },
  )
  it('keeps unconfigured servers read only', async () => {
    single.mockResolvedValue({ error: { code: '42703' } })
    await loginMenu()
    await userEvent.click(screen.getByText('Manage updates'))
    expect(await screen.findByRole('status')).toHaveTextContent('No changes')
    expect(screen.getByText('Save updates')).toBeDisabled()
    expect(rpc).not.toHaveBeenCalled()
  })
  it('saves the cadence only for the selected login', async () => {
    single.mockResolvedValue({ data: { refresh_interval: 'daily' } })
    rpc.mockResolvedValue({ error: null })
    await loginMenu()
    await userEvent.click(screen.getByText('Manage updates'))
    await userEvent.click(await screen.findByText('Weekly'))
    await userEvent.click(screen.getByText('Save updates'))
    expect(rpc).toHaveBeenCalledWith('set_bank_refresh_interval', {
      bank_id: 'login-id',
      cadence: 'weekly',
    })
  })
  it('updates plan and report exclusions independently', async () => {
    render(
      <AccountActions
        account={{ id: 'card', name: 'Card', is_active: true } as Account}
        onRename={vi.fn()}
        onActive={vi.fn()}
        busy={false}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Account menu for Card' }))
    await userEvent.click(screen.getByText('Spending Plan'))
    await userEvent.click(screen.getByText('Reports'))
    await userEvent.click(screen.getByText('Mark as closed'))
    expect(save.mock.calls).toEqual([
      [{ plan: ['card'] }],
      [{ reports: ['card'] }],
      [{ closed: ['card'] }],
    ])
  })
})

it('allows an offline interval draft without calling the scheduler', async () => {
  single.mockResolvedValue({ error: { code: '42703' } })
  rpc.mockClear()
  await loginMenu()
  await userEvent.click(screen.getByText('Manage updates'))
  await screen.findByRole('status')
  await userEvent.click(screen.getByText('Monthly'))
  await userEvent.click(screen.getByText('Save draft'))
  expect(save).toHaveBeenCalledWith({ scheduleDrafts: { 'login-id': 'monthly' } })
  expect(rpc).not.toHaveBeenCalled()
})
it('edits only the local institution name', async () => {
  await loginMenu()
  await userEvent.click(screen.getByText('Edit institution'))
  const name = screen.getByLabelText('Name')
  await userEvent.clear(name)
  await userEvent.type(name, 'Personal bank')
  await userEvent.click(screen.getByText('Update'))
  expect(save).toHaveBeenCalledWith({ institutionNames: { 'login-id': 'Personal bank' } })
})
it('opts a specific card into pending-inclusive bank reporting', async () => {
  render(
    <AccountActions
      account={{ id: 'card', name: 'Card', type: 'credit', is_active: true } as Account}
      onRename={vi.fn()}
      onActive={vi.fn()}
      busy={false}
    />,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Account menu for Card' }))
  await userEvent.click(screen.getByText('Advanced options'))
  await userEvent.click(screen.getByText(/Yes · Use/))
  await userEvent.click(screen.getByText('Save preferences'))
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ bankIncludesPending: ['card'] }))
})
