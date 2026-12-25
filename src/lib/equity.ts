import type { BacktestResult } from './api'
import { addDays, iso } from './utils'

export type Bucket = 'Daily' | 'Weekly' | 'Monthly' | 'Yearly'
const bucketKey = (d: string, b: Bucket) => {
  if (b === 'Daily') return d
  if (b === 'Monthly') return d.slice(0, 7)
  if (b === 'Yearly') return d.slice(0, 4)
  const dt = new Date(d)
  return iso(addDays(dt, 1 - (dt.getUTCDay() || 7)))
}

/** Groups the backend's daily account values, drawdown and closed trades by period. */
export function bucketSeries(r: BacktestResult, b: Bucket) {
  const map = new Map<string, { equity: number; drawdown: number; count: number; wins: number; losses: number }>()
  r.equity.forEach((e, i) => {
    const k = bucketKey(e.date, b), m = map.get(k) ?? { equity: 0, drawdown: 0, count: 0, wins: 0, losses: 0 }
    m.equity = e.equity; m.drawdown = Math.min(m.drawdown, r.drawdown[i].drawdownPct)
    map.set(k, m)
  })
  for (const t of r.trades) {
    const m = map.get(bucketKey(t.exitDate, b))
    if (m) { m.count++; if (t.pnl > 0) m.wins++; else if (t.pnl < 0) m.losses++ }
  }
  let previous = r.params.initialCapital
  return [...map.entries()].map(([key, m]) => { const pnl = Math.round(m.equity - previous); previous = m.equity; return { key, pnl, ...m } })
}
