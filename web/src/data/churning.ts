import { localRecords, subPreview } from './subPreview'
// Churning tracker storage: cards, signup bonuses, and card credits.
// Direct PostgREST; every query explicitly filters user_id to the caller, and
// RLS (user_id = auth.uid()) remains as defense in depth.
//
// Money convention (see lib/money.ts): Transaction.amount > 0 = spend/outflow,
// amount < 0 = income/inflow.

import { supabase } from '@/lib/supabase'
import { spendBreakdown, type Charge } from '@/lib/churnActivity'
import type {
  ChurnBonus,
  ChurnBonusInsert,
  ChurnCard,
  ChurnCardInsert,
  ChurnCredit,
  ChurnCreditInsert,
  UUID,
} from '@/types/domain'


/** The signed-in user's id, or throw. Every new-table query scopes to this —
 *  RLS stays on as defense in depth, but the client never relies on it alone. */
async function requireUserId(): Promise<string> {
  const { data: auth } = await supabase.auth.getUser()
  const userId = auth.user?.id
  if (!userId) throw new Error('Not signed in')
  return userId
}

export async function saveCardSetup(input: {
  target: UUID | null
  expected_account: UUID | null
  fields: ChurnCardInsert
  manual: boolean
  offer: (Pick<ChurnBonus, 'spend_required' | 'spend_start_date' | 'spend_by_date' | 'bonus_value'> & { id: UUID | null }) | null
}) {
  if (subPreview) {
    if (input.manual || input.offer) throw new Error('Combined setup requires a transaction database.')
    if (input.target) return updateChurnCard(input.target, input.fields)
    return createChurnCard(input.fields)
  }
  const { error } = await supabase.rpc('save_card_setup', input)
  if (error) throw error
}

export async function enableManualCard(card: UUID) {
  if (subPreview) throw new Error('Manual tracking requires a transaction database.')
  const { error } = await supabase.rpc('enable_manual_card', { card })
  if (error) throw new Error(error.message)
}

// ── cards ───────────────────────────────────────────────────────────────────

/** All of the caller's tracked cards, newest first. */
export async function fetchChurnCards(): Promise<ChurnCard[]> {
  const userId = await requireUserId()
  const { data, error } = await supabase
    .from('churn_cards')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (error) throw error
  if (subPreview) return localRecords<ChurnCard>(userId,'cards').read((data ?? []) as ChurnCard[])
  return (data ?? []) as ChurnCard[]
}

export async function fetchChurnCard(id: UUID): Promise<ChurnCard | null> {
  if (subPreview) return (await fetchChurnCards()).find(c=>c.id===id) ?? null
  const userId = await requireUserId()
  const { data, error } = await supabase
    .from('churn_cards')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return (data as ChurnCard | null) ?? null
}

export async function createChurnCard(card: ChurnCardInsert): Promise<ChurnCard> {
  const userId = await requireUserId()
  if (subPreview) return localRecords<ChurnCard>(userId,'cards').add(card)
  const { data, error } = await supabase
    .from('churn_cards')
    .insert({ ...card, user_id: userId })
    .select()
    .single()
  if (error) throw error
  return data as ChurnCard
}

export async function updateChurnCard(id: UUID, patch: Partial<ChurnCardInsert>): Promise<void> {
  const userId = await requireUserId()
  if (subPreview) return localRecords<ChurnCard>(userId,'cards').put(id,patch)
  const { error } = await supabase.from('churn_cards').update(patch).eq('id', id).eq('user_id', userId)
  if (error) throw error
}

export async function deleteChurnCard(id: UUID): Promise<void> {
  const userId = await requireUserId()
  if (subPreview) return localRecords<ChurnCard>(userId,'cards').put(id,null)
  const { error } = await supabase.from('churn_cards').delete().eq('id', id).eq('user_id', userId)
  if (error) throw error
}

// ── bonuses ─────────────────────────────────────────────────────────────────

