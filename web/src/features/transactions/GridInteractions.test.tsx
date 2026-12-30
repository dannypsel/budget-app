import { useState } from 'react'
import { render, screen, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { makeCategory, makeTxn } from '@/test/factories'
import { TransactionTable } from './TransactionTable'
import {
  defaultColumns,
  gridLayout,
  registerCheck,
  registerSource,
  sortRegister,
  type RegisterColumns,
} from './gridLayout'

const txns = [
  makeTxn({ id: 'first', merchant_name: 'Cafe', amount: 10, categories: makeCategory({ name: 'Dining' }) }),
  makeTxn({
    id: 'second',
    merchant_name: 'Park',
    amount: -80,
    reviewed: true,
    categories: makeCategory({ name: 'Auto' }),
  }),
  makeTxn({
    id: 'third',
    merchant_name: 'Books',
    amount: 60,
    transaction_splits: [
      { id: 'a', category_id: 'cat-1', transaction_id: 'third', categories: makeCategory(), amount: 15 },
      {
        id: 'b',
        category_id: 'cat-2',
        transaction_id: 'third',
        categories: makeCategory({ name: 'Rent' }),
        amount: 45,
      },
    ],
  }),
  makeTxn({ id: 'fourth', merchant_name: 'Mail', amount: 3 }),
]

function Grid({ filter }: { filter?: (key: string) => void }) {
  const [columns, setColumns] = useState<RegisterColumns>(defaultColumns)
  const [ids, setIds] = useState(new Set<string>())
  return (
    <TransactionTable
      transactions={txns}
      accountsById={new Map()}
      columns={columns}
      onColumnsChange={setColumns}
      selectedIds={ids}
      onColumnFilter={filter}
      onSetSelection={setIds}
      onToggleSelect={(t) => {
        const next = new Set(ids)
        if (next.has(t.id)) next.delete(t.id)
        else next.add(t.id)
        setIds(next)
      }}
      onSortChange={() => {}}
    />
  )
}

describe('register grid interactions', () => {
  it('allows shift selection in both directions and maintains the partial header state', async () => {
    const user = userEvent.setup()
    render(<Grid />)
    await user.click(screen.getByLabelText('Select Mail'))
    expect(screen.getByLabelText('Select all transactions')).toBePartiallyChecked()
    await user.keyboard('{Shift>}')
    await user.click(screen.getByLabelText('Select Cafe'))
    expect(screen.getByLabelText('Select all transactions')).toBeChecked()
    await user.click(screen.getByLabelText('Select Park'))
    expect(screen.getByLabelText('Select Cafe')).toBeChecked()
    expect(screen.getByLabelText('Select Books')).not.toBeChecked()
    expect(screen.getByLabelText('Select Mail')).not.toBeChecked()
    await user.keyboard('{/Shift}')
  })
  it('clears hidden rows before they can be bulk edited', async () => {
    const user = userEvent.setup()
    render(<Grid />)
    await user.click(screen.getByLabelText('Select all transactions'))
    await user.click(screen.getByRole('heading', { name: 'June 2026' }))
    await user.click(screen.getByRole('heading', { name: 'June 2026' }))
    expect(screen.getByLabelText('Select Cafe')).not.toBeChecked()
  })
  it('resizes by the pointer delta and resets the width on double click', () => {
    render(<Grid />)
    const handle = screen.getByLabelText('Resize Payee')
    const width = Number(handle.getAttribute('aria-valuenow'))
    handle.setPointerCapture = vi.fn()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 500 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 476 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 476 })
    fireEvent.lostPointerCapture(handle)
    expect(handle).toHaveAttribute('aria-valuenow', String(width - 24))
    fireEvent.doubleClick(handle)
    expect(handle).toHaveAttribute('aria-valuenow', String(width))
  })
  it('supports draggable headers, resizing with keyboard, pinning and opening the header filter', async () => {
    const user = userEvent.setup()
    const filter = vi.fn()
    render(<Grid filter={filter} />)
    const payee = screen.getByRole('columnheader', { name: 'Payee' })
    const category = screen.getByRole('columnheader', { name: 'Category' })
    const transfer = { setData: vi.fn() }
    fireEvent.dragStart(within(payee).getByLabelText('Sort by payee'), { dataTransfer: transfer })
    fireEvent.dragOver(category, { dataTransfer: transfer })
    fireEvent.drop(category, { dataTransfer: transfer })
    const headers = screen.getAllByRole('columnheader')
    expect(headers.indexOf(payee)).toBeGreaterThan(headers.indexOf(category))
    const grip = screen.getByLabelText('Resize Payee')
    const before = Number(grip.getAttribute('aria-valuenow'))
    fireEvent.keyDown(grip, { key: 'ArrowRight' })
    expect(grip).toHaveAttribute('aria-valuenow', String(before + 8))
    await user.click(screen.getByLabelText('Payee column menu'))
    await user.click(screen.getByText('Pin to right'))
    expect(payee.style.right).toBe('174px')
    await user.click(screen.getByLabelText('Payee column menu'))
    await user.click(screen.getByText('Filter'))
    expect(filter).toHaveBeenCalledWith('payee')
  })
  it('toggles notes and split rows, then restores the defaults', async () => {
    const user = userEvent.setup()
    render(<Grid />)
    await user.click(screen.getByLabelText('Customize columns'))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Notes' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Show split details' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('columnheader', { name: 'Notes' })).toBeInTheDocument()
    expect(screen.getByText('Split 1')).toBeInTheDocument()
    await user.click(screen.getByLabelText('Customize columns'))
    await user.click(screen.getByText('Reset columns to defaults'))
    expect(screen.queryByRole('columnheader', { name: 'Notes' })).not.toBeInTheDocument()
    expect(screen.queryByText('Split 1')).not.toBeInTheDocument()
  })
  it('handles numeric sort, label sort, and optional fields without mutating source rows', () => {
    const accounts = new Map()
    expect(sortRegister(txns, 'amount-desc', accounts)[0].id).toBe('second')
    expect(sortRegister(txns, 'reviewed-desc', accounts)[0].id).toBe('second')
    expect(sortRegister(txns, 'category-asc', accounts)[0].id).toBe('second')
    expect(sortRegister(txns, 'payee-desc', accounts)[0].id).toBe('second')
    expect(txns[0].id).toBe('first')
    expect(registerSource(makeTxn({ plaid_transaction_id: 'simplifi-abc' }))).toBe('Simplifi')
    expect(registerCheck(makeTxn({ original_description: 'CHECK #0094' }))).toBe('0094')
    const layout = gridLayout({ ...defaultColumns, widths: { account: 'flex' } }, 1200, true)
    expect(layout.total).toBe(1200)
    expect(layout.widths.get('account')).toBeGreaterThan(145)
  })
})
