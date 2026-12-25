import type { ServerRule } from './api'

export const metricLabel: Record<string, string> = {
  close: 'Closing price', open: 'Opening price', high: 'Day high', low: 'Day low', volume: 'Volume', sma: 'Simple moving average', ema: 'Exponential moving average', rsi: 'RSI',
  macd: 'MACD line', macd_signal: 'MACD signal line', macd_hist: 'MACD histogram', bb_upper: 'Upper Bollinger Band', bb_middle: 'Middle Bollinger Band', bb_lower: 'Lower Bollinger Band',
  atr: 'ATR', roc: 'Price change %', highest_high: 'Highest high of previous days', lowest_low: 'Lowest low of previous days', volume_sma: 'Average volume of previous days',
  pe_ratio: 'P/E ratio', pb_ratio: 'P/B ratio', roe: 'Return on equity', debt_to_equity: 'Debt-to-equity', revenue_growth: 'Revenue growth',
  dividend_yield: 'Dividend yield', target_pct: 'Profit target', stop_loss_pct: 'Stop-loss', max_holding_days: 'Max holding period', conflict_resolution: 'If several exits qualify', unsupported: 'Unsupported condition',
}
/** Metrics that can stand on the right-hand side of a condition. */
export const compareMetrics = ['close', 'open', 'high', 'low', 'volume', 'sma', 'ema', 'rsi', 'macd', 'macd_signal', 'bb_upper', 'bb_middle', 'bb_lower', 'highest_high', 'lowest_low', 'volume_sma']
/** Default period per metric that needs one. */
export const defaultPeriod: Record<string, number> = { sma: 20, ema: 20, rsi: 14, atr: 14, roc: 20, bb_upper: 20, bb_middle: 20, bb_lower: 20, highest_high: 20, lowest_low: 20, volume_sma: 20 }
export const parameterMetrics = ['target_pct', 'stop_loss_pct', 'max_holding_days', 'conflict_resolution']

export const opText: Record<string, string> = { '<': 'Below', '<=': 'At most', '>': 'Above', '>=': 'At least', '==': 'Equal to' }
export const typeLabel: Record<string, string> = { entry: 'Entry', exit: 'Exit', filter: 'Filter', target: 'Target', stop_loss: 'Stop-loss' }
export const ruleOption = (r: ServerRule, key: string) => r.value_unit?.split(';').map(p => p.split('=')).find(([k]) => k === key)?.[1] ?? null
export const ruleCondition = (r: ServerRule) => ruleOption(r, 'cross') ? (r.operator.startsWith('<') ? 'Crosses below' : 'Crosses above')
  : parameterMetrics.includes(r.metric) ? (r.metric === 'max_holding_days' ? 'Close after' : r.metric === 'conflict_resolution' ? 'Use first' : ruleOption(r, 'basis') === 'close' ? 'On closing price' : 'When touched') : opText[r.operator]
export const ruleTitle = (r: Pick<ServerRule, 'metric' | 'period'>) => `${metricLabel[r.metric] ?? r.metric}${r.period ? ` (${r.period})` : ''}`
export const ruleValue = (r: ServerRule) => {
  if (r.compare_metric) return `${r.value !== null && r.value !== 1 ? `${r.value} × ` : ''}${metricLabel[r.compare_metric] ?? r.compare_metric}${r.compare_period ? ` (${r.compare_period})` : ''}`
  if (r.value === null) return '—'
  if (r.metric === 'conflict_resolution') return r.value === 1 ? 'Target' : 'Stop-loss'
  return `${r.value}${['roe', 'revenue_growth', 'dividend_yield', 'roc', 'target_pct', 'stop_loss_pct'].includes(r.metric) ? '%' : r.metric === 'max_holding_days' ? ' trading days' : ''}`
}
export const blankRule = (): ServerRule => ({ rule_type: 'entry', metric: 'rsi', period: 14, operator: '<', value: 30, compare_metric: null, compare_period: null, original_text: 'Added manually', source_page: null, confidence: 1, ambiguous: false, ambiguity_note: null })
