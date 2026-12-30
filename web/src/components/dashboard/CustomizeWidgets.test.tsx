import { it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CustomizeWidgets, WidgetActions } from './CustomizeWidgets'
it('keeps a canceled reorder private and commits explicit changes', async () => {
  const save = vi.fn(),
    ids = ['Review', 'Activity']
  render(<CustomizeWidgets ids={ids} save={save} />)
  for (const action of ['Cancel', 'Save changes']) {
    await userEvent.click(screen.getByText('Customize dashboard'))
    await userEvent.click(screen.getByLabelText('Move Recent transactions up'))
    await userEvent.click(screen.getByText(action))
  }
  expect(save).toHaveBeenCalledExactlyOnceWith(['Activity', 'Review'])
})
it('can hide just the selected card', async () => {
  const save = vi.fn()
  render(<WidgetActions ids={['Review', 'Activity']} save={save} id="Activity" />)
  await userEvent.click(screen.getByLabelText('Recent transactions options'))
  await userEvent.click(screen.getByText('Hide from dashboard'))
  expect(save).toHaveBeenCalledWith(['Review'])
})
