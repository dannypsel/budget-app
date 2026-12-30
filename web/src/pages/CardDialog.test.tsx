import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CardDialog } from './ChurningPage'
import type { ChurnCard } from '@/types/domain'

const save = vi.hoisted(() => vi.fn())
vi.mock('@/data/hooks', () => ({
  useCardAccounts: () => ({ data: [
    { id: 'older', name: 'Aspire', mask: '1007', plaid_item_id: 'login', is_active: false, firstPosted: '2025-10-19' },
    { id: 'newer', name: 'Aspire', mask: '1000', plaid_item_id: 'login', is_active: true, firstPosted: '2026-01-14' },
    { id: 'taken', name: 'Aspire', mask: '1000', plaid_item_id: 'other', is_active: true },
  ] }),
  useChurnCards: () => ({ data: [{ id: 'other', account_id: 'taken', card_name: 'Other owner' }] }),
  useChurnBonuses: () => ({ data: [] }),
  useSaveCardSetup: () => ({ mutateAsync: save }),
}))

describe('card account identity', () => {
  it('saves a new manual account and bonus together and rejects reversed dates', async () => {
    const user = userEvent.setup()
    render(<CardDialog open onOpenChange={vi.fn()} card={null} />)
    await user.type(screen.getByLabelText(/Card name/), 'Example')
    await user.click(screen.getByText('Enable manual transaction tracking'))
    expect(screen.getByLabelText(/Linked account/)).toBeDisabled()
    await user.click(screen.getByText('Add signup bonus tracker'))
    fireEvent.change(screen.getByLabelText('Opened date'), { target: { value: '2026-12-07' } })
    await user.type(screen.getByLabelText(/Spend required/), '4000')
    fireEvent.change(screen.getByLabelText(/Spend by/), { target: { value: '2026-03-07' } })
    expect(screen.getByRole('button', { name: 'Add card' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Spend by/), { target: { value: '2027-03-07' } })
    await user.click(screen.getByRole('button', { name: 'Add card' }))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      target: null, manual: true,
      offer: expect.objectContaining({ id: null, spend_required: 4000, spend_by_date: '2027-03-07' }),
    }))
  })

  it('distinguishes same-name feeds, rejects pre-opening activity and protects claimed accounts', async () => {
    const user = userEvent.setup()
    render(<CardDialog open onOpenChange={vi.fn()} card={{
      id: 'second', card_name: 'Aspire #2', opened_date: '2026-01-07',
    } as ChurnCard} />)
    const select = screen.getByLabelText(/Linked account/)
    expect(screen.getByRole('option', { name: /Other owner/ })).toBeDisabled()
    await user.selectOptions(select, 'older')
    expect(screen.getByRole('alert')).toHaveTextContent('2025-10-19')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.selectOptions(select, 'newer')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    await user.type(screen.getByLabelText('Last 5'), '21007')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('keeps a hidden link visible and persists an explicit unlink', async () => {
    const user = userEvent.setup()
    render(<CardDialog open onOpenChange={vi.fn()} card={{
      id: 'first', card_name: 'Aspire', account_id: 'older', opened_date: '2025-10-04', last4: '1007',
    } as ChurnCard} />)
    const select = screen.getByLabelText(/Linked account/)
    expect(select).toHaveDisplayValue(/1007.*Hidden/)
    await user.selectOptions(select, '')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ target: 'first', fields: expect.objectContaining({ account_id: null, last4: '1007' }) }))
  })
})
