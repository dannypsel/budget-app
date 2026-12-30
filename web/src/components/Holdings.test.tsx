import { expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { latest, metric, groupPositions, readHoldings, type Lot } from '@/lib/holdings'
import { Holdings } from './Holdings'
const lot: Lot = {
  id: 'security',
  name: 'Company',
  ticker: 'AAA',
  currency: 'USD',
  quantity: 2,
  value: 40,
  basis: 32,
  price: 20,
  priced: '2026-12-28',
}
const snapshot = {
  account_id: 'checking',
  positions: [lot],
  status: 'ok' as const,
  captured_at: '2026-12-28T10:00:00Z',
}
function setup(selected = 'checking', hidden = false) {
  const save = vi.fn(() => true)
  render(
    <Holdings
      accounts={[{ id: 'checking', name: 'IRA', currency: 'USD' }]}
      snapshots={[snapshot]}
      edits={{}}
      loading={false}
      error={false}
      save={save}
      day="2026-12-28"
      hidden={hidden}
      hide={vi.fn()}
      retry={vi.fn()}
      selected={selected}
      select={vi.fn()}
    />,
  )
  return { user: userEvent.setup(), save }
}
it('groups lots in their currency, preserving missing cost and all quantities', () => {
  const rows = groupPositions('1', [lot, { ...lot, basis: null }, { ...lot, currency: 'CAD' }])
  expect(rows.length).toBe(2)
  expect(rows[0]).toMatchObject({ quantity: 4, value: 80, basis: null })
  expect(metric(rows[0]).gain).toBeNull()
  expect(metric(rows[1])).toMatchObject({ gain: 8, percent: 25 })
})
it('uses only consecutive weekday prices for daily values', () => {
  const then = (priced: string) =>
    metric(latest({ ...snapshot, prior_positions: [{ ...lot, priced, price: 16 }] })[0])
  expect(then('2026-12-25')).toMatchObject({ dayValue: 8, dayPercent: 25 })
  expect(then('2026-12-23').dayValue).toBeNull()
  expect(then('2026-12-28').dayValue).toBeNull()
})
it('rejects malformed or duplicate CSV before any save', () => {
  const csv = (s: string) => readHoldings('Symbol,Price,Shares\n' + s, 'USD', '2026-01-01')
  expect(() => csv('XYZ,30,1\nxyz,2,5')).toThrow()
  expect(() => csv('XYZ,no,4')).toThrow()
  expect(csv('XYZ,2,3')[0].value).toBe(6)
})
it('opens the actions menu, views per-account detail, edits shares and saves a local overlay', async () => {
  const { user, save } = setup()
  await user.click(screen.getByLabelText('Holding actions'))
  await user.click(await screen.findByRole('menuitem', { name: 'View Details' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText('IRA')).toBeInTheDocument()
  await user.click(dialog.getByLabelText('Holding actions'))
  await user.click(await screen.findByRole('menuitem', { name: 'Edit holding' }))
  const qty = await dialog.findByLabelText('Shares')
  await user.clear(qty)
  await user.type(qty, '3')
  await user.click(dialog.getByText('Save holding'))
  expect(save).toHaveBeenCalledWith({
    [JSON.stringify(['checking', 'security', 'USD'])]: expect.objectContaining({
      quantity: 3,
      value: 60,
    }),
  })
})
it('disables Add for all accounts, searches and masks portfolio values', async () => {
  const { user } = setup('', true)
  expect(screen.getByText('+ Add holding')).toBeDisabled()
  expect(screen.queryByText(/40.00/)).toBeNull()
  await user.type(screen.getByLabelText('Search holdings'), 'missing')
  expect(screen.getByText('No matching holdings.')).toBeInTheDocument()
})
it('opens Add holding for a single account and stores the reviewed position', async () => {
  const { user, save } = setup()
  await user.click(screen.getByText('+ Add holding'))
  const dialog = within(await screen.findByRole('dialog'))
  for (const [label, value] of [
    ['Symbol', 'DEF'],
    ['Name', 'Second company'],
    ['Shares', '1.5'],
    ['Price', '90'],
    ['Total cost', '100'],
  ])
    await user.type(dialog.getByLabelText(label), value)
  await user.click(dialog.getByText('Save holding'))
  expect(save).toHaveBeenCalledWith({
    [JSON.stringify(['checking', 'manual:DEF', 'USD'])]: expect.objectContaining({
      quantity: 1.5,
      value: 135,
      basis: 100,
    }),
  })
})
