import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SignupOffer } from './SignupOffer'
import type { Feed } from '@/lib/subTrackers'
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), bonus: vi.fn() }))
vi.mock('@/data/hooks', () => ({
  useCreateChurnCard: () => ({ mutateAsync: mocks.create }),
  useUpdateChurnCard: () => ({ mutateAsync: mocks.update }),
  useCreateChurnBonus: () => ({ mutateAsync: mocks.bonus }),
}))
it('keeps the selected feed, validates the opening date, and retries a failed offer without duplicating cards', async () => {
  const close = vi.fn()
  mocks.create.mockResolvedValue({ id: 'new-card' })
  mocks.bonus.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
  render(
    <SignupOffer
      close={close}
      feed={
        {
          id: 'separate-feed',
          mask: '1004',
          name: 'Business Gold',
          firstPosted: '2025-03-01',
        } as Feed
      }
    />,
  )
  const set = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  set('Cardholder', 'Test')
  set('Opening date', '2025-03-02')
  expect(screen.getByRole('alert')).toHaveTextContent('predates')
  set('Opening date', '2025-02-01')
  set('Signup offer', 'Test points')
  set('Required spend ($)', '2000')
  fireEvent.click(screen.getByText('+90 days'))
  expect(screen.getByLabelText('Spend by')).toHaveValue('2025-05-02')
  fireEvent.click(screen.getByText('Save tracker'))
  await screen.findByText('Card saved. Retry the offer.')
  fireEvent.click(screen.getByText('Save tracker'))
  await waitFor(() => expect(close).toHaveBeenCalled())
  expect(mocks.create).toHaveBeenCalledTimes(1)
  expect(mocks.create).toHaveBeenCalledWith(
    expect.objectContaining({ account_id: 'separate-feed', opened_date: '2025-02-01' }),
  )
  expect(mocks.bonus).toHaveBeenCalledWith(
    expect.objectContaining({
      card_id: 'new-card',
      spend_required: 2000,
      bonus_value: 'Test points',
      spend_by_date: '2025-05-02',
    }),
  )
})
