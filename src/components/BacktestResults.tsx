import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Customized, Legend, Line, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, ArrowDownRight, Coins, ArrowUpRight, Crosshair, Gauge, Percent, Repeat, Scale, ShieldAlert, Target, TrendingDown, Wallet } from 'lucide-react'
import type { BacktestResult } from '../lib/api'
import { bucketSeries, type Bucket } from '../lib/equity'
import { TRADING_STYLES } from '../lib/risk'
import type { Trade } from '../data/mock'
import { PeriodChip } from './DateRange'
import { TradeDrawer, TradeTable } from './domain'
import { Card, CardHeader, ChartTooltip, EmptyState, MetricCard, Pagination, Segmented } from './ui/primitives'
import { cn, compactInr, fmtDate, inr, pct } from '../lib/utils'

/*
 * Everything below the backtest form. It is loaded on demand (the chart library is the largest part of the site) and split so that
 * each control redraws only its own part: the form nothing here, the period switch the charts, the table filters the table.
 */
const filters = ['All', 'Winning', 'Losing', 'Target achieved', 'Stop loss triggered'] as const
type Filter = (typeof filters)[number]
/** Choices that survive a new run. */
export interface Kept { bucket: Bucket; filter: Filter; dr: { from: string; to: string } }

const axis = { tick: { fill: 'rgb(var(--mute))', fontSize: 10 }, axisLine: false, tickLine: false, tickMargin: 8 } as const
const grid = <CartesianGrid vertical={false} />
const margin = { left: 0, right: 20, top: 6 }
const UP = 'rgb(var(--up))', DOWN = 'rgb(var(--down))', zero = <ReferenceLine y={0} stroke="rgb(var(--mute))" strokeOpacity={0.35} />
type Point = ReturnType<typeof bucketSeries>[number]

/** Above this many points a chart is drawn without animation, and bars become one shape per colour instead of one element per bar. */
const DENSE = 150
/** A few evenly spaced labels. Left to itself, the chart library measures the text of every point. */
const ticksOf = (keys: string[]) => (keys.length > 40 ? keys.filter((_, i) => i % Math.ceil(keys.length / 10) === 0) : undefined)

/** Draws its chart once it comes near the screen. The space is reserved, so nothing moves. */
function Frame({ children, className = 'h-[260px] sm:h-[340px]' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near || !ref.current) return
    const o = new IntersectionObserver(x => x.some(e => e.isIntersecting) && setNear(true), { rootMargin: '250px' })
    o.observe(ref.current)
    return () => o.disconnect()
  }, [near])
  return <div ref={ref} className={className}>{near && children}</div>
}

interface Series { key: 'pnl' | 'wins' | 'losses' | 'count'; name: string; color: string; opacity?: number }
/** The bars of a dense chart as one path per colour. `signed` colours each bar by its sign; otherwise the series are stacked. */
function DenseBars({ xAxisMap, yAxisMap, data, series, signed }: { xAxisMap?: Record<string, { scale: ((v: string) => number) & { bandwidth?: () => number } }>; yAxisMap?: Record<string, { scale: (v: number) => number }>; data: Point[]; series: Series[]; signed?: boolean }) {
  const x = Object.values(xAxisMap ?? {})[0]?.scale, y = Object.values(yAxisMap ?? {})[0]?.scale
  if (!x || !y || data.length < 2) return null
  const step = Math.abs(x(data[1].key) - x(data[0].key)), w = Math.max(0.6, step * 0.8), shift = ((x.bandwidth?.() ?? 0) - w) / 2
  const paths = new Map<string, string>()
  for (const d of data) {
    let base = 0
    for (const s of series) {
      const v = d[s.key]
      if (!v) continue
      const color = signed && v < 0 ? DOWN : s.color, a = y(base), b = y(base + v)
      paths.set(color, `${paths.get(color) ?? ''}M${(x(d.key) + shift).toFixed(1)} ${a.toFixed(1)}V${b.toFixed(1)}h${w.toFixed(1)}V${a.toFixed(1)}z`)
      base += v
    }
  }
  return <g className="recharts-bar">{[...paths].map(([color, d]) => <path key={color} d={d} fill={color} fillOpacity={series.find(s => s.color === color)?.opacity ?? 1} />)}</g>
}

