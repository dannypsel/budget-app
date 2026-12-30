import { expect, it } from 'vitest'
import { parseRuleFile, ruleKey, mappedCategory, toRule, type ImportedRule } from './ruleImport'
import { makeCategory, makeRule, makeTxn } from '@/test/factories'
import { resolveCategorization, ruleMatches } from './categorySuggester'

const row: ImportedRule = {
  source: 'statement',
  terms: ['coffee', 'market'],
  account: 'Card',
  category: 'Food',
  otherActions: [],
}
it('validates scope and maps only unambiguous active categories', () => {
  expect(parseRuleFile(JSON.stringify({ version: 1, rules: [row] }))).toEqual([row])
  expect(() =>
    parseRuleFile(JSON.stringify({ version: 1, rules: [{ ...row, account: '' }] })),
  ).toThrow()
  expect(toRule(row, 'food', '')).toBeNull()
  expect(toRule(row, '', 'a')).toBeNull()
  const food = makeCategory({ name: 'Food', id: 'food' })
  expect(mappedCategory('food', [food])).toBe('food')
  expect(mappedCategory('food', [food, food])).toBe('')
  expect(mappedCategory('Food', [{ ...food, is_active: false }])).toBe('')
})
it('matches all statement terms in one account and checks duplicates', () => {
  const r = makeRule(toRule(row, 'food', 'a')!)
  const txn = makeTxn({
    account_id: 'a',
    merchant_name: 'Coffee Market',
    original_description: 'MARKET * COFFEE',
  })
  expect(ruleMatches(r, txn)).toBe(true)
  expect(ruleMatches(r, { ...txn, original_description: 'Coffee' })).toBe(false)
  expect(ruleMatches(r, { ...txn, account_id: 'b' })).toBe(false)
  expect(ruleKey(r)).toEqual(ruleKey({ ...r, keyword: 'MARKET coffee' }))
})
it('never applies automatic guesses to excluded activity or overrides a manual choice', () => {
  const t = makeTxn({ merchant_name: 'Shop', category_id: null })
  const c = makeCategory({ id: 'food' })
  for (const patch of [
    { category_id: 'manual' },
    { plaid_category: 'TRANSFER_IN' },
    { hidden: true },
    { transfer_group_id: 'abc' },
  ]) {
    expect(
      resolveCategorization({ ...t, ...patch }, { shop: 'food' }, [], [c]).categoryId,
    ).toBeNull()
  }
})

it('uses the original category for refunds but excludes card payoffs', () => {
  const store = makeCategory({ id: 'store', name: 'Shopping' })
  const payment = makeCategory({ id: 'pay', name: 'Credit Card Payment', is_active: false })
  const refund = makeTxn({
    amount: -30,
    account_id: 'card',
    date: '2026-11-12',
    merchant_name: 'Shop',
    category_id: null,
  })
  const purchase = makeTxn({ ...refund, date: '2026-10-19', amount: 30, category_id: store.id })
  expect(resolveCategorization(refund, {}, [], [store], 'credit', [purchase])).toEqual({
    categoryId: 'store',
    setReimbursement: true,
  })
  expect(
    resolveCategorization(
      { ...refund, description: 'AUTOMATIC PAYMENT - THANK' },
      {},
      [],
      [store, payment],
      'credit',
      [purchase],
    ),
  ).toEqual({ categoryId: 'pay', setReimbursement: false, exclude: true })
})

it('respects paused imports and the Simplifi category path', () => {
  const home = makeCategory({ id: 'home', name: 'Home' })
  const rent = makeCategory({ id: 'rent', name: 'Rent', parent_id: 'home' })
  expect(mappedCategory('Home: Rent', [home, rent])).toBe('rent')
  expect(
    ruleMatches(
      makeRule({ keyword: 'store', import_status: 'account' }),
      makeTxn({ merchant_name: 'Store' }),
    ),
  ).toBe(false)
})
