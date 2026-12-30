import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { it, expect, vi } from 'vitest'
import { makeCategory } from '@/test/factories'
import { RuleImport } from './RuleImport'

const insert = vi.fn().mockResolvedValue({ error: null })
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ insert }) } }))
vi.mock('@/data/hooks', () => ({
  useAccounts: () => ({ data: [{ id: 'card', name: 'Card', mask: '0001' }] }),
}))

it('previews imported rules and requires review before saving any action', async () => {
  const user = userEvent.setup()
  const refresh = vi.fn()
  const rule = {
    source: 'statement',
    terms: ['corner', 'shop'],
    account: null,
    category: 'Food',
    otherActions: [],
  }
  render(
    <RuleImport
      categories={[makeCategory({ name: 'Food', id: 'food' })]}
      rules={[]}
      refresh={refresh}
    />,
  )
  await user.click(screen.getByText('Import Simplifi category rules'))
  const file = {
    size: 300,
    text: async () =>
      JSON.stringify({
        version: 1,
        rules: [rule, { ...rule, account: 'New card', otherActions: ['Rename as', 'Store'] }, rule],
      }),
  }
  fireEvent.change(screen.getByLabelText('Category rule file'), { target: { files: [file] } })
  await screen.findByText(/3 rules loaded/)
  const boxes = screen.getAllByRole('checkbox')
  expect(boxes[1]).toBeDisabled()
  await user.click(screen.getByText('Select simple statement matches'))
  expect(screen.getByText('Import 2 selected')).toBeDisabled()
  expect(insert).not.toHaveBeenCalled()
  await user.click(boxes[2])
  await user.selectOptions(screen.getByLabelText(/Account · New card/), 'card')
  await user.click(boxes[1])
  await user.click(screen.getByText('Import 2 selected'))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(insert).toHaveBeenCalledWith(
    [null, 'card'].map((match_account_id) => ({
      keyword: 'corner shop',
      match_source: 'statement',
      category_id: 'food',
      match_account_id,
    })),
  )
})
