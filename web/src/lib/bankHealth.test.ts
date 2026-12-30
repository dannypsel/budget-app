import { describe, expect, it } from 'vitest'
import { bankHealth } from './bankHealth'

describe('connection health', () => {
  const item = { last_synced_at: '2026-01-01T00:00:00Z', is_syncing: false, sync_started_at: null }
  const now = Date.parse(item.last_synced_at)
  it('explains when cleanup is blocked', () => {
    expect(bankHealth({ ...item, reconciliation_issue: 'large_difference' }, now)).toContain('Cleanup was paused')
  })
  it('indicates stale data and clears on refresh', () => {
    expect(bankHealth(item, now + 86400000)).toContain('day old')
    expect(bankHealth(item, now)).toBeNull()
  })
  it('distinguishes active sync, interrupted sync and reauthorization', () => {
    const busy = { ...item, is_syncing: true, sync_started_at: item.last_synced_at }
    expect(bankHealth(busy, now)).toBe('Syncing…')
    expect(bankHealth(busy, now + 900000)).toContain('interrupted')
    expect(bankHealth({ ...item, sync_issue: 'reconnect' }, now)).toContain('Reconnect')
  })
})
