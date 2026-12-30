import { parseLocalDate, toISODate } from '@/lib/dates'
import { transferAccount, transferLabel } from '@/lib/transferRoute'
import type { Prefs } from '@/lib/reviewPrefs'
import {
  displayName,
  excludedFromReports,
  hasSplits,
  isTransfer,
  merchantKey,
  txnSplits,
  txnTags,
  type Account,
  type Category,
  type Transaction,
  type UUID,
} from '@/types/domain'
import { registerCheck, registerSource, type Field } from './gridLayout'

export type DateRange = { start: string; end: string }
export function datePresets(today: Date): Record<string, DateRange> {
  const y = today.getFullYear(),
    m = today.getMonth(),
    q = m - (m % 3)
  const day = (month: number, d = 1) => toISODate(new Date(y, month, d))
  const throughToday = (month: number) => ({ start: day(month), end: toISODate(today) })
  const prior = (month: number, months: number) => ({ start: day(month - months), end: day(month, 0) })
  return {
    'Month to date': throughToday(m),
    'Quarter to date': throughToday(q),
    'Year to date': throughToday(0),
    'Last month': prior(m, 1),
    'Last quarter': prior(q, 3),
    'Last year': prior(0, 12),
    'Recent 2 months': throughToday(m - 1),
    'Recent 3 months': throughToday(m - 2),
    'Recent 6 months': throughToday(m - 5),
    'Recent 12 months': throughToday(m - 11),
  }
}

export type Condition = { field: Field; operator: string; value: string }
export const noValue = (op: string) => op === 'is empty' || op === 'is not empty'
export const numeric = (field: Field) => field === 'amount' || field === 'attachments'
export function operators(field: Field) {
  const types = numeric(field)
    ? ['=', '!=', '>', '>=', '<', '<=']
    : field === 'date'
      ? ['is', 'is not', 'is after', 'is on or after', 'is before', 'is on or before']
      : ['contains', 'does not contain', 'equals', 'does not equal', 'starts with', 'ends with']
  return [...types, 'is empty', 'is not empty', 'is any of']
}

export function newCondition(field: Field): Condition {
  return { field, operator: operators(field)[0], value: '' }
}

export function validCondition(c: Condition) {
  if (noValue(c.operator)) return true
  const parts = c.operator === 'is any of' ? c.value.split(',') : [c.value]
  return parts.every(
    (part) =>
      part.trim() &&
      (!numeric(c.field) || Number.isFinite(Number(part))) &&
      (c.field !== 'date' ||
        (/^\d{4}-\d\d-\d\d$/.test(part.trim()) && toISODate(parseLocalDate(part.trim())) === part.trim())),
  )
}

export const tabs = ['Categories', 'Payees', 'Tags', 'Accounts', 'Flags'] as const
export type Tab = (typeof tabs)[number]
export const advanced = {
  bills: ['Bills & subscriptions', 'Not bills & subscriptions'],
  reports: ['Excluded in reports', 'Not excluded in reports'],
  plan: ['Excluded in spending plan', 'Not excluded in spending plan'],
  reviewed: ['Reviewed', 'Not reviewed'],
}
export type Advanced = keyof typeof advanced
export type Filters = {
  selected: Partial<Record<Tab, string[]>>
  advanced: Partial<Record<Advanced, boolean>>
  conditions: Condition[]
  join: 'And' | 'Or'
}
export const blank: Filters = { selected: {}, advanced: {}, conditions: [], join: 'And' }

export type FilterContext = {
  transactions: Transaction[]
  accountsById: Map<UUID, Account>
  categories: Category[]
  prefs?: Prefs
  recurringKeys?: Set<string>
  attachmentCounts?: Map<UUID, number>
  billLinks?: Set<string>
}

export function registerTagNames(t: Transaction) {
  return [...txnTags(t).map((tag) => tag.name), ...txnSplits(t).flatMap((split) => split.tag_names ?? [])]
}

function testValue(values: string[], c: Condition) {
  const normalized = values.map((v) => v.trim().toLowerCase()).filter(Boolean)
  const needle = c.value.trim().toLowerCase()
  if (noValue(c.operator)) return c.operator === 'is empty' ? !normalized.length : !!normalized.length
  const negated = ['does not contain', 'does not equal', '!=', 'is not'].includes(c.operator)
  const match = normalized.some((text) => {
    const a = numeric(c.field) ? Number(text) : text
    const b = numeric(c.field) ? Number(needle) : needle
    switch (c.operator) {
      case 'is any of':
        return needle.split(',').some((v) => a === (numeric(c.field) ? Number(v) : v.trim()))
      case 'contains':
      case 'does not contain':
        return text.includes(needle)
      case 'starts with':
        return text.startsWith(needle)
      case 'ends with':
        return text.endsWith(needle)
      case '>':
      case 'is after':
        return a > b
      case '<':
      case 'is before':
        return a < b
      case '>=':
      case 'is on or after':
        return a >= b
      case '<=':
      case 'is on or before':
        return a <= b
      default:
        return a === b
    }
  })
  return negated ? !match : match
}