/** A card's bonuses, nearest spend-by date first. */
export async function fetchChurnBonuses(cardId: UUID): Promise<ChurnBonus[]> {
  if (subPreview) return (await fetchAllChurnBonuses()).filter(b=>b.card_id===cardId)
  const userId = await requireUserId()
  const { data, error } = await supabase
    .from('churn_bonuses')
    .select('*,bonus_monitors(account_id,start_date,end_date,target_cents,spend_cents,at_risk,late_ids)')
    .eq('card_id', cardId)
    .eq('user_id', userId)
    .order('spend_by_date', { ascending: true })
  if (error) throw error
  return (data ?? []) as ChurnBonus[]
}

/** All of the caller's bonuses (deadlines widget), joined to their card names. */
export async function fetchAllChurnBonuses(): Promise<ChurnBonus[]> {
  const userId = await requireUserId()
  const { data, error } = await supabase
    .from('churn_bonuses')
    .select(subPreview ? '*, churn_cards(card_name)' : '*,churn_cards(card_name),bonus_monitors(account_id,start_date,end_date,target_cents,spend_cents,at_risk,late_ids)')
    .eq('user_id', userId)
    .order('spend_by_date', { ascending: true })
    .overrideTypes<ChurnBonus[], { merge: false }>()
  if (error) throw error
  if (subPreview) return localRecords<ChurnBonus>(userId,'bonuses').read((data ?? []) as ChurnBonus[])
  return (data ?? []) as ChurnBonus[]
}

export async function createChurnBonus(bonus: ChurnBonusInsert): Promise<ChurnBonus> {
  const userId = await requireUserId()
  if (subPreview) return localRecords<ChurnBonus>(userId,'bonuses').add({status:'in_progress', ...bonus})
  const { data, error } = await supabase
    .from('churn_bonuses')
    .insert({ ...bonus, user_id: userId })
    .select()
    .single()
  if (error) throw error
  return data as ChurnBonus
}

export async function updateChurnBonus(id: UUID, patch: Partial<ChurnBonusInsert>): Promise<void> {
  const userId = await requireUserId()
  if (subPreview) return localRecords<ChurnBonus>(userId,'bonuses').put(id,patch)
  const { error } = await supabase.from('churn_bonuses').update(patch).eq('id', id).eq('user_id', userId)
  if (error) throw error
}

export async function deleteChurnBonus(id: UUID): Promise<void> {
  const userId = await requireUserId()
  if (subPreview) return localRecords<ChurnBonus>(userId,'bonuses').put(id,null)
  const { error } = await supabase.from('churn_bonuses').delete().eq('id', id).eq('user_id', userId)
  if (error) throw error
}

// ── credits ─────────────────────────────────────────────────────────────────

/** A card's credits, soonest reset first. */
/** Hidden credits are excluded everywhere by default (they have their own
 *  restore list in Settings). Pass includeHidden to see them. */
export async function fetchChurnCredits(
  cardId: UUID,
  opts: { includeHidden?: boolean } = {},
): Promise<ChurnCredit[]> {
  const userId = await requireUserId()
  let q = supabase.from('churn_credits').select('*').eq('card_id', cardId).eq('user_id', userId)
  if (!opts.includeHidden) q = q.or('is_hidden.is.false,is_hidden.is.null')
  const { data, error } = await q.order('reset_date', { ascending: true, nullsFirst: false })
  if (error) throw error
  return (data ?? []) as ChurnCredit[]
}

export async function createChurnCredit(credit: ChurnCreditInsert): Promise<ChurnCredit> {
  const userId = await requireUserId()
  const { data, error } = await supabase
    .from('churn_credits')
    .insert({ ...credit, user_id: userId })
    .select()
    .single()
  if (error) throw error
  return data as ChurnCredit
}

/** Every credit across the caller's cards (deadlines widget, attention section),
 *  joined to their card names. */
/** All of the caller's credits with card names joined. Hidden credits are
 *  excluded by default — pass includeHidden to see them (Settings restore list). */