const BarsChart = memo(function BarsChart({ data, label, series, signed, legend, width, format, tip }: { data: Point[]; label: (k: string) => string; series: Series[]; signed?: boolean; legend?: boolean; width: number; format?: (v: number) => string; tip?: (v: number) => string }) {
  const dense = data.length > DENSE
  const ticks = useMemo(() => ticksOf(data.map(d => d.key)), [data])
  const x = <XAxis dataKey="key" tickFormatter={label} ticks={ticks} {...axis} minTickGap={30} />
  const key = legend && <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
  if (dense) {
    const top = Math.max(1, ...data.map(d => series.reduce((a, s) => a + d[s.key], 0)))
    return (
      <ResponsiveContainer width="100%"><ComposedChart data={data} margin={margin}>{grid}{x}<YAxis {...axis} width={width} allowDecimals={false} tickFormatter={format} domain={signed ? ['auto', 'auto'] : [0, top]} />
        <RTooltip content={<ChartTooltip fmt={tip} />} />{key}{signed && zero}
        <Customized component={<DenseBars data={data} series={series} signed={signed} />} />
        {series.map(s => <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeOpacity={0} dot={false} activeDot={false} isAnimationActive={false} />)}</ComposedChart></ResponsiveContainer>
    )
  }
  return (
    <ResponsiveContainer width="100%"><BarChart data={data} margin={margin}>{grid}{x}<YAxis {...axis} width={width} allowDecimals={!!signed} tickFormatter={format} />
      <RTooltip content={<ChartTooltip fmt={tip} />} />{key}{signed && zero}
      {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.name} stackId={series.length > 1 ? 'a' : undefined} fill={s.color} fillOpacity={s.opacity} radius={i === series.length - 1 ? [3, 3, 0, 0] : undefined} animationDuration={500}>{signed && data.map(d => <Cell key={d.key} fill={d[s.key] >= 0 ? UP : DOWN} />)}</Bar>)}</BarChart></ResponsiveContainer>
  )
})
const PNL: Series[] = [{ key: 'pnl', name: 'P/L', color: UP }]
const SPLIT: Series[] = [{ key: 'wins', name: 'Winning', color: UP }, { key: 'losses', name: 'Losing', color: DOWN }]
const COUNT: Series[] = [{ key: 'count', name: 'Trades', color: 'rgb(var(--cyan))', opacity: 0.75 }]
const percent = (v: number) => v + '%', rupees = (v: number) => inr(v)

