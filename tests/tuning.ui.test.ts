import { describe, expect, it } from 'vitest'
import { documentExits, isCustomized } from '../src/lib/tuning'

const params = { targetPct: 6, stopLossPct: 4, maxHoldingDays: 10, conflictResolution: 'target_first', exitBasis: 'intraday' } as const

describe('tuning after the baseline', () => {
  it('notices a changed document value, and nothing after it is changed back', () => {
    const doc = documentExits(params)
    expect(doc).toEqual({ target: 6, stop: 4, conflict: 'target' })
    expect(isCustomized(doc, { target: 6, stop: 4, conflict: 'target' })).toBe(false)
    expect(isCustomized(doc, { target: 9, stop: 4, conflict: 'target' })).toBe(true)
    expect(isCustomized(doc, { target: 6, stop: 4, conflict: 'stop' })).toBe(true)
  })
  it('ignores values the document never stated', () => {
    const doc = documentExits({ ...params, targetPct: null, conflictResolution: null })
    expect(doc).toEqual({ stop: 4 })
    expect(isCustomized(doc, { target: 99, stop: 4, conflict: 'stop' })).toBe(false)
    expect(documentExits(undefined)).toEqual({})
  })
})
