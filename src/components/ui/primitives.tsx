import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, FlaskConical, Inbox, Lock, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react'
import { cn, useCountUp } from '../../lib/utils'

export function DemoTag({ className, label = 'DEMO DATA' }: { className?: string; label?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap num rounded border border-hair bg-elev/60 px-1.5 py-0.5 text-[10px] font-medium text-mute', className)} title="Simulated values, not live or historical market data">
      <FlaskConical size={10} />{label}
    </span>
  )
}

type Tone = 'up' | 'down' | 'warn' | 'brand' | 'neutral' | 'cyan'
const toneCls: Record<Tone, string> = {
  up: 'bg-up/12 text-up border-up/25', down: 'bg-down/12 text-down border-down/25', warn: 'bg-warn/12 text-warn border-warn/25',
  brand: 'bg-brand/12 text-brand border-brand/25', neutral: 'bg-elev/60 text-mute border-hair', cyan: 'bg-cyan/12 text-cyan border-cyan/25',
}
export function Badge({ tone = 'neutral', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cn('on-tint inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium', toneCls[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}{children}
    </span>
  )
}
export const outcomeTone = (o: string): Tone => (o === 'Target Hit' || o === 'Passed' || o === 'Active' ? 'up' : o === 'Stop Loss' || o === 'Failed' ? 'down' : o === 'Draft' || o === 'Manual Review' ? 'warn' : 'neutral')

export function Card({ children, className, pad = true, glow, ...rest }: { children: ReactNode; className?: string; pad?: boolean; glow?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={cn('surface', pad && 'p-4 sm:p-5', glow && 'gradient-border', className)}>{children}</div>
}
export function CardHeader({ title, sub, right, demo, eyebrow }: { title: string; sub?: string; right?: ReactNode; demo?: boolean; eyebrow?: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
        <div className="flex items-center gap-2"><h3 className="text-[15px] font-semibold">{title}</h3>{demo && <DemoTag />}</div>
        {sub && <p className="mt-0.5 text-xs text-mute">{sub}</p>}
      </div>
      {right}
    </div>
  )
}
export function PageHeader({ title, sub, actions, eyebrow, as: H = 'h1' }: { title: string; sub?: string; actions?: ReactNode; eyebrow?: string; as?: 'h1' | 'h2' }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <div className="eyebrow mb-2.5">{eyebrow}</div>}
        <H className="text-2xl leading-tight sm:text-[26px]">{title}</H>
        {sub && <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-mute">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function MetricCard({ label, value, numeric, format, sub, tone = 'neutral', icon, hint, delay = 0, hero, aside }: {
  hero?: boolean; aside?: ReactNode; label: string; value?: string; numeric?: number; format?: (n: number) => string; sub?: ReactNode; tone?: Tone; icon?: ReactNode; hint?: string; delay?: number
}) {
  const counted = useCountUp(numeric ?? 0, 1100, numeric !== undefined && !Number.isInteger(numeric) ? 1 : 0)
  const shown = numeric !== undefined ? (format ? format(+counted) : counted) : value
  const color = tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : tone === 'warn' ? 'text-warn' : tone === 'brand' ? 'text-brand' : tone === 'cyan' ? 'text-cyan' : 'text-ink'
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.35 }} className={cn('surface lift group', hero ? 'gradient-border p-4 sm:p-5' : 'p-4')} title={hint}>
      <div className="flex items-center justify-between gap-2 text-mute">
        <span className="eyebrow !leading-tight !tracking-[0.1em]">{label}</span>{icon && <span className={cn('shrink-0 text-mute/60 transition-colors group-hover:text-brand', !hero && 'hidden lg:block')}>{icon}</span>}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <div className={cn('num whitespace-nowrap font-semibold leading-tight !tracking-[-0.045em]', hero ? 'mt-3 text-[22px] sm:mt-4 sm:text-[30px]' : 'mt-2.5 text-[19px]', color)}>{shown}</div>{aside}
      </div>
      {sub && <div className={cn('text-[11px] leading-snug text-mute', hero ? 'mt-2' : 'mt-1.5')}>{sub}</div>}
    </motion.div>
  )
}

