import { render, screen, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import CsvImportDialog from './CsvImportDialog'
import type { Account } from '@/types/domain'

import { describe, expect, it } from 'vitest'
import { guessColumn, parseAmountLoose, parseDateLoose } from '@/lib/csvImport'

describe('parseDateLoose', () => {
  it('passes through ISO dates', () => {
    expect(parseDateLoose('2026-09-25')).toBe('2026-09-25')
  })
  it('parses US slash dates', () => {
    expect(parseDateLoose('9/5/2026')).toBe('2026-09-05')
    expect(parseDateLoose('12/31/2026')).toBe('2026-12-31')
  })
  it('parses dash dates and 2-digit years', () => {
    expect(parseDateLoose('9-5-26')).toBe('2026-09-05')
  })
  it('returns null for garbage', () => {
    expect(parseDateLoose('not a date')).toBeNull()
    expect(parseDateLoose('')).toBeNull()
  })
})

describe('parseAmountLoose', () => {
  it('parses plain and formatted amounts', () => {
    expect(parseAmountLoose('42.50')).toBe(42.5)
    expect(parseAmountLoose('$1,234.56')).toBe(1234.56)
    expect(parseAmountLoose('-12.00')).toBe(-12)
  })
  it('treats parentheses as negative (accounting style)', () => {
    expect(parseAmountLoose('(12.00)')).toBe(-12)
  })
  it('returns null for non-numbers', () => {
    expect(parseAmountLoose('abc')).toBeNull()
    expect(parseAmountLoose('')).toBeNull()
  })
})

describe('guessColumn', () => {
  const headers = ['Posted Date', 'Description', 'Amount', 'Balance']
  it('matches case-insensitively on substrings', () => {
    expect(guessColumn(headers, ['date'])).toBe('Posted Date')
    expect(guessColumn(headers, ['merchant', 'description'])).toBe('Description')
    expect(guessColumn(headers, ['amount'])).toBe('Amount')
  })
  it('returns empty string when nothing matches', () => {
    expect(guessColumn(headers, ['zzz'])).toBe('')
  })
})

it('parses Simplifi dates and rejects impossible dates', () => {
  expect(parseDateLoose('Oct 18, 2024')).toBe('2024-10-18')
  expect(parseDateLoose('Feb 29, 2025')).toBeNull()
})

it('isolates source accounts and date ranges before import', async () => {
  render(<QueryClientProvider client={new QueryClient()}>
    <CsvImportDialog open onOpenChange={() => {}} accounts={[
      { id: 'account', name: 'Gold', is_active: true } as Account,
    ]} />
  </QueryClientProvider>)
  const text = async () => [
    'Date,Account,Reviewed,Payee,Category,Amount',
    '"Oct 18, 2024",Gold,Yes,Old merchant,Shopping,-5',
    '"Feb 28, 2026",Gold,Yes,New merchant,Shopping,-5',
    '"Feb 28, 2026",Gold II,Yes,Other card,Shopping,-5',
  ].join('\n')
  fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [{ name: 'test.csv', text }] } })
  const source = await screen.findByLabelText('Source account in file')
  expect(screen.queryByText(/Old merchant/)).toBeNull()
  fireEvent.change(source, { target: { value: 'Gold' } })
  expect(screen.getByText(/Old merchant/)).toBeVisible()
  expect(screen.queryByText(/Other card/)).toBeNull()
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } })
  expect(screen.queryByText(/Old merchant/)).toBeNull()
  expect(screen.getByText(/New merchant/)).toBeVisible()
  fireEvent.change(source, { target: { value: 'Gold II' } })
  expect(screen.queryByText(/New merchant/)).toBeNull()
  expect(screen.getByText(/Other card/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Import 1 row' })).toBeDisabled()
})

it('keeps the manual card selected and separates purchases and credits', async () => {
  render(<QueryClientProvider client={new QueryClient()}>
    <CsvImportDialog open fixedAccountId="card" onOpenChange={() => {}} accounts={[
      { id: 'card', name: 'Manual card', is_active: true } as Account,
    ]} />
  </QueryClientProvider>)
  const text = async () => [
    'Date,Description,Debit,Credit',
    '12/12/2026,Grocer,25.50,',
    '12/13/2026,Return,,-10',
    '12/14/2026,Ambiguous,5,5',
  ].join('\n')
  fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [{ name: 'card.csv', text }] } })
  expect(await screen.findByText(/Grocer.*25.50 spent/)).toBeVisible()
  expect(screen.getByText(/Return.*10.00 credit/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Import 2 rows' })).toBeEnabled()
})