export function filterRows(
  {
    transactions,
    accountsById,
    categories,
    prefs,
    recurringKeys,
    attachmentCounts,
    billLinks,
  }: FilterContext,
  filter: Filters,
) {
  const active = tabs.filter((tab) => filter.selected[tab]?.length)
  const criteria = (Object.keys(advanced) as Advanced[]).filter((k) => filter.advanced[k] !== undefined)
  if (!active.length && !criteria.length && !filter.conditions.length) return transactions
  const byId = new Map(categories.map((c) => [c.id, c]))
  const selected = new Map(active.map((tab) => [tab, new Set(filter.selected[tab])]))
  const allTransfers =
    selected.get('Categories')?.has('transfers') ||
    categories.some((c) => c.name.toLowerCase() === 'transfer' && selected.get('Categories')?.has(c.id))
  function inCategory(id: string | null) {
    const seen = new Set<string>()
    while (id && !seen.has(id)) {
      if (selected.get('Categories')?.has(id)) return true
      seen.add(id)
      id = byId.get(id)?.parent_id ?? null
    }
    return false
  }
  return transactions.filter((t) => {
    if (selected.has('Accounts') && !selected.get('Accounts')!.has(t.account_id)) return false
    if (selected.has('Payees') && !selected.get('Payees')!.has(displayName(t))) return false
    if (selected.has('Flags') && !selected.get('Flags')!.has(t.user_flag || 'None')) return false
    if (selected.has('Tags') && !registerTagNames(t).some((tag) => selected.get('Tags')!.has(tag)))
      return false
    if (selected.has('Categories')) {
      const match =
        (isTransfer(t) &&
          (allTransfers || selected.get('Categories')!.has('transfer:' + transferLabel(t)))) ||
        (hasSplits(t)
          ? txnSplits(t).some((s) => inCategory(s.category_id))
          : inCategory(t.category_id) ||
            (!t.category_id && !isTransfer(t) && selected.get('Categories')!.has('uncategorized')))
      if (!match) return false
    }
    const recurring = !!recurringKeys?.has(merchantKey(t))
    function state(key: Advanced): boolean {
      switch (key) {
        case 'bills':
          return (
            t.amount > 0 &&
            !isTransfer(t) &&
            (recurring || !!billLinks?.has(t.id) || t.categories?.name.toLowerCase() === 'mortgage')
          )
        case 'reviewed':
          return !!t.reviewed
        case 'reports':
          return !!(
            t.hidden ||
            isTransfer(t) ||
            excludedFromReports(t) ||
            t.categories?.exclude_from_reports ||
            txnSplits(t).some(
              (split) => split.exclude_from_reports || split.categories?.exclude_from_reports,
            ) ||
            prefs?.reports.includes(t.account_id) ||
            prefs?.transactionReports?.includes(t.id)
          )
        case 'plan':
          return !!(
            t.hidden ||
            isTransfer(t) ||
            t.exclude_from_totals ||
            txnSplits(t).some((split) => split.exclude_from_totals) ||
            prefs?.plan.includes(t.account_id) ||
            prefs?.transactionPlan?.includes(t.id)
          )
      }
    }
    if (!criteria.every((k) => state(k) === filter.advanced[k])) return false
    function values(key: Field, noValueForField: boolean): string[] {
      switch (key) {
        case 'date':
          return [t.effective_date]
        case 'account':
          return [transferAccount(accountsById.get(t.account_id))]
        case 'check':
          return [registerCheck(t)]
        case 'flag':
          return [t.user_flag ?? '']
        case 'reviewed':
          return [t.reviewed ? 'Reviewed' : 'Not reviewed']
        case 'status':
          return [t.pending ? 'Pending' : 'Cleared']
        case 'source':
          return [registerSource(t)]
        case 'statement':
          return [t.original_description || t.description || '']
        case 'payee':
          return [displayName(t)]
        case 'category':
          if (isTransfer(t)) return [transferLabel(t)]
          if (hasSplits(t))
            return txnSplits(t).map((s) => s.categories?.name || byId.get(s.category_id)?.name || '')
          return [t.categories?.name || byId.get(t.category_id || '')?.name || '']
        case 'split':
          return [hasSplits(t) ? 'Split' : '']
        case 'tags':
          return [t.need_want || '', t.spend_pattern || '']
        case 'customTags':
          return registerTagNames(t)
        case 'notes':
          return [t.notes || '', ...txnSplits(t).map((split) => split.notes || '')]
        case 'attachments':
          return [String(attachmentCounts?.get(t.id) || (noValueForField ? '' : 0))]
        case 'exclusion':
          return [
            state('plan') ? 'Spending Plan' : '',
            state('reports') ? 'Reports' : '',
            isTransfer(t) ? 'Transfer' : '',
            t.hidden ? 'Hidden' : '',
          ]
        case 'recurring':
          return [recurring ? 'Recurring' : '']
        case 'amount':
          return [String(Math.abs(t.amount))]
      }
    }
    const match = (c: Condition) => testValue(values(c.field, noValue(c.operator)), c)
    return (
      !filter.conditions.length ||
      (filter.join === 'And' ? filter.conditions.every(match) : filter.conditions.some(match))
    )
  })
}
