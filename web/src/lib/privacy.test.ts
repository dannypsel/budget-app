import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { usePrivacyMode } from './privacy'

afterEach(() => localStorage.removeItem('pocketlens.privacyMode'))

it('keeps masking on remount and cleans up when leaving the app', () => {
  const first = renderHook(usePrivacyMode)
  act(() => first.result.current.toggle())
  expect(document.documentElement).toHaveAttribute('data-mask-numbers')
  first.unmount()
  expect(document.documentElement).not.toHaveAttribute('data-mask-numbers')
  const second = renderHook(usePrivacyMode)
  expect(second.result.current.masked).toBe(true)
  act(() => second.result.current.toggle())
  expect(document.documentElement).not.toHaveAttribute('data-mask-numbers')
  expect(localStorage.getItem('pocketlens.privacyMode')).toBe('0')
})

it('masks new tooltip values and restores the latest value without changing inputs', async () => {
  localStorage.setItem('pocketlens.privacyMode', '1')
  const { result } = renderHook(usePrivacyMode)
  const field = document.createElement('input')
  field.value = '123'
  field.title = 'Account 123'
  document.body.append(field)
  try {
    await waitFor(() => expect(field.title).toBe('Account •••'))
    field.title = 'Account 456'
    await waitFor(() => expect(field.title).toBe('Account •••'))
    expect(field.value).toBe('123')
    act(() => result.current.toggle())
    expect(field.title).toBe('Account 456')
  } finally {
    field.remove()
  }
})
