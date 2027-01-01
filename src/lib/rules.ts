import type { ServerRule } from './api'

export const metricLabel: Record<string, string> = {
  close: 'Closing price', open: 'Opening price', high: 'Day high', low: 'Day low', volume: 'Volume', sma: 'Simple moving average', ema: 'Exponential moving average', rsi: 'RSI',
  macd: 'MACD line', macd_signal: 'MACD signal line', macd_hist: 'MACD histogram', bb_upper: 'Upper Bollinger Band', bb_middle: 'Middle Bollinger Band', bb_lower: 'Lower Bollinger Band',
  atr: 'ATR', roc: 'Price change %', highest_high: 'Highest high of previous days', lowest_low: 'Lowest low of previous days', volume_sma: 'Average volume of previous days',
  highest_close: 'Highest close of previous days', lowest_close: 'Lowest close of previous days', adx: 'ADX', plus_di: '+DI', minus_di: '−DI', williams_r: 'Williams %R', stoch_k: 'Stochastic %K', stoch_d: 'Stochastic %D',
  keltner_upper: 'Upper Keltner Channel', keltner_lower: 'Lower Keltner Channel',
  pe_ratio: 'P/E ratio', pb_ratio: 'P/B ratio', roe: 'Return on equity', debt_to_equity: 'Debt-to-equity', revenue_growth: 'Revenue growth',
  dividend_yield: 'Dividend yield', target_pct: 'Profit target', stop_loss_pct: 'Stop-loss', max_holding_days: 'Max holding period', conflict_resolution: 'If several exits qualify', unsupported: 'Unsupported condition',
}
/** Metrics that can stand on the right-hand side of a condition. */
export const compareMetrics = ['close', 'open', 'high', 'low', 'volume', 'sma', 'ema', 'rsi', 'macd', 'macd_signal', 'bb_upper', 'bb_middle', 'bb_lower', 'highest_high', 'lowest_low', 'highest_close', 'lowest_close', 'volume_sma', 'atr', 'adx', 'plus_di', 'minus_di', 'williams_r', 'stoch_k', 'stoch_d', 'keltner_upper', 'keltner_lower']
/** Default period per metric that needs one. */
export const defaultPeriod: Record<string, number> = { sma: 20, ema: 20, rsi: 14, atr: 14, roc: 20, bb_upper: 20, bb_middle: 20, bb_lower: 20, highest_high: 20, lowest_low: 20, volume_sma: 20, highest_close: 20, lowest_close: 20, adx: 14, plus_di: 14, minus_di: 14, williams_r: 14, stoch_k: 14, stoch_d: 14, keltner_upper: 20, keltner_lower: 20 }
export const parameterMetrics = ['target_pct', 'stop_loss_pct', 'max_holding_days', 'conflict_resolution']

export const opText: Record<string, string> = { '<': 'Below', '<=': 'At most', '>': 'Above', '>=': 'At least', '==': 'Equal to' }
export const typeLabel: Record<string, string> = { entry: 'Entry', exit: 'Exit', filter: 'Filter', target: 'Target', stop_loss: 'Stop-loss' }
export const ruleOption = (r: Pick<ServerRule, 'value_unit'>, key: string) => r.value_unit?.split(';').map(p => p.split('=')).find(([k]) => k === key)?.[1] ?? null
export const ruleCondition = (r: ServerRule) => ruleOption(r, 'cross') ? (r.operator.startsWith('<') ? 'Crosses below' : 'Crosses above')
  : parameterMetrics.includes(r.metric) ? (r.metric === 'max_holding_days' ? 'Close after' : r.metric === 'conflict_resolution' ? 'Use first' : ruleOption(r, 'basis') === 'close' ? 'On closing price' : 'When touched') : opText[r.operator]
