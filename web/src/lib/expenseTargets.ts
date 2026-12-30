import type { Ledger } from './planLedger'
export type TargetRule = { amount: number; nickname: string; rollover: boolean }
export type TargetEdit =
  | { kind: 'month' | 'rollover'; amount: number }
  | { kind: 'release' | 'restore' | 'skip' | 'end' }
  | { kind: 'series'; category: string; rule: TargetRule }

// A rule starts in its selected month. Null ends it without rewriting past plans.
export function rulesAt(plan: Ledger, start: string) {
  const rules = new Map<string, TargetRule | null>()
  for (const key of Object.keys(plan.months).sort()) {
    if (key > start) break
    for (const [name, rule] of Object.entries(plan.months[key].rules ?? {})) rules.set(name, rule)
  }
  return rules
}

export function editTarget(plan: Ledger, start: string, name: string, edit: TargetEdit): Ledger {
  const months = { ...plan.months }
  const pref = { ...months[start] }
  months[start] = pref
  const reset = (category: string) => {
    pref.release = pref.release?.filter((n) => n !== category)
    pref.skip = pref.skip?.filter((n) => n !== category)
    pref.carry = { ...pref.carry }
    delete pref.carry[category]
  }
  if (edit.kind === 'rollover') {
    pref.rollover = { ...pref.rollover, [name]: edit.amount }
  } else if (edit.kind === 'month') {
    reset(name)
    pref.people = { ...pref.people, [name]: edit.amount }
  } else if (edit.kind === 'skip' || edit.kind === 'release' || edit.kind === 'restore') {
    reset(name)
    if (edit.kind === 'skip') pref.skip = [...(pref.skip ?? []), name]
    if (edit.kind === 'release') pref.release = [...(pref.release ?? []), name]
  } else if (edit.kind === 'series' || edit.kind === 'end') {
    const category = edit.kind === 'series' ? edit.category : name
    for (const n of new Set([name, category])) {
      reset(n)
      // Clear later overrides on a removed series so they cannot revive it.
      for (const key of Object.keys(months)) {
        if (key < start) continue
        const m = key === start ? pref : { ...months[key] }
        months[key] = m
        m.rules = { ...m.rules }
        delete m.rules[n]
        if (key === start || n !== category || edit.kind === 'end') {
          m.people = { ...m.people }
          delete m.people[n]
        }
        if (n !== category || edit.kind !== 'series' || !edit.rule.rollover) {
          m.rollover = { ...m.rollover }
          delete m.rollover[n]
          m.carry = { ...m.carry }
          delete m.carry[n]
        }
      }
    }
    pref.rules = { ...pref.rules, [name]: null }
    if (edit.kind === 'series') pref.rules[category] = edit.rule
  }
  return { ...plan, months }
}

export function historyStart(plan: Ledger | null, start: string) {
  if (!plan || !Array.from(rulesAt(plan, start).values()).some((r) => r?.rollover)) return ''
  return (
    Object.keys(plan.months)
      .sort()
      .find(
        (k) => k < start && Object.values(plan.months[k].rules ?? {}).some((r) => r?.rollover),
      ) ?? ''
  )
}
