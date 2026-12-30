import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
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
  useCreateChurnCard: () => ({}),
  useUpdateChurnCard: () => ({ mutateAsync: save }),
}))

describe('card account identity', () => {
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
    expect(save).toHaveBeenCalledWith({ id: 'first', patch: expect.objectContaining({ account_id: null, last4: '1007' }) })
  })
})
