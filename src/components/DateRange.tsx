import { ArrowRight, CalendarRange } from 'lucide-react'
import { Field, Select } from './ui/primitives'
import { cn, fmtDate, localIso } from '../lib/utils'

export interface Range { start: string; end: string }
const today = () => localIso(new Date())
const yrs = (n: number): Range => { const d = new Date(); return { start: localIso(new Date(d.getFullYear() - n, d.getMonth(), d.getDate())), end: localIso(d) } }

export const presets: { label: string; range: () => Range }[] = [
  { label: '2022–2023', range: () => ({ start: '2022-01-01', end: '2023-12-31' }) },
  { label: '2023–2024', range: () => ({ start: '2023-01-01', end: '2024-12-31' }) },
  { label: '2024–2025', range: () => ({ start: '2024-01-01', end: '2025-12-31' }) },
  { label: '2025–2026', range: () => ({ start: '2025-01-01', end: today() }) },
  { label: 'Last 1 Year', range: () => yrs(1) },
  { label: 'Last 2 Years', range: () => yrs(2) },
  { label: 'Last 5 Years', range: () => yrs(5) },
]
export const matchPreset = (r: Range) => presets.find(p => { const x = p.range(); return x.start === r.start && x.end === r.end })?.label ?? 'Custom Date Range'

export function DateRangeSelector({ value, onChange, compact }: { value: Range; onChange: (r: Range) => void; compact?: boolean }) {
  const current = matchPreset(value)
  const invalid = !value.start || !value.end || value.start >= value.end
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {[...presets.map(p => p.label), 'Custom Date Range'].map(l => (
          <button key={l} onClick={() => { const p = presets.find(x => x.label === l); if (p) onChange(p.range()) }}
            className={cn('num rounded border px-2 py-1 text-[11px] transition', current === l ? 'border-brand/50 bg-brand/10 text-brand' : 'border-hair text-mute hover:border-brand/40 hover:text-ink')}>{l}</button>
        ))}
      </div>
      <div className={cn('grid gap-3', compact ? 'sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2' : 'sm:grid-cols-2')}>
        <Field label="Start date"><input type="date" className="input num" value={value.start} max={value.end} onChange={e => onChange({ ...value, start: e.target.value })} /></Field>
        <Field label="End date"><input type="date" className="input num" value={value.end} min={value.start} max={today()} onChange={e => onChange({ ...value, end: e.target.value })} /></Field>
      </div>
      {invalid && <p className="text-xs text-down">{value.start && value.end ? 'Start date must be before the end date.' : 'Enter both dates.'}</p>}
    </div>
  )
}

export function PeriodChip({ range }: { range: Range }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-hair bg-well px-2.5 py-1.5 text-xs text-mute">
      <CalendarRange size={13} className="text-brand" /><span className="num text-ink">{fmtDate(range.start)}</span><ArrowRight size={11} /><span className="num text-ink">{fmtDate(range.end)}</span>
    </span>
  )
}

// compact range dropdown for overview-style charts
export const quickRanges = ['1 Month', '3 Months', '6 Months', '1 Year', '2 Years', 'Custom Range'] as const
export { Select }
