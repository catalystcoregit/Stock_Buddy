import { describe, expect, it } from 'vitest'
import { blankRule, needsReview } from '../src/lib/rules'

describe('needsReview', () => {
  it('asks for a decision on unclear and untestable rules until the user has made one', () => {
    expect(needsReview(blankRule())).toBe(false)
    expect(needsReview({ ...blankRule(), ambiguous: true })).toBe(true)
    expect(needsReview({ ...blankRule(), metric: 'unsupported' })).toBe(true)
    expect(needsReview({ ...blankRule(), metric: 'unsupported', ambiguous: true, user_acknowledged: true })).toBe(false)
  })
})
