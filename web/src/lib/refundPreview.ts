import { useSyncExternalStore } from 'react'
import { subPreview } from '@/data/subPreview'

// An ephemeral inbox item for the local simulator. Never insert a test event
// into the authenticated notification feed.
let sample: { body: string; read: boolean } | null = null
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function setRefundPreview(body: string | null, read = false) {
  if (!subPreview) return
  sample = body ? { body, read } : null
  listeners.forEach((fn) => fn())
}
export function useRefundPreview() {
  return useSyncExternalStore(subscribe, () => sample)
}
