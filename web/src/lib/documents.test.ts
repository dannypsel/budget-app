import { it, expect, vi } from 'vitest'
import { Documents } from './documents'
it('coalesces edits in flight without losing edits or using stale revisions', async () => {
  const write = vi.fn(async () => {})
  const d = new Documents([], write, () => {})
  d.setItem('plan', '{"n":1}')
  d.setItem('plan', '{"n":2}')
  d.setItem('plan', '{"n":3}')
  d.setItem('reports', '[]')
  expect(d.dirty).toBe(true)
  await vi.waitFor(() => expect(d.dirty).toBe(false))
  expect(write.mock.calls).toEqual([
    ['plan', { n: 1 }, 0],
    ['plan', { n: 3 }, 1],
    ['reports', [], 0],
  ])
})
it('keeps failed edits available for recovery and retries with the original revision', async () => {
  const write = vi.fn(async () => {}).mockRejectedValueOnce(Error())
  const d = new Documents([{ name: 'plan', payload: { n: 1 }, revision: 4 }], write, () => {})
  d.setItem('plan', '{"n":2}')
  await vi.waitFor(() => expect(d.failed).toBe(true))
  expect(d.exportPending()).toEqual({ plan: { n: 2 } })
  await d.retry()
  expect(write).toHaveBeenLastCalledWith('plan', { n: 2 }, 4)
  expect(d.dirty).toBe(false)
})
it('separates users and skips unchanged retirement drafts', () => {
  const write = vi.fn()
  const a = new Documents(
    [{ name: 'retirement', payload: { input: 1 }, revision: 2 }],
    write,
    () => {},
  )
  const b = new Documents([], write, () => {})
  a.setItem('retirement', a.getItem('retirement')!)
  expect(b.getItem('retirement')).toBeNull()
  expect(write).not.toHaveBeenCalled()
})
