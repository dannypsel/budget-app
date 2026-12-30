import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { makeTxn, makeCategory } from '@/test/factories'
import { blank, datePresets, filterRows, validCondition, type Filters } from './registerFilterLogic'
import { useRegisterFilters } from './RegisterFilters'

const context = {
  categories: [
    makeCategory({ id: 'parent' }),
    makeCategory({ id: 'child', parent_id: 'parent', name: 'Fruit' }),
  ],
  accountsById: new Map(),
  transactions: [
    makeTxn({
      id: '1',
      merchant_name: 'Market',
      user_flag: 'GREEN',
      reviewed: true,
      amount: 22,
      transaction_splits: [{ id: 's', transaction_id: '1', category_id: 'child', amount: 22 }],
    }),
    makeTxn({ id: '2', merchant_name: 'Coffee', amount: 10, pending: true, exclude_from_reports: true }),
    makeTxn({ id: '3', merchant_name: 'Paycheck', amount: -1000, notes: 'Monthly' }),
  ],
  billLinks: new Set(['2']),
}
const ids = (options: Partial<Filters>) => filterRows(context, { ...blank, ...options }).map((t) => t.id)
function Demo({ onChange = vi.fn() }) {
  const f = useRegisterFilters({ ...context, onDateRangeChange: onChange })
  return (
    <>
      {f.controls}
      <button onClick={() => f.openColumn('amount')}>Filter amount</button>
      <output data-testid="rows">{f.rows.map((t) => t.id).join(',')}</output>
    </>
  )
}

describe('advanced register filters', () => {
  it('matches parent categories on split lines and combines groups', () => {
    expect(
      ids({ selected: { Categories: ['parent'], Flags: ['GREEN'] }, advanced: { reviewed: true } }),
    ).toEqual(['1'])
    expect(
      ids({ selected: { Categories: ['uncategorized'], Flags: ['None'] }, advanced: { reports: false } }),
    ).toEqual(['3'])
    expect(ids({ advanced: { bills: true } })).toEqual(['2'])
    expect(ids({ advanced: { bills: false, reviewed: false } })).toEqual(['3'])
  })
  it('finds split tags, split exclusions and one-sided transfer destinations', () => {
    const transactions = [
      makeTxn({
        id: 'a',
        transaction_splits: [
          {
            id: 's',
            transaction_id: 'a',
            category_id: 'child',
            amount: 42.5,
            tag_names: ['Trip'],
            exclude_from_totals: true,
          },
        ],
      }),
      makeTxn({
        id: 'b',
        transfer_group_id: 'g',
        transfer_kind: 'one_sided',
        register_destination: { id: 'acct', name: 'Savings' },
      }),
    ]
    expect(
      filterRows(
        { ...context, transactions },
        { ...blank, selected: { Tags: ['Trip'] }, advanced: { plan: true } },
      ),
    ).toEqual([transactions[0]])
    expect(
      filterRows({ ...context, transactions }, { ...blank, selected: { Categories: ['transfer:Savings'] } }),
    ).toEqual([transactions[1]])
  })
  it('combines column values and handles presence and amount magnitudes', () => {
    const conditions: Filters['conditions'] = [
      { field: 'notes', operator: 'is empty', value: '' },
      { field: 'amount', operator: 'is any of', value: '10.00, 1000' },
    ]
    expect(ids({ conditions })).toEqual(['2'])
    expect(ids({ conditions, join: 'Or' })).toEqual(['1', '2', '3'])
    expect(validCondition({ field: 'amount', operator: 'is any of', value: '10,' })).toBe(false)
  })
  it('uses inclusive local calendar boundaries across leap days and year transitions', () => {
    const jan = datePresets(new Date(2026, 0, 2))
    expect(jan['Last quarter']).toEqual({ start: '2025-10-01', end: '2025-12-31' })
    expect(jan['Recent 2 months']).toEqual({ start: '2025-12-01', end: '2026-01-02' })
    expect(datePresets(new Date(2024, 2, 2))['Last month'].end).toBe('2024-02-29')
  })
  it('stages filter edits and clears them', async () => {
    render(<Demo />)
    const u = userEvent.setup()
    await u.click(screen.getByLabelText('Advanced filters'))
    await u.click(screen.getByText('Payees'))
    await u.type(screen.getByLabelText('Search Payees'), 'cof')
    await u.click(screen.getByLabelText('Coffee'))
    expect(screen.getByTestId('rows')).toHaveTextContent('1,2,3')
    await u.click(screen.getByText('Apply'))
    expect(screen.getByTestId('rows').textContent).toBe('2')
    await u.click(screen.getByLabelText('Clear advanced filters'))
    expect(screen.getByTestId('rows')).toHaveTextContent('1,2,3')
  })
  it('opens a condition from its header, supports adding another and cancelling', async () => {
    render(<Demo />)
    const u = userEvent.setup()
    await u.click(screen.getByText('Filter amount'))
    expect(screen.getByRole('combobox', { name: 'Column' })).toHaveValue('amount')
    await u.click(screen.getByText('Add filter'))
    expect(screen.getByLabelText('Combine conditions')).toBeInTheDocument()
    await u.click(screen.getByText('Cancel'))
    expect(screen.getByTestId('rows')).toHaveTextContent('1,2,3')
  })
  it('supports a two-condition selection across amount and date columns', async () => {
    render(<Demo />)
    const u = userEvent.setup()
    await u.click(screen.getByText('Filter amount'))
    await u.selectOptions(screen.getByLabelText('Operator'), '>')
    await u.type(screen.getByLabelText('Value'), '20')
    await u.click(screen.getByText('Add filter'))
    await u.type(screen.getAllByLabelText('Value')[1], '2026-06-15')
    await u.click(screen.getByText('Apply'))
    expect(screen.getByTestId('rows').textContent).toBe('1,3')
  })
  it('sends inclusive dates on Apply and reverts on Clear dates', async () => {
    const callback = vi.fn()
    render(<Demo onChange={callback} />)
    const u = userEvent.setup()
    await u.click(screen.getByText('Custom dates'))
    await u.click(screen.getByText('Last quarter'))
    expect(callback).not.toHaveBeenCalled()
    await u.click(screen.getByText('Apply Dates'))
    expect(callback).toHaveBeenCalledWith(datePresets(new Date())['Last quarter'])
    await u.click(screen.getByText('Custom dates'))
    await u.click(screen.getByText('Clear dates'))
    expect(callback).toHaveBeenLastCalledWith(null)
  })
})
