import { beforeEach, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useDocuments } from '@/lib/documents'
import DocumentGate from './DocumentGate'
const from = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({ supabase: { from } }))
let rows: { name: string; revision: number; payload: unknown }[] = []
const insert = vi.fn(),
  update = vi.fn(),
  load = vi.fn(),
  single = vi.fn()
function Screen() {
  const docs = useDocuments()
  return (
    <button onClick={() => docs.setItem('plan', '{"edited":true}')}>
      Edit {docs.getItem('plan')}
    </button>
  )
}
function open() {
  return render(
    <DocumentGate user="alice">
      <Screen />
    </DocumentGate>,
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  rows = []
  load.mockImplementation(async () => ({ data: rows, error: null }))
  single.mockResolvedValue({ data: { revision: 1 }, error: null })
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: load,
    insert: insert.mockReturnThis(),
    update: update.mockReturnThis(),
    single,
  }
  from.mockReturnValue(query)
})
it('imports only selected old records and leaves the original intact', async () => {
  const user = userEvent.setup()
  const ledger = { months: {}, exceptions: {}, series: [], goals: [] }
  localStorage.setItem('pl-plan-v1:alice', JSON.stringify(ledger))
  localStorage.setItem('pl-review-v1:bob', '{}')
  localStorage.setItem('pocketlens.savedReports', '[]')
  open()
  await screen.findByText('Review earlier browser records')
  expect(screen.queryByText('review')).toBeNull()
  expect(insert).not.toHaveBeenCalled()
  await user.click(screen.getAllByText('Import to my account')[0])
  await waitFor(() =>
    expect(insert).toHaveBeenCalledWith({ name: 'plan', user_id: 'alice', payload: ledger }),
  )
  await user.click(screen.getByText('Continue with cloud data'))
  await screen.findByText(/Edit .*months/)
  expect(localStorage.getItem('pl-plan-v1:alice')).toBe(JSON.stringify(ledger))
  expect(insert).toHaveBeenCalledTimes(1)
})
it('never replaces an existing cloud record from legacy storage', async () => {
  localStorage.setItem('pocketlens.savedReports', '[]')
  rows = [{ name: 'reports', revision: 6, payload: [] }]
  open()
  await screen.findByText(/Cloud copy exists/)
  expect(screen.queryByText('Import to my account')).toBeNull()
  expect(update).not.toHaveBeenCalled()
})
it('blocks an empty overwrite when cloud data fails to load', async () => {
  load.mockResolvedValueOnce({ data: null, error: Error() })
  open()
  await screen.findByRole('alert')
  expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull()
  expect(insert).not.toHaveBeenCalled()
})
it('uses a guarded update and offers recovery on conflicting writes', async () => {
  rows = [{ name: 'plan', revision: 3, payload: {} }]
  single.mockResolvedValueOnce({ data: null, error: Error() })
  open()
  await userEvent.click(await screen.findByText(/Edit/))
  await screen.findByText('Export unsaved changes')
  expect(update).toHaveBeenCalledWith({ payload: { edited: true }, revision: 4 })
  expect(from.mock.results[0].value.eq).toHaveBeenCalledWith('revision', 3)
  expect(localStorage.length).toBe(0)
})