export function Delta({ v, className }: { v: number; className?: string }) {
  const up = v >= 0
  return (
    <span className={cn('num inline-flex items-center gap-1 text-xs font-semibold', up ? 'text-up' : 'text-down', className)}>
      {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{up ? '+' : ''}{v.toFixed(2)}%
    </span>
  )
}

export function Segmented<T extends string>({ options, value, onChange, size = 'md' }: { options: readonly T[]; value: T; onChange: (v: T) => void; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-md border border-hair bg-well p-0.5">
      {options.map(o => (
        <button key={o} onClick={() => onChange(o)}
          className={cn('relative shrink-0 whitespace-nowrap rounded font-medium transition-colors duration-150', size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs', value === o ? 'text-brand' : 'text-mute hover:text-ink')}>
          {value === o && <motion.span layoutId={`seg-${options.join('')}`} className="absolute inset-0 rounded border border-brand/25 bg-brand/10" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
          <span className="relative">{o}</span>
        </button>
      ))}
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly T[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map(t => (
        <button key={t} role="tab" aria-selected={value === t} onClick={() => onChange(t)} className={cn('relative whitespace-nowrap px-4 py-2.5 text-sm font-medium transition-colors duration-150', value === t ? 'text-ink' : 'text-mute hover:text-ink')}>
          {t}{value === t && <motion.span layoutId="tabline" className="absolute inset-x-2 -bottom-px h-0.5 bg-brand" />}
        </button>
      ))}
    </div>
  )
}

export function Select<T extends string | number>({ value, onChange, options, className, label, locked }: {
  value: T; onChange: (v: T) => void; options: readonly (T | { value: T; label: string; group?: string })[]; className?: string; label?: string; locked?: boolean | string
}) {
  const items = options.map(o => (typeof o === 'object' ? o : { value: o, label: String(o), group: undefined }))
  const groups = [...new Set(items.map(o => o.group))]
  const option = (o: { value: T; label: string }) => <option key={String(o.value)} value={o.value}>{o.label}</option>
  return (
    <div className={className}>
      {label && (locked ? <LockedLabel label={label} tag={locked === true ? 'FROM PDF' : locked} /> : <label className="label">{label}</label>)}
      <div className="relative">
        <select value={value} aria-label={label} disabled={!!locked} title={locked ? LOCK_HINT : undefined} onChange={e => onChange((typeof value === 'number' ? Number(e.target.value) : e.target.value) as T)} className={cn('input cursor-pointer appearance-none truncate pr-9', locked && 'input-locked')}>
          {groups.map(g => { const inside = items.filter(o => o.group === g).map(option); return g ? <optgroup key={g} label={g}>{inside}</optgroup> : inside })}
        </select>
        {!locked && <ChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-mute" />}
      </div>
    </div>
  )
}

const LOCK_HINT = "Set by the document. It unlocks after the first backtest of this strategy."
/** Field header for a value that comes from the strategy document. */
function LockedLabel({ label, tag }: { label: string; tag: string }) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-1.5 text-xs font-medium text-mute" title={LOCK_HINT}>
      <span className="flex min-w-0 items-center gap-1.5"><Lock size={11} className="shrink-0 text-brand" /><span className="truncate">{label}</span></span>
      <span className="num shrink-0 rounded-sm border border-brand/25 bg-brand/[0.08] px-1 text-[9px] font-medium leading-[14px] text-brand">{tag}</span>
    </div>
  )
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <div><label className="label">{label}</label>{children}{hint && <p className="mt-1 text-[11px] text-mute">{hint}</p>}</div>
}
export function NumberField({ label, value, onChange, suffix, step = 1, min = 0, max, locked }: { locked?: boolean | string; label: string; value: number; onChange: (n: number) => void; suffix?: string; step?: number; min?: number; max?: number }) {
  return (
    <div>
      {locked ? <LockedLabel label={label} tag={locked === true ? 'FROM PDF' : locked} /> : <label className="label truncate">{label}</label>}
      <div className="relative">
        <input type="number" aria-label={label} readOnly={!!locked} title={locked ? LOCK_HINT : undefined} className={cn('input num', suffix && suffix.length > 2 ? 'pr-20' : 'pr-9', locked && 'input-locked')} value={value} step={step} min={min} max={max} onChange={e => onChange(Number(e.target.value))} />
        {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 num text-[11px] text-mute">{suffix}</span>}
      </div>
    </div>
  )
}
export function Toggle({ checked, onChange, label, sub }: { checked: boolean; onChange: (b: boolean) => void; label: string; sub?: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div><div className="text-[13px] font-semibold">{label}</div>{sub && <div className="text-xs text-mute">{sub}</div>}</div>
      <button role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
        className={cn('relative h-6 w-11 shrink-0 rounded-md border transition', checked ? 'border-brand/60 bg-gold' : 'border-line bg-elev')}>
        <motion.span layout transition={{ type: 'spring', stiffness: 500, damping: 32 }} className={cn('absolute top-0.5 rounded shadow', checked ? 'right-0.5 bg-onaccent' : 'left-0.5 bg-mute')} style={{ height: 18, width: 18 }} />
      </button>
    </div>
  )
}

export function Tooltip({ text, children, side = 'right' }: { text: string; children: ReactNode; side?: 'right' | 'top' | 'bottom' }) {
  const pos = side === 'right' ? 'left-full top-1/2 ml-2 -translate-y-1/2' : side === 'top' ? 'bottom-full left-1/2 mb-2 -translate-x-1/2' : 'top-full left-1/2 mt-2 -translate-x-1/2'
  return (
    <span className="group/tt relative inline-flex">
      {children}
      <span role="tooltip" className={cn('pointer-events-none absolute z-[60] whitespace-nowrap glass rounded-md border px-2 py-1 text-xs font-medium text-ink opacity-0 shadow-pop transition group-hover/tt:opacity-100', pos)}>{text}</span>
    </span>
  )
}

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) { return <div className={cn('skeleton', className)} style={style} /> }
export function CardSkeleton({ rows = 4 }: { rows?: number }) {
  return <div className="surface space-y-3 p-5"><Skeleton className="h-4 w-1/3" />{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
}
export function ChartSkeleton({ h = 280 }: { h?: number }) { return <Skeleton className="w-full" style={{ height: h }} /> }

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-brand/20 bg-well px-6 py-14 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-hair bg-elev/50 text-brand [&_svg]:h-[22px] [&_svg]:w-[22px]">{icon ?? <Inbox />}</div>
      <h4 className="text-base font-semibold">{title}</h4>
      {body && <p className="mt-1 max-w-sm text-sm text-mute">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
export function ErrorState({ title = 'Something went wrong', body = 'Please try again in a moment.', onRetry }: { title?: string; body?: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-down/25 bg-down/5 px-6 py-12 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-lg bg-down/15 text-down"><AlertTriangle size={22} /></div>
      <h4 className="font-semibold">{title}</h4><p className="mt-1 text-sm text-mute">{body}</p>
      {onRetry && <button className="btn-ghost mt-4" onClick={onRetry}><RefreshCw size={14} />Try again</button>}
    </div>
  )
}

export function ProgressBar({ value, tone = 'brand' }: { value: number; tone?: 'brand' | 'up' | 'down' | 'warn' }) {
  const c = tone === 'up' ? 'bg-up' : tone === 'down' ? 'bg-down' : tone === 'warn' ? 'bg-warn' : 'bg-gold'
  return <div className="h-0.5 w-full overflow-hidden bg-elev"><motion.div className={cn('h-full', c)} initial={{ width: 0 }} animate={{ width: `${Math.min(100, Math.max(0, value))}%` }} transition={{ duration: 0.6 }} /></div>
}

/** The menu is drawn on the page body, so a card or a scrolling table can never cover or clip it. */
export function Dropdown({ trigger, children, align = 'right', width = 'w-64' }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; width?: string }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<React.CSSProperties>({})
  const ref = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = ref.current?.getBoundingClientRect(), h = menu.current?.offsetHeight ?? 0
      if (!r) return
      const below = r.bottom + 8, top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 8) : below
      setPos({ top, ...(align === 'right' ? { right: Math.max(8, document.documentElement.clientWidth - r.right) } : { left: r.left }) })
    }
    place()
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, align])
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !menu.current?.contains(t)) setOpen(false) }
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  return (
    <div className="relative" ref={ref}>
      <div onClick={() => setOpen(o => !o)}>{trigger(open)}</div>
      {open && createPortal(
        <motion.div ref={menu} style={pos} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12, ease: 'easeOut' }}
          className={cn('glass edge fixed z-[85] max-w-[calc(100vw-16px)] rounded-lg border p-1.5', width)}>
          {children(() => setOpen(false))}
        </motion.div>, document.body)}
    </div>
  )
}
export function MenuItem({ icon, children, onClick, danger }: { icon?: ReactNode; children: ReactNode; onClick?: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={cn('flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-[13px] font-medium transition-colors duration-150 hover:bg-brand/[0.08]', danger ? 'text-down' : 'text-ink')}>
      {icon && <span className="text-mute">{icon}</span>}{children}
    </button>
  )
}

