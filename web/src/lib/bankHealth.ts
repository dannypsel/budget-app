import type { PlaidItem } from '@/types/domain'

type Health = Pick<PlaidItem, 'last_synced_at' | 'sync_started_at' | 'is_syncing' | 'sync_issue' | 'reconciliation_issue'>

export function bankHealth(item: Health, now = Date.now()): string | null {
  if (item.is_syncing) {
    const start = Date.parse(item.sync_started_at ?? '')
    return now - start >= 15 * 60_000 ? 'Refresh interrupted. Sync again.' : 'Syncing…'
  }
  switch (item.sync_issue) {
    case 'reconnect': return 'Sign-in required. Expand this connection and choose Reconnect.'
    case 'retry': return 'Refresh failed. Try Sync again.'
    case 'preparing': return 'Bank history is being prepared. Sync again later.'
    case 'missing_account': return 'Missing account. Check bank permissions, then run Full sync.'
  }
  switch (item.reconciliation_issue) {
    case 'empty_snapshot': return 'The bank returned no history. Existing entries were kept. Sync again later.'
    case 'large_difference': return 'The bank returned less history than expected. Cleanup was paused to protect your entries. Sync again later.'
    case 'unknown_account':
    case 'no_accounts': return 'Some accounts could not be matched. Check which accounts are shared with PocketLens.'
    case 'interrupted':
    case 'failed': return 'History check incomplete. Sync again later.'
  }
  if (item.last_synced_at && now - Date.parse(item.last_synced_at) >= 24 * 3_600_000)
    return 'Over a day old. Sync to update.'
  return null
}
