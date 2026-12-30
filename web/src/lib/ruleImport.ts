import type { Category, CategoryRule } from '@/types/domain'

export interface ImportedRule {
  source: 'statement' | 'payee'
  terms: string[]
  account: string | null
  category: string
  otherActions: string[]
}
export function parseRuleFile(raw: string): ImportedRule[] {
  const value = JSON.parse(raw)
  const text = (x: unknown) => typeof x === 'string' && !!x.trim() && x.length <= 500
  if (
    value?.version !== 1 ||
    !Array.isArray(value.rules) ||
    !value.rules.length ||
    value.rules.length > 500 ||
    !value.rules.every(
      (r: ImportedRule) =>
        r &&
        ['statement', 'payee'].includes(r.source) &&
        Array.isArray(r.terms) &&
        r.terms.length &&
        r.terms.every((t) => text(t) && !/\s/.test(t)) &&
        text(r.category) &&
        (r.account === null || text(r.account)) &&
        Array.isArray(r.otherActions) &&
        r.otherActions.every(text),
    )
  ) {
    throw new Error('Choose a valid PocketLens category rule file.')
  }
  return value.rules
}

export function mappedCategory(name: string, cats: Category[]) {
  const parts = name
    .toLowerCase()
    .split(':')
    .map((x) => x.trim())
  const matches = cats.filter(
    (c) =>
      c.is_active !== false &&
      c.name.toLowerCase() === parts.at(-1) &&
      (parts.length === 1 ||
        cats.find((parent) => parent.id === c.parent_id)?.name.toLowerCase() === parts.at(-2)),
  )
  return matches.length === 1 ? matches[0].id : ''
}

export function toRule(row: ImportedRule, categoryId: string, accountId: string) {
  if (!categoryId || (row.account !== null && !accountId)) return null
  return {
    keyword: row.terms.join(' '),
    match_source: row.source,
    match_account_id: row.account === null ? null : accountId,
    category_id: categoryId,
  }
}

export function ruleKey(r: Pick<CategoryRule, 'keyword' | 'match_source' | 'match_account_id'>) {
  return JSON.stringify([
    r.match_source ?? 'keyword',
    r.match_account_id ?? null,
    r.keyword.toLowerCase().trim().split(/\s+/).sort(),
  ])
}