export function Pagination({ page, pages, onChange, total, pageSize }: { page: number; pages: number; onChange: (p: number) => void; total: number; pageSize: number }) {
  const from = total ? (page - 1) * pageSize + 1 : 0, to = Math.min(total, page * pageSize)
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hair px-5 py-3 text-xs text-mute">
      <span>Showing <b className="num font-medium text-ink">{from}</b> to <b className="num font-medium text-ink">{to}</b> of <b className="num font-medium text-ink">{total}</b></span>
      <div className="flex items-center gap-1">
        <button className="btn-ghost !px-2 !py-1" disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="Previous page"><ChevronLeft size={14} /></button>
        {Array.from({ length: Math.min(7, pages) }, (_, i) => Math.max(0, Math.min(page - 4, pages - 7)) + i).map(i => (
          <button key={i} aria-current={page === i + 1 ? 'page' : undefined} onClick={() => onChange(i + 1)} className={cn('num h-7 min-w-7 rounded-md px-2 text-xs font-medium', page === i + 1 ? 'border border-brand/30 bg-brand/10 text-brand' : 'hover:bg-elev')}>{i + 1}</button>
        ))}
        <button className="btn-ghost !px-2 !py-1" disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label="Next page"><ChevronRight size={14} /></button>
      </div>
    </div>
  )
}

export function ChartTooltip({ active, payload, label, fmt }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; fmt?: (n: number, name: string) => string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="glass edge relative min-w-[150px] rounded-md border px-3 py-2.5 text-xs">
      <div className="num mb-1.5 border-b border-hair pb-1.5 text-[11px] text-mute">{label}</div>
      {payload.map(p => (
        <div key={p.name} className="flex items-center gap-2 py-0.5"><span className="h-2.5 w-0.5" style={{ background: p.color }} /><span className="text-mute">{p.name}</span><span className="num ml-auto pl-5 font-medium text-ink">{fmt ? fmt(p.value, p.name) : p.value}</span></div>
      ))}
    </div>
  )
}