const EquityChart = memo(function EquityChart({ data, label, color, capital }: { data: Point[]; label: (k: string) => string; color: string; capital: number }) {
  const ticks = useMemo(() => ticksOf(data.map(d => d.key)), [data])
  return (
    <ResponsiveContainer width="100%"><AreaChart data={data} margin={margin}>
      <defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.3} /><stop offset="100%" stopColor={color} stopOpacity={0} /></linearGradient></defs>
      {grid}<XAxis dataKey="key" tickFormatter={label} ticks={ticks} {...axis} minTickGap={30} /><YAxis {...axis} width={72} domain={['auto', 'auto']} tickFormatter={compactInr} />
      <RTooltip content={<ChartTooltip fmt={rupees} />} /><ReferenceLine y={capital} stroke="rgb(var(--mute))" strokeDasharray="4 4" />
      <Area type="monotone" dataKey="equity" name="Equity" stroke={color} strokeWidth={1.75} fill="url(#eqg)" isAnimationActive={data.length <= DENSE} animationDuration={600} /></AreaChart></ResponsiveContainer>
  )
})
const DrawdownChart = memo(function DrawdownChart({ data, label }: { data: Point[]; label: (k: string) => string }) {
  const ticks = useMemo(() => ticksOf(data.map(d => d.key)), [data])
  return (
    <ResponsiveContainer width="100%"><AreaChart data={data} margin={margin}><defs><linearGradient id="ddg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={DOWN} stopOpacity={0} /><stop offset="100%" stopColor={DOWN} stopOpacity={0.34} /></linearGradient></defs>
      {grid}<XAxis dataKey="key" tickFormatter={label} ticks={ticks} {...axis} minTickGap={30} /><YAxis {...axis} width={54} tickFormatter={percent} /><RTooltip content={<ChartTooltip fmt={percent} />} />
      <Area type="monotone" dataKey="drawdown" name="Drawdown" stroke={DOWN} strokeWidth={1.75} fill="url(#ddg)" isAnimationActive={data.length <= DENSE} animationDuration={600} /></AreaChart></ResponsiveContainer>
  )
})
const monthName = (m: string) => new Date(m + '-01').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
const MonthlyChart = memo(function MonthlyChart({ data }: { data: BacktestResult['monthlyReturns'] }) {
  const ticks = useMemo(() => ticksOf(data.map(d => d.month)), [data])
  return (
    <ResponsiveContainer width="100%"><BarChart data={data} margin={margin}>{grid}<XAxis dataKey="month" tickFormatter={monthName} ticks={ticks} {...axis} minTickGap={20} /><YAxis {...axis} width={54} tickFormatter={percent} />
      <RTooltip content={<ChartTooltip fmt={percent} />} />{zero}<Bar dataKey="ret" name="Return" radius={[3, 3, 0, 0]} animationDuration={500}>{data.map(d => <Cell key={d.month} fill={d.ret >= 0 ? UP : DOWN} />)}</Bar></BarChart></ResponsiveContainer>
  )
})
const ExitPie = memo(function ExitPie({ trades }: { trades: Trade[] }) {
  const pie = useMemo(() => ([['Target hit', 'Target Hit', 'up'], ['Stop loss', 'Stop Loss', 'down'], ['Exit rule', 'Signal Exit', 'cyan'], ['Time exit', 'Time Exit', 'warn'], ['Still open', 'End of Data', 'mute']] as const)
    .map(([name, outcome, color]) => ({ name, v: trades.filter(t => t.outcome === outcome).length, c: `rgb(var(--${color}))` })).filter(p => p.v > 0), [trades])
  return (
    <div className="flex min-h-[260px] flex-col items-center gap-4 sm:h-[340px] sm:flex-row"><Frame className="h-[200px] w-full min-w-0 flex-none sm:h-full sm:flex-1"><ResponsiveContainer width="100%"><PieChart><Pie data={pie} dataKey="v" nameKey="name" innerRadius="58%" outerRadius="85%" paddingAngle={3} stroke="none" animationDuration={500}>{pie.map(p => <Cell key={p.name} fill={p.c} />)}</Pie><RTooltip content={<ChartTooltip />} /></PieChart></ResponsiveContainer></Frame>
      <ul className="w-full shrink-0 sm:w-44 divide-y divide-hair text-xs">{pie.map(p => <li key={p.name} className="flex items-center gap-2.5 py-2.5"><span className="h-2.5 w-0.5" style={{ background: p.c }} /><span className="text-mute">{p.name}</span><span className="num ml-auto font-medium">{p.v}<span className="ml-2 inline-block w-9 text-right text-mute">{Math.round((p.v / trades.length) * 100)}%</span></span></li>)}</ul></div>
  )
})

const dayName = (k: string) => new Date(k).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' })
const labels: Record<Bucket, (k: string) => string> = {
  Yearly: k => k, Monthly: monthName,
  Weekly: dayName, Daily: dayName,
}
/** All charts for one period. Memoised, so the switch above it reacts first and the charts follow. */
const Charts = memo(function Charts({ result, trades, bucket }: { result: BacktestResult; trades: Trade[]; bucket: Bucket }) {
  const eq = useMemo(() => bucketSeries(result, bucket), [result, bucket])
  const label = labels[bucket], capital = result.params.initialCapital
  // The bright theme sets --equity, so its curve is always indigo.
  const color = `var(--equity, rgb(var(--${result.metrics.netPnl < 0 ? 'down' : 'up'})))`
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="lg:col-span-2"><CardHeader eyebrow="Account" title="Equity curve" sub={`Account value, ${bucket.toLowerCase()} · starting ${inr(capital)}`} /><Frame><EquityChart data={eq} label={label} color={color} capital={capital} /></Frame></Card>
      <Card><CardHeader eyebrow="Per period" title="Profit / loss" sub="Change in account value per period, open positions included" /><Frame><BarsChart data={eq} label={label} series={PNL} signed width={72} format={compactInr} tip={rupees} /></Frame></Card>
      <Card><CardHeader eyebrow="Calendar" title="Monthly returns" sub="Change in account value over each month" /><Frame><MonthlyChart data={result.monthlyReturns} /></Frame></Card>
      <Card><CardHeader eyebrow="Distribution" title="Winning vs losing trades" sub={`Closed trades, ${bucket.toLowerCase()}`} /><Frame><BarsChart data={eq} label={label} series={SPLIT} legend width={30} /></Frame></Card>
      <Card><CardHeader eyebrow="Exits" title="How trades closed" sub="Number of trades by exit reason" /><ExitPie trades={trades} /></Card>
      <Card><CardHeader eyebrow="Activity" title="Trade frequency" sub={`Trades closed, ${bucket.toLowerCase()}`} /><Frame><BarsChart data={eq} label={label} series={COUNT} width={30} /></Frame></Card>
      <Card><CardHeader eyebrow="Risk" title="Drawdown" sub="Peak-to-trough decline in equity" /><Frame><DrawdownChart data={eq} label={label} /></Frame></Card>
    </div>
  )
})
const Performance = memo(function Performance({ result, trades, kept }: { result: BacktestResult; trades: Trade[]; kept: Kept }) {
  const [bucket, setBucket] = useState(kept.bucket)
  const drawn = useDeferredValue(bucket)
  return (<>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="eyebrow mb-2">Analytics</div><h2 className="text-lg font-semibold">Performance</h2></div><Segmented options={['Daily', 'Weekly', 'Monthly', 'Yearly'] as const} value={bucket} onChange={b => { setBucket(b); kept.bucket = b }} size="sm" /></div>
    <Charts result={result} trades={trades} bucket={drawn} />
  </>)
})

