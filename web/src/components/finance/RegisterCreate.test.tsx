import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { makeCategory } from '@/test/factories'
import type { Account } from '@/types/domain'
import { registerEdit } from '@/data/register'
import { uploadAttachment } from '@/data/txnExtras'
import { toast } from 'sonner'
import CreateTransactionDialog from './CreateTransactionDialog'
import { draftForSplit, splitDraft } from './splitDraft'

vi.mock('@/data/register', () => ({ registerEdit: vi.fn().mockResolvedValue(['new-id']) }))
vi.mock('@/data/txnExtras', async orig => ({
  ...(await orig<typeof import('@/data/txnExtras')>()), uploadAttachment: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function setup() {
  const onOpenChange = vi.fn()
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <CreateTransactionDialog open onOpenChange={onOpenChange} accounts={[{ id: 'bank', name: 'Bank' } as Account]}
        categories={[makeCategory(), makeCategory({id:'cat-2',name:'Misc'})]} />
    </QueryClientProvider>,
  )
  return { user: userEvent.setup(), onOpenChange }
}

describe('Transaction creation', () => {
  it('saves the enriched transaction and all split metadata together, keeping a failed upload separate', async () => {
    const { user, onOpenChange } = setup()
    await user.type(screen.getByLabelText('Payee'), 'Fixture')
    await user.type(screen.getByLabelText('Amount ($)'), '42.01')
    await user.selectOptions(screen.getByLabelText('Category'), 'cat-1')
    await user.click(screen.getByText('Split transaction'))
    await user.type(screen.getByLabelText('Split 1 amount'), '30')
    await user.click(screen.getByLabelText('Split 1 options'))
    await user.type(screen.getByLabelText('Split 1 tags'), 'one, two, ONE')
    await user.type(screen.getByLabelText('Split 1 note'), 'testing')
    await user.click(screen.getByLabelText('Split 1 exclude from Reports'))
    await user.selectOptions(screen.getByLabelText('Split 2 category'), 'cat-2')
    expect(screen.getByText('Create')).toBeDisabled()
    await user.click(screen.getByText('Add Left To Split'))
    expect(screen.getByLabelText('Split 2 amount')).toHaveValue('12.01')
    await user.type(screen.getByLabelText('Note'), 'memo')
    await user.type(screen.getByLabelText('Tags'), 'green')
    await user.click(screen.getByText('Mark as reviewed'))
    await user.click(screen.getByLabelText('red flag'))
    await user.click(screen.getByRole('checkbox', { name: 'Exclude from Spending Plan' }))
    const file = new File(['file'], 'receipt.pdf', { type: 'application/pdf' })
    await user.upload(screen.getByLabelText('Add attachments'), file)
    vi.mocked(uploadAttachment).mockRejectedValueOnce(new Error('Offline'))
    await user.click(screen.getByText('Create'))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(registerEdit).toHaveBeenCalledTimes(1)
    expect(registerEdit).toHaveBeenCalledWith([], {
      new: {account_id: 'bank', amount:42.01, date:expect.any(String), pending:false},
      merchant_name:'Fixture', category_id:null, reviewed:true, notes:'memo', tags:['green'],
      exclude_from_totals:true, exclude_from_reports:false, user_flag:'RED',
      splits:[
        {category_id:'cat-1', amount:30, notes:'testing', tag_names:['one','two'], exclude_from_reports:true},
        {category_id:'cat-2', amount:12.01},
      ],
    })
    expect(uploadAttachment).toHaveBeenCalledWith('new-id', file)
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Transaction saved'))
  })

  it('preserves signs and excludes invalid sub-cent allocations', () => {
    const first = { category_id:'a', amount:-12, tag_names:['Tax'], notes:'Office', exclude_from_totals:true }
    const rows = [draftForSplit(first, -30), { category_id:'b', amount:'18' }]
    expect(splitDraft(rows,-30)).toEqual({valid:true, remainder:expect.any(Number), lines:[first,{category_id:'b',amount:-18}]})
    expect(splitDraft([...rows, { category_id:'c', amount:'0.001' }],-30).valid).toBe(false)
  })
})
