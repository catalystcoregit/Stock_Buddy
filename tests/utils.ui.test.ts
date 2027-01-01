import { describe, expect, it } from 'vitest'
import { fmtDate, localIso } from '../src/lib/utils'

describe('dates', () => {
  it('uses the calendar date where the user is, also just after midnight', () => {
    expect(localIso(new Date(2026, 0, 5, 0, 10))).toBe('2026-01-05')
    expect(localIso(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
  })
  it('never prints "Invalid Date"', () => {
    expect(fmtDate('')).toBe('n/a')
    expect(fmtDate('not a date')).toBe('n/a')
    expect(fmtDate('2026-01-05')).toBe('05 Jan 2026')
  })
})