const pageSize = 10
const Blotter = memo(function Blotter({ trades, kept, onSelect }: { trades: Trade[]; kept: Kept; onSelect: (t: Trade) => void }) {
  const [filter, setFilter] = useState(kept.filter); const [dr, setDr] = useState(kept.dr); const [page, setPage] = useState(1)
  const pickDates = (d: Kept['dr']) => { setDr(d); kept.dr = d; setPage(1) }
  const shown = useMemo(() => trades.filter(t =>
    (filter === 'All' || (filter === 'Winning' && t.pnl > 0) || (filter === 'Losing' && t.pnl < 0) || (filter === 'Target achieved' && t.outcome === 'Target Hit') || (filter === 'Stop loss triggered' && t.outcome === 'Stop Loss')) &&
    (!dr.from || t.entryDate >= dr.from) && (!dr.to || t.exitDate <= dr.to)).sort((a, b) => b.entryDate.localeCompare(a.entryDate)), [trades, filter, dr])
  const pages = Math.max(1, Math.ceil(shown.length / pageSize))
  return (
    <Card pad={false}>
      <div className="p-5 pb-4"><CardHeader eyebrow="Blotter" title="Trade performance breakdown" sub="Select any row for full trade details" />
        <div className="flex flex-wrap items-center gap-3">
          <Segmented options={filters} value={filter} onChange={v => { setFilter(v); kept.filter = v; setPage(1) }} size="sm" />
          <div className="flex flex-wrap items-center gap-2 text-xs text-mute xl:ml-auto"><span className="w-full sm:w-auto">Entry from</span><input type="date" aria-label="From" className="input num min-w-0 !py-1.5 sm:!w-auto" value={dr.from} onChange={e => { pickDates({ ...dr, from: e.target.value }) }} />to<input type="date" aria-label="To" className="input num min-w-0 !py-1.5 sm:!w-auto" value={dr.to} onChange={e => { pickDates({ ...dr, to: e.target.value }) }} />{(dr.from || dr.to) && <button className="font-semibold text-brand" onClick={() => pickDates({ from: '', to: '' })}>Clear</button>}</div>
        </div></div>
      {shown.length === 0 ? <div className="p-5 pt-0"><EmptyState icon={<Crosshair size={24} />} title="No trades match these filters" body="Try clearing the date range or choosing another outcome." /></div> : <>
        <TradeTable trades={shown.slice((page - 1) * pageSize, page * pageSize)} scale={trades} onSelect={onSelect} />
        <Pagination page={page} pages={pages} onChange={setPage} total={shown.length} pageSize={pageSize} /></>}
    </Card>
  )
})

