import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAccounts } from '@/data/hooks'
import { supabase } from '@/lib/supabase'
import { mappedCategory, parseRuleFile, ruleKey, toRule, type ImportedRule } from '@/lib/ruleImport'
import type { Category, CategoryRule } from '@/types/domain'

type Draft = { row: ImportedRule; category: string; account: string; selected: boolean }
export function RuleImport({
  categories,
  rules,
  refresh,
}: {
  categories: Category[]
  rules: CategoryRule[]
  refresh: () => void
}) {
  const { data: accounts = [] } = useAccounts()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const active = categories.filter((c) => c.is_active !== false)
  const existing = new Set(rules.map(ruleKey))
  const selected = drafts.flatMap((d) => {
    if (!d.selected) return []
    const rule = toRule(d.row, d.category, d.account)
    return rule ? [rule] : []
  })
  const keys = selected.map(ruleKey)
  const conflict = new Set(keys).size !== keys.length || keys.some((k) => existing.has(k))
  function change(i: number, patch: Partial<Draft>) {
    setDrafts((ds) => ds.map((d, n) => (n === i ? { ...d, ...patch } : d)))
  }
  async function save() {
    if (!selected.length || conflict || saving) return
    setSaving(true)
    try {
      const { error } = await supabase.from('category_rules').insert(selected)
      if (error) throw error
      setMessage(
        'Imported ' +
          selected.length +
          ' category rules. Existing transactions were left unchanged.',
      )
      setDrafts((ds) => ds.filter((d) => !d.selected))
      refresh()
    } catch {
      setMessage(
        'Could not confirm the import. Refresh your rules and check that the rule scope migration is installed before retrying.',
      )
    } finally {
      setSaving(false)
    }
  }
  return (
    <details className="card-surface min-w-0 p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Import Simplifi category rules</summary>
      <p className="my-3">
        Choose the private converted JSON file. Review each category and account. All listed terms
        must appear in the selected field. Quicken names use the PocketLens payee, which may differ.
        Only category actions are imported.
      </p>
      <input
        aria-label="Category rule file"
        className="max-w-full"
        type="file"
        accept=".json"
        disabled={saving}
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (!file) return
          e.target.value = ''
          setDrafts([])
          try {
            if (file.size > 1000000) throw new Error()
            const rows = parseRuleFile(await file.text())
            setDrafts(
              rows.map((row) => ({
                row,
                category: mappedCategory(row.category, active),
                account: '',
                selected: false,
              })),
            )
            setMessage(rows.length + ' rules loaded for review. Nothing has been saved.')
          } catch {
            setMessage('Choose a valid converted category rule file under 1 MB.')
          }
        }}
      />
      <p role="status" className="my-2">
        {message}
      </p>
      {!!drafts.length && (
        <fieldset disabled={saving} className="min-w-0">
          <div className="max-h-[50vh] divide-y overflow-y-auto">
            {drafts.map(({ row, account, category, selected: checked }, i) => {
              const candidate = toRule(row, category, account)
              const duplicate = candidate && existing.has(ruleKey(candidate))
              return (
                <div key={i} className="grid min-w-0 gap-2 py-3 sm:grid-cols-2">
                  <label className="break-words">
                    <input
                      type="checkbox"
                      disabled={!candidate || !!duplicate}
                      checked={checked}
                      onChange={(e) => change(i, { selected: e.target.checked })}
                    />{' '}
                    {row.source === 'statement' ? 'Statement' : 'Payee'} · {row.terms.join(' + ')}
                    {duplicate && <strong> · Already exists</strong>}
                  </label>
                  <div className="grid min-w-0 gap-1">
                    <label>
                      Category · {row.category}
                      <select
                        className="block w-full rounded border bg-background p-2"
                        value={category}
                        onChange={(e) => change(i, { category: e.target.value, selected: false })}
                      >
                        <option value="">Choose category</option>
                        {active.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {row.account && (
                      <label>
                        Account · {row.account}
                        <select
                          className="block w-full rounded border bg-background p-2"
                          value={account}
                          onChange={(e) => change(i, { account: e.target.value, selected: false })}
                        >
                          <option value="">Choose matching account</option>
                          {accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} {a.mask}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {!!row.otherActions.length && (
                      <small>Skipped actions · {row.otherActions.join(' ')}</small>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          {conflict && (
            <p role="alert">Two selected rules have the same conditions. Keep one per match.</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() =>
                setDrafts((ds) =>
                  ds.map((d) => {
                    const r = toRule(d.row, d.category, d.account)
                    return {
                      ...d,
                      selected:
                        !!r &&
                        !existing.has(ruleKey(r)) &&
                        d.row.source === 'statement' &&
                        d.row.account === null &&
                        !d.row.otherActions.length &&
                        d.category === mappedCategory(d.row.category, active),
                    }
                  }),
                )
              }
            >
              Select simple statement matches
            </Button>
            <Button disabled={!selected.length || conflict} onClick={save}>
              Import {selected.length} selected
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDrafts([])
                setMessage('')
              }}
            >
              Cancel
            </Button>
          </div>
        </fieldset>
      )}
    </details>
  )
}