export async function fetchAllChurnCredits(
  opts: { includeHidden?: boolean } = {},
): Promise<ChurnCredit[]> {
  const userId = await requireUserId()
  let q = supabase
    .from('churn_credits')
    .select('*, churn_cards(card_name)')
    .eq('user_id', userId)
  if (!opts.includeHidden) q = q.or('is_hidden.is.false,is_hidden.is.null')
  const { data, error } = await q.order('reset_date', { ascending: true, nullsFirst: false })
  if (error) throw error
  return (data ?? []) as ChurnCredit[]
}

/** Hidden credits only — the Settings restore list. */
export async function fetchHiddenChurnCredits(): Promise<ChurnCredit[]> {
  const userId = await requireUserId()
  const { data, error } = await supabase
    .from('churn_credits')
    .select('*, churn_cards(card_name)')
    .eq('user_id', userId)
    .eq('is_hidden', true)
    .order('credit_name', { ascending: true })
  if (error) throw error
  return (data ?? []) as ChurnCredit[]
}

export async function updateChurnCredit(id: UUID, patch: Partial<ChurnCreditInsert>): Promise<void> {
  const userId = await requireUserId()
  const { error } = await supabase.from('churn_credits').update(patch).eq('id', id).eq('user_id', userId)
  if (error) throw error
}

export async function deleteChurnCredit(id: UUID): Promise<void> {
  const userId = await requireUserId()
  const { error } = await supabase.from('churn_credits').delete().eq('id', id).eq('user_id', userId)
  if (error) throw error
}

// ── auto-detection ──────────────────────────────────────────────────────────

const BACKEND = import.meta.env.VITE_BACKEND_URL as string

/** Ask the backend to scan recent transactions for matches against the caller's
 *  auto-detect-enabled credits (POST /credits/detect). Returns how many credits
 *  were newly marked used. Best-effort: callers wrap in try/catch so a backend
 *  hiccup (or a not-yet-deployed endpoint) never breaks the surrounding flow. */
export async function detectCreditsAfterImport(): Promise<number> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return 0
  const res = await fetch(`${BACKEND}/credits/detect`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) return 0
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const n =
    body == null
      ? 0
      : Array.isArray(body)
        ? body.length
        : Number(body.detected ?? body.count ?? body.matched ?? 0)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

// ── qualifying spend ────────────────────────────────────────────────────────

/** Net qualifying spend on the card's linked account inside the bonus window:
 *  purchases minus refunds (issuer benefits and payments excluded), with
 *  the card's annual-fee charge always excluded.
 *  Include active pending purchases and refunds in the same total as posted activity. */
export async function fetchQualifyingSpend(opts: {
  accountId: UUID
  startDate: string // yyyy-MM-dd, inclusive
  endDate: string // yyyy-MM-dd, inclusive
  annualFee?: number | string | null
}): Promise<number> {
  const rows = await cardActivity(opts.accountId, opts.startDate, opts.endDate)
  return spendBreakdown(rows, opts.startDate, opts.endDate, opts.annualFee).qualifying
}

export interface QualifyingWindow {
  /** Caller-chosen key (bonus id); the result map is keyed by it. */
  key: string
  accountId: UUID
  startDate: string // yyyy-MM-dd, inclusive
  endDate: string // yyyy-MM-dd, inclusive
  /** Card's annual fee — its charge is always excluded from qualifying spend. */
  annualFee?: number | string | null
}

/** Qualifying spend for several (account, window) pairs with the same
 *  exclusions as fetchQualifyingSpend (net of refunds, pending
 *  included, annual-fee charge excluded).
 *  One query per distinct account covers the union of its windows;
 *  per-window sums are computed client-side. Returns a map from the
 *  caller's key → qualifying spend (0 when unknown). */
