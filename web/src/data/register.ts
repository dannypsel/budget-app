import { supabase } from '@/lib/supabase'
import type { Transaction } from '@/types/domain'

export async function registerEdit(ids: string[], patch: Record<string, unknown>): Promise<string[]> {
  const { data, error } = await supabase.rpc('register_edit', { ids, patch })
  if (error) throw new Error(error.message)
  return data
}

export function inlinePatch(change: Partial<Transaction>) {
  const { transaction_tags, ...fields } = change
  delete fields.categories
  return transaction_tags
    ? { ...fields, tags: transaction_tags.flatMap(({ tags }) => (tags ? [tags.name] : [])), tag_mode: 'replace' }
    : fields
}

export async function routeTransfer(source_id: string, destination_id: string | null, peer_id: string | null) {
  const { error } = await supabase.rpc('register_route', { source_id, destination_id, peer_id })
  if (error) throw new Error(error.message)
}
