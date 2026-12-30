import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useReviewPrefs } from './reviewPrefs'

const docs = vi.hoisted(() => ({
  getItem: () => JSON.stringify({ closed: ['old'] }),
  setItem: vi.fn(),
}))
vi.mock('@/lib/documents', () => ({ useDocuments: () => docs }))
vi.mock('./auth', () => ({ useAuth: () => ({ user: { id: 'test' } }) }))
vi.mock('@/data/subPreview', () => ({ subPreview: true }))

it('keeps closure sign-off in this tab even when saving unrelated preferences', () => {
  const { result } = renderHook(useReviewPrefs)
  act(() => result.current[1]({ closed: ['old', 'test'] }))
  expect(result.current[0].closed).toEqual(['old', 'test'])
  expect(docs.setItem).not.toHaveBeenCalled()
  act(() => result.current[1]({ plan: ['x'] }))
  expect(JSON.parse(docs.setItem.mock.calls[0][1]).closed).toEqual(['old'])
  act(() => result.current[1]({ closed: ['old'] }))
  expect(sessionStorage.getItem('pl-closed-preview:test')).toBeNull()
  expect(result.current[0].closed).toEqual(['old'])
})
