import { describe, expect, it } from 'vitest'
import { holdingWindow, sizePosition } from '../src/lib/risk'

describe('automatic position size', () => {
  it('puts 1% of the capital at risk', () => {
    expect(sizePosition(1_000_000, 1, 5)).toEqual({ positionPct: 20, allocated: 200_000, maxRisk: 10_000, riskPct: 1, capped: false })
    expect(sizePosition(1_000_000, 1, 3)?.positionPct).toBe(33.33)
    expect(sizePosition(500_000, 2, 8)).toMatchObject({ positionPct: 25, allocated: 125_000, maxRisk: 10_000 })
  })
  it('never invests more than the capital, and then says what is really at risk', () => {
    expect(sizePosition(1_000_000, 1, 0.5)).toEqual({ positionPct: 100, allocated: 1_000_000, maxRisk: 5_000, riskPct: 0.5, capped: true })
    expect(sizePosition(1_000_000, 1, 1)).toMatchObject({ positionPct: 100, capped: false })
  })
  it('has no answer without a stop-loss or capital', () => {
    for (const [capital, stop] of [[1e6, 0], [1e6, NaN], [1e6, 100], [0, 5]]) expect(sizePosition(capital, 1, stop)).toBeNull()
  })
})

describe('trading style', () => {
  it('starts from the period in the document and keeps its exact days', () => {
    expect([1, 2, 20, 21, 25].map(d => holdingWindow(d, null)).map(h => [h.style, h.days])).toEqual([['intraday', 1], ['swing', 2], ['swing', 20], ['positional', 21], ['positional', 25]])
  })
  it('uses the preset once a style is picked, and swing trading when nothing is known', () => {
    expect(holdingWindow(25, 'positional')).toEqual({ style: 'positional', days: 60, fromDocument: false })
    expect(holdingWindow(25, 'intraday').days).toBe(1)
    expect(holdingWindow(null, null)).toEqual({ style: 'swing', days: 10, fromDocument: false })
  })
})