const earlier = (n: string | null) => (n ? `, ${n} session${n === '1' ? '' : 's'} earlier` : '')
export const ruleTitle = (r: Pick<ServerRule, 'metric' | 'period' | 'value_unit'>) => `${metricLabel[r.metric] ?? r.metric}${r.period ? ` (${r.period})` : ''}${earlier(ruleOption(r, 'lag'))}`
export const ruleValue = (r: ServerRule) => {
  if (r.compare_metric) return `${r.value !== null && r.value !== 1 ? `${r.value} × ` : ''}${metricLabel[r.compare_metric] ?? r.compare_metric}${r.compare_period ? ` (${r.compare_period})` : ''}${earlier(ruleOption(r, 'ago'))}`
  if (r.value === null) return 'n/a'
  if (r.metric === 'conflict_resolution') return r.value === 1 ? 'Target' : 'Stop-loss'
  return `${r.value}${['roe', 'revenue_growth', 'dividend_yield', 'roc', 'target_pct', 'stop_loss_pct'].includes(r.metric) ? '%' : r.metric === 'max_holding_days' ? ' trading days' : ''}`
}
/** Needs a decision from the user before its strategy can be confirmed: an unclear rule, or one the app cannot test. */
export const needsReview = (r: ServerRule) => !r.user_acknowledged && (r.ambiguous || r.metric === 'unsupported')
export const blankRule = (): ServerRule => ({ rule_type: 'entry', metric: 'rsi', period: 14, operator: '<', value: 30, compare_metric: null, compare_period: null, original_text: 'Added manually', source_page: null, confidence: 1, ambiguous: false, ambiguity_note: null })

/** Short names for the formula chip on a rule card. */
const shortMetric: Record<string, string> = {
  close: 'CLOSE', open: 'OPEN', high: 'HIGH', low: 'LOW', volume: 'VOL', volume_sma: 'VOL_AVG', macd_signal: 'MACD_SIGNAL', macd_hist: 'MACD_HIST', bb_upper: 'BB_UPPER', bb_middle: 'BB_MID', bb_lower: 'BB_LOWER',
  highest_high: 'HIGHEST_HIGH', lowest_low: 'LOWEST_LOW', highest_close: 'HIGHEST_CLOSE', lowest_close: 'LOWEST_CLOSE', plus_di: '+DI', minus_di: '-DI', williams_r: 'WILLIAMS_%R', stoch_k: 'STOCH_%K', stoch_d: 'STOCH_%D',
  keltner_upper: 'KELTNER_UPPER', keltner_lower: 'KELTNER_LOWER', pe_ratio: 'P/E', pb_ratio: 'P/B', debt_to_equity: 'DEBT/EQUITY', revenue_growth: 'REVENUE_GROWTH', dividend_yield: 'DIV_YIELD',
}
const term = (metric: string, period: number | null, sessionsAgo: number) => `${shortMetric[metric] ?? metric.toUpperCase()}${period ? `(${period})` : ''}${sessionsAgo ? `[-${sessionsAgo}]` : ''}`
/** The rule as a compact formula, e.g. `RSI(14) < 30`. [-n] means the value n sessions earlier. */
export const ruleFormula = (r: ServerRule) => {
  if (r.metric === 'unsupported') return 'NOT TESTABLE'
  const v = r.value === null ? 'n/a' : String(r.value)
  if (r.metric === 'target_pct') return `TARGET = +${v}%`
  if (r.metric === 'stop_loss_pct') return `STOP = -${v}%`
  if (r.metric === 'max_holding_days') return `HOLD <= ${v} SESSIONS`
  if (r.metric === 'conflict_resolution') return r.value === 1 ? 'TARGET BEFORE STOP' : 'STOP BEFORE TARGET'
  const lag = Number(ruleOption(r, 'lag') ?? 0), ago = Number(ruleOption(r, 'ago') ?? 0)
  const op = ruleOption(r, 'cross') ? (r.operator.startsWith('<') ? 'CROSSES BELOW' : 'CROSSES ABOVE') : r.operator === '==' ? '=' : r.operator
  const right = r.compare_metric ? `${r.value !== null && r.value !== 1 ? `${v} x ` : ''}${term(r.compare_metric, r.compare_period, ago)}` : ruleValue(r)
  return `${term(r.metric, r.period, lag)} ${op} ${right}`
}
/** Colour of the strip on the left edge of a rule card. */
export const ruleAccent = (r: Pick<ServerRule, 'rule_type'>) => ({ entry: 'cyan', filter: 'brand', stop_loss: 'down', target: 'up', exit: 'warn' } as const)[r.rule_type]
export const ruleTypeName = (r: Pick<ServerRule, 'rule_type' | 'metric'>) => (r.metric === 'max_holding_days' ? 'Time exit' : typeLabel[r.rule_type])
