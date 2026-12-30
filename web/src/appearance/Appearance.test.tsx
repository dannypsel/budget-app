import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { Appearance, ScenePicker, PageBanner } from './Appearance'
const download = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({
  supabase: { storage: { from: () => ({ download }) } },
}))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  download.mockReset()
})
it('keeps Classic unchanged and saves scenery and motion on this device per user', async () => {
  download.mockResolvedValue({ data: null })
  const tree = (owner: string) => (
    <Appearance key={owner} owner={owner}>
      <PageBanner title="Accounts" />
      <ScenePicker />
    </Appearance>
  )
  const view = render(tree('one'))
  expect(view.container.querySelector('.pl-banner')).toBeNull()
  fireEvent.click(screen.getByText('First Snow'))
  expect(view.container.querySelector('.pl-moving')).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox'))
  expect(view.container.querySelector('.pl-moving')).toBeNull()
  view.rerender(tree('two'))
  expect(view.container.querySelector('.pl-banner')).toBeNull()
  view.rerender(tree('one'))
  expect(screen.getByText('Accounts')).toBeTruthy()
  expect(view.container.querySelector('.pl-moving')).toBeNull()
  expect(screen.queryByText('Gojo & Geto')).toBeNull()
})
it('only fetches the selected artwork outside the picker and releases it on logout', async () => {
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', {
    createObjectURL: () => 'blob:sample',
    revokeObjectURL,
  })
  download.mockResolvedValue({
    data: new Blob(['test'], { type: 'image/jpeg' }),
  })
  localStorage.setItem('pl-one-scene', 'naruto')
  const view = render(
    <Appearance owner="one">
      <PageBanner title="Transactions" />
    </Appearance>,
  )
  await waitFor(() =>
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(
      'blob:sample',
    ),
  )
  expect(download).toHaveBeenCalledTimes(1)
  expect(download).toHaveBeenCalledWith('one/naruto.jpg')
  view.unmount()
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:sample')
})