const Summary = memo(function Summary({ result }: { result: BacktestResult }) {
  const m = result.metrics, ml = result.ml, p = result.params
  const style = TRADING_STYLES.find(s => s.value === p.tradingStyle)
  const c = { capital: result.params.initialCapital, start: result.params.start, end: result.params.end, symbol: result.stock.symbol, exchange: result.stock.exchange, strategyName: result.strategy.name, target: result.params.targetPct, stop: result.params.stopPct }
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
        <div className="min-w-0"><div className="eyebrow mb-2">{p.customized ? 'Result / Customized' : 'Result'}</div><h2 className="text-lg font-semibold">{c.strategyName} <span className="text-mute">on</span> <span className="num text-brand">{c.exchange}:{c.symbol}</span></h2></div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-mute"><PeriodChip range={{ start: c.start, end: c.end }} /><span>Capital <span className="num text-ink">{inr(c.capital)}</span></span><span>Target <span className="num text-up">{c.target}%</span></span><span>Stop <span className="num text-down">{c.stop}%</span></span><span>Position <span className="num text-ink">{p.positionPct}%</span>{p.riskPerTradePct != null && <> at <span className="num text-ink">{Math.min(p.riskPerTradePct, p.stopPct)}%</span> risk</>}</span>{style && <span>{style.label} <span className="num text-ink">{p.tradingStyle === 'intraday' ? 'same day' : `${p.maxHoldDays} days`}</span></span>}</div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <MetricCard hero label="Win rate" numeric={m.winRate} format={n => n.toFixed(1) + '%'} tone={m.winRate >= 50 ? 'up' : 'down'} icon={<Percent size={15} />} sub={<><span className="num">{m.winningTrades}</span> of <span className="num">{m.totalTrades}</span> trades won</>} />
        <MetricCard hero label="Net P&L" value={(m.netPnl >= 0 ? '+' : '−') + compactInr(Math.abs(m.netPnl))} tone={m.netPnl >= 0 ? 'up' : 'down'} icon={<Wallet size={15} />} sub={<><span className="num">{pct(m.returnPct, 2, true)}</span> on capital</>} />
        <MetricCard hero label="Max drawdown" value={compactInr(m.maxDrawdown)} tone={m.maxDrawdown === 0 ? 'neutral' : 'down'} icon={<Gauge size={15} />} sub={<><span className="num">{pct(m.maxDrawdownPct, 1)}</span> from peak</>} />
        <MetricCard hero label="Profit factor / Accuracy" value={m.profitFactor === null ? 'n/a' : m.profitFactor.toFixed(2)} tone={m.profitFactor === null ? 'neutral' : m.profitFactor >= 1 ? 'up' : 'down'}
          aside={<span className={cn('num pb-1 text-base font-medium', m.accuracy === null ? 'text-mute' : m.accuracy > (ml.baselineAccuracy ?? 100) ? 'text-up' : 'text-warn')} title="ML accuracy">{m.accuracy === null ? 'n/a' : m.accuracy.toFixed(1) + '%'}</span>}
          sub={<span className="flex flex-wrap justify-between gap-x-3"><span>{m.profitFactor === null ? 'no losing trades' : 'total wins ÷ losses'}</span><span className="text-right">{ml.available ? <>ML / baseline <span className="num">{ml.baselineAccuracy!.toFixed(1)}%</span></> : 'not enough data'}</span></span>} />
      </div>
      <div className="!mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <MetricCard label="Total trades" numeric={m.totalTrades} icon={<Repeat size={14} />} />
        <MetricCard label="Winning trades" numeric={m.winningTrades} tone="up" icon={<ArrowUpRight size={14} />} />
        <MetricCard label="Losing trades" numeric={m.losingTrades} tone="down" icon={<ArrowDownRight size={14} />} />
        <MetricCard label="Loss rate" numeric={m.lossRate} format={n => n.toFixed(1) + '%'} tone="down" icon={<TrendingDown size={14} />} />
        <MetricCard label="Risk / reward" value={m.riskReward === null ? 'n/a' : '1 : ' + m.riskReward.toFixed(2)} tone={(m.riskReward ?? 0) >= 1 ? 'cyan' : 'warn'} icon={<Scale size={14} />} sub={m.riskReward === null ? 'needs wins and losses' : 'avg win ÷ avg loss'} />
        <MetricCard label="Target hit rate" numeric={m.targetHitRate} format={n => n.toFixed(1) + '%'} tone="up" icon={<Target size={14} />} />
        <MetricCard label="Stop hit rate" numeric={m.stopHitRate} format={n => n.toFixed(1) + '%'} tone="down" icon={<ShieldAlert size={14} />} />
        <MetricCard label="Average profit" value={compactInr(m.avgProfit)} tone="up" icon={<Activity size={14} />} />
        <MetricCard label="Average loss" value={'−' + compactInr(m.avgLoss)} tone="down" icon={<Activity size={14} />} />
        <MetricCard label="Total fees" value={compactInr(m.totalFees)} icon={<Coins size={14} />} sub="commission, both sides" />
      </div>
      <div className="well space-y-2 p-4 text-xs leading-relaxed text-mute"><div>Data: <span className="text-ink">{result.data.source}</span> · retrieved <span className="num text-ink">{new Date(result.data.fetchedAt).toLocaleString()}</span> · <span className="num text-ink">{result.data.bars}</span> bars, <span className="num">{fmtDate(result.data.firstBar)}</span> to <span className="num">{fmtDate(result.data.lastBar)}</span> · fees paid <span className="num text-ink">{inr(result.metrics.totalFees)}</span></div>
        {result.source === 'pdf' && <p className="text-ink">The rules were read from the PDF automatically and nobody has reviewed them. Compare the list below with your document.</p>}
        {result.usedRules.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1">Rules used:</span>{result.usedRules.map(r => <code key={r} className="rounded-sm border border-hair bg-elev/40 px-1.5 py-0.5 text-[11px] text-ink">{r}</code>)}</div>}
        {result.warnings.map(w => <div key={w} className="flex gap-1.5 text-warn"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{w}</div>)}</div>

      <Card>
        <CardHeader eyebrow="Model" title="ML signal check" sub={ml.available ? `${ml.model} · ${ml.method}` : 'Not available for this run'} />
        {!ml.available ? <p className="text-sm text-mute">{ml.reason}</p> : (<>
          <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">{([
            ['Accuracy on unseen days', `${ml.accuracy!.toFixed(1)}%`], ['Always guessing the usual outcome', `${ml.baselineAccuracy!.toFixed(1)}%`],
            ['Accuracy on your trades', ml.tradeAccuracy == null ? 'n/a' : `${ml.tradeAccuracy.toFixed(1)}% of ${ml.tradesScored}`], ['ROC AUC (0.5 = chance)', ml.rocAuc == null ? 'n/a' : ml.rocAuc.toFixed(2)],
          ] as const).map(([k, v]) => <div key={k} className="well p-3"><dt className="text-[11px] leading-snug text-mute">{k}</dt><dd className="num mt-1.5 text-[15px] font-medium">{v}</dd></div>)}</dl>
          <p className="mt-4 text-xs leading-relaxed text-mute">For each day, the model estimates the chance that a trade opened with these settings would end in profit. It learned from {ml.trainSamples} days ({fmtDate(ml.trainPeriod![0])} → {fmtDate(ml.trainPeriod![1])}) and was tested on {ml.testSamples} later days. {ml.accuracy! > ml.baselineAccuracy! ? 'It did better than always guessing the usual outcome.' : 'It did not beat always guessing the usual outcome, so do not rely on its probabilities here.'} It does not change which trades are taken. Most used signals: {ml.topFeatures!.slice(0, 3).map(f => f.name.replace(/_/g, ' ')).join(', ')}.</p>
        </>)}
      </Card>
    </>
  )
})

