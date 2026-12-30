import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { makeCategory, makeTxn } from '@/test/factories'
import type { Account, Transaction } from '@/types/domain'
import { InlineEditor } from './InlineEditor'

const parent = makeCategory({ id: 'health', name: 'Health' })
const dentist = makeCategory({ id: 'dentist', name: 'Dentist', parent_id: 'health' })
const account = { id: 'other', name: 'Sky Blue', mask: '1234', is_active: true } as Account
const setup = (fields = ['category'], changes: Partial<Transaction> = {}) => {
  const user = userEvent.setup()
  const txn = makeTxn({ category_id: parent.id, categories: parent, ...changes })
  const props = {
    txn, categories: [parent, dentist], accounts: [account, { ...account, id: txn.account_id, name: 'Self' }],
    transactions: [txn, makeTxn({ merchant_name: 'Fixture' })], onEdit: vi.fn(), onDetails: vi.fn(),
    onTransfer: vi.fn(), onCreateCategory: vi.fn(),
  }
  const rowClick = vi.fn()
  render(<table><tbody><tr onClick={rowClick}>{fields.map(field => (
    <td key={field}><InlineEditor {...props} field={field} display={field} /></td>
  ))}</tr></tbody></table>)
  return { user, rowClick, ...props }
}

describe('Inline register edits', () => {
  it('searches across category paths without opening details or propagating row clicks', async () => {
    const { user, onEdit, txn, rowClick } = setup()
    await user.click(screen.getByText('category'))
    expect(screen.getByText('Most Used Categories')).toBeVisible()
    await user.keyboard('Dent')
    await user.click(screen.getByRole('option', { name: 'Health:Dentist' }))
    expect(onEdit).toHaveBeenCalledWith(txn, { category_id: dentist.id, categories: dentist })
    expect(rowClick).not.toHaveBeenCalled()
  })
  it('can expand a parent or create a new category', async () => {
    const { user, onCreateCategory, txn } = setup()
    await user.click(screen.getByText('category'))
    await user.click(screen.getByLabelText('Expand Health'))
    expect(screen.getByText('Dentist')).toBeVisible()
    await user.keyboard('Recreation')
    await user.click(screen.getByText('Create “Recreation”'))
    expect(onCreateCategory).toHaveBeenCalledWith('Recreation', txn)
  })
  it('routes account choices through the transfer workflow and excludes the current account', async () => {
    const { user, onTransfer, txn, onEdit } = setup()
    await user.click(screen.getByText('category'))
    await user.click(screen.getByRole('option', { name: 'Transfer' }))
    expect(screen.queryByText(/Transfer:Self/)).toBeNull()
    await user.keyboard('Blue')
    await user.click(screen.getByText(/Transfer:Sky Blue/))
    expect(onTransfer).toHaveBeenCalledWith(txn, account)
    expect(onEdit).not.toHaveBeenCalled()
  })
  it('uses the dedicated allocation editor for splits', async () => {
    const { user, onDetails, txn } = setup(['category'], {transaction_splits:[{id:'s',transaction_id:'t',category_id:'health',amount:42.5}]})
    await user.click(screen.getByText('category'))
    expect(onDetails).toHaveBeenCalledWith(txn)
    expect(screen.queryByRole('combobox')).toBeNull()
  })
  it('commits a payee on Tab and cancels a category search on Escape', async () => {
    const { user, onEdit, txn } = setup(['payee','category'])
    await user.click(screen.getByText('payee'))
    await user.keyboard('Cafe{Tab}')
    expect(onEdit).toHaveBeenCalledWith(txn, { merchant_name: 'Cafe' })
    const category = await screen.findByRole('combobox', { name: /Category for/ })
    expect(category).toHaveFocus()
    await user.keyboard('Dent{Escape}')
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('combobox')).toBeNull()
  })
  it('supports keyboard pick and note cancellation', async () => {
    const { user, onEdit, txn } = setup(['notes', 'flag'])
    await user.click(screen.getByText('notes'))
    await user.keyboard('Ignore{Escape}')
    await user.click(screen.getByText('flag'))
    await user.keyboard('Red{ArrowDown}{Enter}')
    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onEdit).toHaveBeenCalledWith(txn, { user_flag: 'RED' })
  })
  it('writes the effective date only after leaving the cell', async () => {
    const { user, onEdit, txn } = setup(['date'])
    await user.click(screen.getByText('date'))
    const date = screen.getByLabelText('Date for Whole Foods')
    fireEvent.change(date, { target: { value: '2026-12-01' } })
    expect(onEdit).not.toHaveBeenCalled()
    fireEvent.blur(date)
    expect(onEdit).toHaveBeenCalledWith(txn, { effective_date: '2026-12-01' })
  })

  it('keeps a reimbursement categorized and out of transfer destinations', async () => {
    const { user } = setup(['category'], { is_reimbursement: true, amount: -15 })
    await user.click(screen.getByText('category'))
    expect(screen.queryByText('Uncategorized')).toBeNull()
    expect(screen.queryByText('Transfer')).toBeNull()
  })
  it('stages multiple tags until Done', async () => {
    const { user, onEdit, txn } = setup(['customTags'])
    await user.click(screen.getByText('customTags'))
    await user.keyboard('First{Enter}Second{Enter}')
    expect(onEdit).not.toHaveBeenCalled()
    await user.click(screen.getByText('Done · 2'))
    expect(onEdit).toHaveBeenCalledWith(txn, { transaction_tags: ['First','Second'].map(name => expect.objectContaining({ tags: expect.objectContaining({name}) })) })
  })
})
