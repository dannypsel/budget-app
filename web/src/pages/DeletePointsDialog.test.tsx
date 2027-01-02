import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { DeletePointsDialog } from './DeletePointsDialog'

const remove = vi.hoisted(() => vi.fn())
vi.mock('@/data/discretionary', () => ({ deleteRewardPoints: remove }))

function setup(empty = false) {
  remove.mockReset()
  const onClose = vi.fn()
  const onRemoved = vi.fn()
  const balances = empty ? [] : ['Daniel', 'Sara'].map(holder => ({
    holder, id: holder + '-id', program: 'Miles', balance: 200, last_updated: null,
  }))
  render(<QueryClientProvider client={new QueryClient()}>
    <DeletePointsDialog program="Miles" balances={balances} onClose={onClose} onRemoved={onRemoved} />
  </QueryClientProvider>)
  return { user: userEvent.setup(), onClose, onRemoved }
}

it('only deletes the selected holder and keeps the program', async () => {
  const { user, onClose, onRemoved } = setup()
  await user.click(screen.getByRole('checkbox', { name: /Sara/ }))
  await user.click(screen.getByRole('button', { name: 'Delete balance' }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(remove).toHaveBeenCalledWith('Miles', ['Daniel-id'])
  expect(onRemoved).not.toHaveBeenCalled()
})

it('keeps balances on cancellation', async () => {
  const { user, onClose } = setup()
  await user.click(screen.getByText('Cancel'))
  expect(remove).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalled()
})

it('explains how to add an empty program back without deleting balances', async () => {
  const { user, onRemoved } = setup(true)
  expect(screen.getByRole('heading', { name: 'Remove Miles from the list?' })).toBeVisible()
  expect(screen.getByText(/No balances will be deleted.*\+ Program/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Remove program' }))
  await waitFor(() => expect(onRemoved).toHaveBeenCalled())
  expect(remove).not.toHaveBeenCalled()
})

it('keeps the dialog open on failure and allows retry', async () => {
  const { user, onClose, onRemoved } = setup()
  remove.mockRejectedValueOnce(new Error('offline'))
  await user.click(screen.getByText('Delete 2 balances'))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(onClose).not.toHaveBeenCalled()
  await user.click(screen.getByText('Delete 2 balances'))
  await waitFor(() => expect(onRemoved).toHaveBeenCalled())
})
