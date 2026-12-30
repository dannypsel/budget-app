import type { Bill } from './reviewPrefs'

export type DraftBill = Omit<Bill, 'account' | 'id'> & { uid: string }

// Read a bounded snapshot only. Never follow calendar links or execute alarms.
// Use the biller's written day, including for events with a timezone parameter.
export function readBillCalendar(source: string) {
  if (source.length > 512000) throw Error('Choose a calendar smaller than 500 KB.')
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r?\n[ \t]/g, '')
    .trim()
    .split(/\r?\n/)
  if (lines[0] !== 'BEGIN:VCALENDAR' || lines.at(-1) !== 'END:VCALENDAR')
    throw Error('Choose an iCalendar (.ics) file.')
  let event: Record<string, string> | undefined
  let nested = 0
  const rows: DraftBill[] = []
  let skipped = 0
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      if (event) throw Error('Unexpected nested calendar events.')
      event = Object.create(null)
      nested = 0
      continue
    }
    if (!event) continue
    if (line === 'END:VEVENT') {
      const data = event
      event = undefined
      const date = /^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z?)?$/.exec(data.DTSTART ?? '')
      const due = date ? date[1] + '-' + date[2] + '-' + date[3] : ''
      const summary = (data.SUMMARY ?? '').replace(/\\([,;\\])/g, '$1').trim()
      const values = Array.from(
        (summary + ' ' + (data.DESCRIPTION ?? '')).matchAll(
          /(?:\$|\bUSD\s+)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\d.,])/gi,
        ),
      )
      const name = summary.replace(/(?:\$|\bUSD\s+)\s*[\d,.]+/gi, '').trim()
      const amount =
        values.length === 1
          ? Number(values[0][1].replaceAll(',', '') + '.' + (values[0][2] ?? '00'))
          : 0
      if (
        data.RRULE ||
        data.RDATE ||
        data['RECURRENCE-ID'] ||
        data.STATUS === 'CANCELLED' ||
        !date ||
        !Number.isFinite(Date.parse(due)) ||
        new Date(due).toISOString().slice(0, 10) !== due ||
        !name ||
        name.length > 200 ||
        !data.UID ||
        data.UID.length > 512 ||
        amount <= 0 ||
        amount > 1000000000
      ) {
        skipped++
        continue
      }
      rows.push({ uid: data.UID, name, due, amount })
      if (rows.length > 250) throw Error('Select a smaller calendar with up to 250 bills.')
      continue
    }
    if (line.startsWith('BEGIN:')) nested++
    if (line.startsWith('END:')) nested--
    if (nested !== 0) continue
    const colon = line.indexOf(':')
    if (colon > 0)
      event[line.slice(0, colon).split(';')[0].toUpperCase()] = line.slice(colon + 1).trim()
  }
  if (event) throw Error('Incomplete calendar event.')
  return { rows, skipped }
}

export function newBills(drafts: DraftBill[], account: string, existing: Bill[]) {
  const bills: Bill[] = []
  for (const { uid, ...data } of drafts) {
    const id = 'ics-' + account + '-' + encodeURIComponent(uid)
    const duplicate = [...existing, ...bills].some(
      (b) =>
        b.id === id ||
        (b.account === account &&
          b.due === data.due &&
          b.name.trim().toLowerCase() === data.name.trim().toLowerCase()),
    )
    if (!duplicate) bills.push({ id, account, ...data })
  }
  return bills
}
