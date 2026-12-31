import { describe, expect, it } from 'vitest'
import { blankRule, ruleFormula } from '../src/lib/rules'
import type { ServerRule } from '../src/lib/api'

describe('ruleFormula', () => {
  const rule = (p: Partial<ServerRule>): ServerRule => ({ ...blankRule(), ...p })
  it('writes each kind of rule as the engine applies it', () => {
    expect(ruleFormula(rule({}))).toBe('RSI(14) < 30')
    expect(ruleFormula(rule({ metric: 'sma', period: 20, operator: '>', value: null, compare_metric: 'sma', compare_period: 50, value_unit: 'cross=1' }))).toBe('SMA(20) CROSSES ABOVE SMA(50)')
    expect(ruleFormula(rule({ metric: 'volume', period: null, operator: '>=', value: 1.5, compare_metric: 'volume_sma', compare_period: 20, value_unit: 'lag=1;ago=2' }))).toBe('VOL[-1] >= 1.5 x VOL_AVG(20)[-2]')
    expect(ruleFormula(rule({ metric: 'stop_loss_pct', period: null, rule_type: 'stop_loss', value: 4 }))).toBe('STOP = -4%')
    expect(ruleFormula(rule({ metric: 'unsupported', period: null, value: null }))).toBe('NOT TESTABLE')
  })
})