export async function fetchQualifyingSpendBatch(
  windows: QualifyingWindow[],
): Promise<Map<string, number>> {
  const totals = new Map<string, number>(windows.map((w) => [w.key, 0]))
  if (windows.length === 0) return totals

  const byAccount = new Map<UUID, { start: string; end: string; list: QualifyingWindow[] }>()
  for (const w of windows) {
    const cur = byAccount.get(w.accountId)
    if (!cur) {
      byAccount.set(w.accountId, { start: w.startDate, end: w.endDate, list: [w] })
    } else {
      if (w.startDate < cur.start) cur.start = w.startDate
      if (w.endDate > cur.end) cur.end = w.endDate
      cur.list.push(w)
    }
  }

  for (const [accountId, { start, end, list }] of byAccount) {
    const rows = await cardActivity(accountId, start, end)
    for (const w of list)
      totals.set(w.key, spendBreakdown(rows, w.startDate, w.endDate, w.annualFee).qualifying)
  }
  return totals
}

// Narrow, paged reads for the active card and its evidence. Authorizations
// use effective_date for SUBs, statement credits use their posting date.
export async function cardActivity(account: string, start: string, end: string) {
  const user = await requireUserId()
  const rows: Charge[] = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase
      .from('transactions')
      .select(
        'id,account_id,date,effective_date,merchant_name,description,original_description,amount,pending,exclude_from_totals,transfer_group_id,transfer_kind,transfer_reference,hidden,pending_retired,categories(name),transaction_splits(id,amount,categories(name))',
      )
      .eq('user_id', user)
      .eq('account_id', account)
      .or(
        `and(effective_date.gte.${start},effective_date.lte.${end}),and(date.gte.${start},date.lte.${end})`,
      )
      .order('date', { ascending: false })
      .order('id')
      .range(offset, offset + 499)
      // Both category joins are many-to-one. The untyped client infers arrays.
      .overrideTypes<Charge[], { merge: false }>()
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < 500) return rows
  }
}

// Include inactive feeds so an older card never appears unlinked. Limit the
// embedded relation per account, not across the household's entire history.
export async function fetchCardAccounts() {
  const userId = await requireUserId()
  const { data, error } = await supabase.from('accounts')
    .select('id,name,official_name,mask,is_active,plaid_item_id,plaid_account_id,created_at,transactions(date)')
    .eq('user_id', userId)
    .eq('type', 'credit')
    .eq('transactions.pending', false)
    .not('transactions.plaid_transaction_id', 'like', 'manual:*')
    .not('transactions.plaid_transaction_id', 'like', 'csv:*')
    .not('transactions.plaid_transaction_id', 'like', 'simplifi-*')
    .order('date', { referencedTable: 'transactions' })
    .limit(1, { referencedTable: 'transactions' })
    .order('name')
  if (error) throw error
  return (data ?? []).map(({ transactions, ...account }) => ({
    ...account, firstPosted: transactions[0]?.date as string | undefined,
  }))
}

// Discover products without templates in one query, without loading each
// account's full purchase history. The same per-card matcher validates labels.
export async function benefitPostings(accounts: string[], start: string, end: string) {
  const user = await requireUserId()
  const rows: Charge[]=[]
  for(let offset=0;;offset+=500){
    const {data,error}=await supabase.from('transactions')
      .select('id,account_id,date,effective_date,merchant_name,description,original_description,amount,pending,exclude_from_totals,transfer_group_id,transfer_kind,transfer_reference,hidden,pending_retired')
      .eq('user_id',user).in('account_id',accounts).eq('pending',false).lt('amount',0)
      .gte('date',start).lte('date',end)
      .or('description.ilike.*credit*,merchant_name.ilike.*credit*,original_description.ilike.*credit*,original_description.ilike.*reimbursement*,description.ilike.*reimbursement*,merchant_name.ilike.*reimbursement*')
      .order('id').range(offset,offset+499).overrideTypes<Charge[],{merge:false}>()
    if(error) throw error
    rows.push(...(data || []))
    if(!data || data.length<500) return rows
  }
}
