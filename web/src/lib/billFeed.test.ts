import { expect, it } from 'vitest'
import { readBillCalendar, newBills } from './billFeed'
const calendar = (extra = '') =>
  [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:a',
    'SUMMARY:Power $1,0',
    ' 00.00',
    'DTSTART;VALUE=DATE:20260228',
    extra,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
it('reads an individual, folded bill and keeps the provider date', () => {
  expect(readBillCalendar(calendar()).rows).toEqual([
    { uid: 'a', name: 'Power', due: '2026-02-28', amount: 1000 },
  ])
})
it('holds back ambiguous, canceled, repeated and invalid entries', () => {
  for (const extra of [
    'STATUS:CANCELLED',
    'RRULE:FREQ=MONTHLY',
    'DESCRIPTION:Additional $10',
    'DTSTART:20260230',
  ])
    expect(readBillCalendar(calendar(extra)).skipped).toBe(1)
  expect(() => readBillCalendar('invalid')).toThrow()
})
it('preserves manual bills, ignores repeated imports and protects changed UIDs', () => {
  const { rows } = readBillCalendar(calendar())
  const imported = newBills([...rows, ...rows], 'a', [])
  expect(imported).toHaveLength(1)
  expect(newBills(rows, 'a', [{ ...imported[0], id: 'manual' }])).toEqual([])
  expect(newBills([{ ...rows[0], due: '2026-03-03' }], 'a', imported)).toEqual([])
})
