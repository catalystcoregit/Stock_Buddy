import type { StrategyParams } from './api'

/** Risk-based position size and holding window. The backend repeats both (backend/services/risk.py), so a document that is read during the run is sized from its own stop-loss. */
export type TradingStyle = 'intraday' | 'swing' | 'positional'
export const TRADING_STYLES: { value: TradingStyle; label: string; days: number }[] = [
  { value: 'intraday', label: 'Intraday', days: 1 }, { value: 'swing', label: 'Swing Trading', days: 10 }, { value: 'positional', label: 'Positional Trading', days: 60 },
]
export const RISK_LEVELS = [0.5, 1, 2] as const

export const presetDays = (s: TradingStyle) => TRADING_STYLES.find(x => x.value === s)!.days
export const styleForDays = (days: number): TradingStyle => (days <= 1 ? 'intraday' : days <= 20 ? 'swing' : 'positional')

export interface Sizing { positionPct: number; allocated: number; maxRisk: number; riskPct: number; capped: boolean }
/** Fixed-fractional sizing: a trade that closes at its stop-loss loses `riskPct` of the capital. null when there is no usable stop-loss or capital. */
export function sizePosition(capital: number, riskPct: number, stopPct: number): Sizing | null {
  if (!(capital > 0 && riskPct > 0 && stopPct > 0 && stopPct < 100)) return null
  const positionPct = Math.min(100, Number(((riskPct / stopPct) * 100).toFixed(2)))
  // All of the capital is the most that can be invested, so a stop-loss tighter than the risk limit puts less at risk.
  const capped = riskPct > stopPct, atRisk = capped ? stopPct : riskPct
  return { positionPct, allocated: capital * (positionPct / 100), maxRisk: capital * (atRisk / 100), riskPct: atRisk, capped }
}

/** What the document says decides the style and the exact days, until the user picks a style. Without either it is swing trading. */
export function holdingWindow(documentDays: StrategyParams['maxHoldingDays'] | undefined, picked: TradingStyle | null): { style: TradingStyle; days: number; fromDocument: boolean } {
  if (picked || !documentDays) { const style = picked ?? 'swing'; return { style, days: presetDays(style), fromDocument: false } }
  return { style: styleForDays(documentDays), days: documentDays, fromDocument: true }
}
