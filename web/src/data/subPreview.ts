// Dev-only overlay. Never mutate the live card or bonus tables during sign-off.
import type { ChurnCard, ChurnBonus } from '@/types/domain'
export const subPreview = import.meta.env.DEV && !!import.meta.env.VITE_SUB_PREVIEW
export function localRecords<T extends ChurnCard | ChurnBonus>(
  user: string,
  table: 'cards' | 'bonuses',
) {
  const key = 'pl-sub-preview-v1:' + user + ':' + table
  const changes: Record<string, Partial<T> | null> = JSON.parse(localStorage.getItem(key) || '{}')
  function put(id: string, patch: Partial<T> | null) {
    changes[id] = patch ? { ...changes[id], ...patch } : null
    localStorage.setItem(key, JSON.stringify(changes))
  }
  return {
    put,
    add(data: Partial<T>) {
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...data } as T
      put(row.id, row)
      return row
    },
    read(rows: T[]) {
      const map = new Map(rows.map((row) => [row.id, row]))
      if (table === 'cards') {
        const claimed = new Set((rows as ChurnCard[]).map((c) => c.account_id))
        for (const card of JSON.parse(import.meta.env.VITE_SUB_PREVIEW || '[]')) {
          if (card.user_id === user && !claimed.has(card.account_id)) map.set(card.id, card)
        }
      }
      for (const [id, patch] of Object.entries(changes)) {
        if (!patch) map.delete(id)
        else if (map.has(id) || patch.id) map.set(id, { ...map.get(id), ...patch } as T)
      }
      return [...map.values()]
    },
  }
}
