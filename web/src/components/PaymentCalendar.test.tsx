import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import type { Event } from '@/lib/planLedger'
import { PaymentCalendar } from './PaymentCalendar'

const dates = ['2024-02-01', '2024-02-29', '2024-02-29']
const events = dates.map((date, i): Event => ({
  date, id: String(i), key: String(i), name: ['Rent', 'Payroll', 'Phone'][i],
  kind: i === 1 ? 'Payroll' : 'Bill', account: 'checking', category: '', gross: 500,
  net: 500, deductions: 0, frequency: 'Once', skip: i === 2, link: i === 1 ? 'txn' : undefined,
}))

it('keeps the agenda by default and filters by day, including skipped and matched entries', async () => {
  const user = userEvent.setup()
  render(<PaymentCalendar start="2024-02-01" today="2024-02-29" events={events}>
    {(event) => <div key={event.key}>{event.name}</div>}
  </PaymentCalendar>)
  expect(screen.getByText('Rent')).toBeVisible()
  expect(screen.getAllByText('Payroll')).toHaveLength(1)
  expect(screen.getByText('1').style.gridColumnStart).toBe('5')
  expect(screen.getByText('29')).toHaveAttribute('aria-current', 'date')
  expect(screen.queryByText('30')).toBeNull()
  await user.click(screen.getByRole('button', { name: /2 entries, Matched, Skipped/ }))
  expect(screen.queryByText('Rent')).toBeNull()
  expect(screen.getByText('Phone')).toBeVisible()
  expect(screen.getByText('Payroll')).toBeVisible()
  await user.click(screen.getByText('2'))
  expect(screen.getByText('No scheduled entries this day.')).toBeVisible()
  await user.click(screen.getByText('Full month'))
  expect(screen.getByText('Rent')).toBeVisible()
})