export default memo(function BacktestResults({ result, kept }: { result: BacktestResult; kept: Kept }) {
  const [sel, setSel] = useState<Trade | null>(null)
  const trades = useMemo<Trade[]>(() => {
    const met = result.usedRules.filter(r => !r.startsWith('Exit'))
    return result.trades.map(t => ({
      id: `T-${t.tradeNo}`, symbol: result.stock.symbol, strategyId: result.strategy.id, strategy: result.strategy.name, entryDate: t.entryDate, exitDate: t.exitDate, entry: t.entryPrice, exit: t.exitPrice,
      target: t.targetPrice, stop: t.stopPrice, qty: t.quantity, fees: t.fees, pnl: t.pnl, ret: t.returnPct, outcome: t.outcome as Trade['outcome'], holdDays: t.holdDays, rulesAtEntry: met, winProbability: t.winProbability,
    }))
  }, [result])
  // The price path is only needed for the one trade that is opened.
  const select = useCallback((t: Trade) => setSel({ ...t, pricePath: result.prices.filter(p => p.date >= t.entryDate && p.date <= t.exitDate) }), [result])
  const close = useCallback(() => setSel(null), [])
  return (
    <div className="space-y-6">
      <Summary result={result} />
      <Performance result={result} trades={trades} kept={kept} />
      <Blotter trades={trades} kept={kept} onSelect={select} />
      <TradeDrawer trade={sel} onClose={close} />
    </div>
  )
})
