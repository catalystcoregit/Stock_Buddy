import type { StrategyParams } from './api'

export interface Exits { target: number; stop: number; conflict: 'stop' | 'target' }

/** The exits a document states. Anything it leaves out is missing here: that is the user's own setting, never locked and never reset. */
export function documentExits(p: StrategyParams | undefined): Partial<Exits> {
  return {
    ...(p?.targetPct != null && { target: p.targetPct }), ...(p?.stopLossPct != null && { stop: p.stopLossPct }),
    ...(p?.conflictResolution != null && { conflict: p.conflictResolution === 'target_first' ? 'target' as const : 'stop' as const }),
  }
}
export const isCustomized = (doc: Partial<Exits>, form: Exits) => (Object.keys(doc) as (keyof Exits)[]).some(k => doc[k] !== form[k])
