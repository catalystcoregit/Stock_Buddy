import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, ArrowDownRight, Coins, ArrowUpRight, CalendarRange, Crosshair, Gauge, Loader2, Percent, Play, Repeat, Scale, ShieldAlert, SlidersHorizontal, Target, TrendingDown, Wallet } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api, ApiError, type BacktestResult, type ConfirmedStrategy } from '../lib/api'
import { bucketSeries, type Bucket } from '../lib/equity'
import { StockPicker } from '../components/StockPicker'
import type { Trade } from '../data/mock'
import { DateRangeSelector, PeriodChip, presets, type Range } from '../components/DateRange'
import { TradeDrawer, TradeTable } from '../components/domain'
import { Card, CardHeader, ChartSkeleton, ChartTooltip, Badge, EmptyState, MetricCard, NumberField, PageHeader, Pagination, Segmented, Select, CardSkeleton } from '../components/ui/primitives'
import { cn, compactInr, fmtDate, inr, pct } from '../lib/utils'

const axis = { tick: { fill: 'rgb(var(--mute))', fontSize: 10 }, axisLine: false, tickLine: false, tickMargin: 8 } as const
const grid = <CartesianGrid vertical={false} />
const filters = ['All', 'Winning', 'Losing', 'Target achieved', 'Stop loss triggered'] as const

/** One of the three configuration columns. */
function Bay({ title, icon, children, className }: { title: string; icon: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-lg border border-hair bg-ink/[0.012] p-4', className)}>
      <h4 className="eyebrow mb-4 flex items-center gap-2 border-b border-hair pb-3 [&_svg]:text-brand">{icon}{title}</h4>
      {children}
    </section>
  )
}
/** Stop and target drawn to the same scale, so the trade's asymmetry is visible before running it. */
function RiskRewardBar({ stop, target }: { stop: number; target: number }) {
  const ok = stop > 0 && target > 0, share = ok ? (stop / (stop + target)) * 100 : 50
  return (
    <div className="well p-3" role="img" aria-label={ok ? `Risk to reward 1 to ${(target / stop).toFixed(2)}` : 'Risk to reward not available'}>
      <div className="flex items-center justify-between"><span className="eyebrow">Risk / Reward</span><span className="num text-xs font-medium">{ok ? `1 : ${(target / stop).toFixed(2)}` : 'n/a'}</span></div>
      <div className="mt-2.5 flex h-1.5 gap-0.5"><span className="rounded-l-sm bg-down transition-[width] duration-300" style={{ width: `${share}%` }} /><span className="flex-1 rounded-r-sm bg-up" /></div>
      <div className="num mt-2 flex justify-between text-[11px]"><span className="text-down">STOP -{stop}%</span><span className="text-up">TARGET +{target}%</span></div>
    </div>
  )
}

export default function Backtesting() {
  const { liveStrategyId, setLiveStrategyId, selected, selectLive, settings, toast } = useApp()
  const [confirmed, setConfirmed] = useState<ConfirmedStrategy[]>([]); const [loading, setLoading] = useState(true)
  const sid = confirmed.some(s => s.id === liveStrategyId) ? liveStrategyId : confirmed[0]?.id ?? ''
  const [range, setRange] = useState<Range>(presets[2].range())
  const [capital, setCapital] = useState(1000000); const [sizing, setSizing] = useState(20)
  const [target, setTarget] = useState(settings.target); const [stop, setStop] = useState(settings.stop)
  const [maxHold, setMaxHold] = useState(30); const [commission, setCommission] = useState(0.1); const [slippage, setSlippage] = useState(0.05)
  const [ambiguousBar, setAmbiguousBar] = useState<'stop' | 'target'>('stop')
  const [running, setRunning] = useState(false); const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [bucket, setBucket] = useState<Bucket>('Monthly')
  const [filter, setFilter] = useState<(typeof filters)[number]>('All')
  const [dr, setDr] = useState({ from: '', to: '' })
  const [page, setPage] = useState(1)
  const [sel, setSel] = useState<Trade | null>(null)

  useEffect(() => {
    let live = true
    api.confirmedStrategies().then(r => live && setConfirmed(r.strategies)).catch(e => live && setError((e as Error).message)).finally(() => live && setLoading(false))
    return () => { live = false }
  }, [])
  const saved = confirmed.find(s => s.id === sid)?.params
  // Choosing a strategy loads the values from its document; anything it does not define falls back to the defaults.
  useEffect(() => {
    if (!saved) return
    setTarget(saved.targetPct ?? settings.target); setStop(saved.stopLossPct ?? settings.stop); setMaxHold(saved.maxHoldingDays ?? 30)
    setAmbiguousBar(saved.conflictResolution === 'target_first' ? 'target' : 'stop')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved])

  // A value the document defines is shown locked; the rest stays editable.
  const locked = { target: saved?.targetPct != null, stop: saved?.stopLossPct != null, hold: saved?.maxHoldingDays != null, conflict: saved?.conflictResolution != null }
  const anyLocked = Object.values(locked).some(Boolean)

  const valid = !!range.start && range.start < range.end && target > 0 && stop > 0 && stop < 100 && capital > 0 && sizing > 0 && sizing <= 100
  const run = async () => {
    if (!selected || !sid) return
    if (!valid) { toast({ kind: 'error', title: 'Check your inputs', body: 'Dates, capital, position size, target and stop-loss must be valid.' }); return }
    setRunning(true); setError(null)
    try {
      const r = await api.backtest({ strategyId: sid, symbol: selected.symbol, exchange: selected.exchange, start: range.start, end: range.end, initialCapital: capital, positionPct: sizing, targetPct: target, stopPct: stop, maxHoldDays: Math.max(0, Math.round(maxHold)), commissionPct: commission, slippagePct: slippage, ambiguousBar })
      setResult(r); setPage(1); toast({ kind: 'success', title: 'Backtest complete', body: `${r.strategy.name} on ${r.stock.exchange}:${r.stock.symbol} · ${r.metrics.totalTrades} trade(s)${r.jobId ? ' · saved to your history' : ''}` }, true)
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Backtest failed.') } finally { setRunning(false) }
  }
  const strategyName = result?.strategy.name ?? 'Strategy'
  const c = result ? { capital: result.params.initialCapital, start: result.params.start, end: result.params.end, symbol: result.stock.symbol, exchange: result.stock.exchange, strategyName, target: result.params.targetPct, stop: result.params.stopPct } : null
  const trades: Trade[] = useMemo(() => (result?.trades ?? []).map(t => ({
    id: `T-${t.tradeNo}`, symbol: result!.stock.symbol, strategyId: result!.strategy.id, strategy: strategyName, entryDate: t.entryDate, exitDate: t.exitDate, entry: t.entryPrice, exit: t.exitPrice,
    target: t.targetPrice, stop: t.stopPrice, qty: t.quantity, fees: t.fees, pnl: t.pnl, ret: t.returnPct, outcome: t.outcome as Trade['outcome'], holdDays: t.holdDays, rulesAtEntry: result!.usedRules.filter(r => !r.startsWith('Exit')), winProbability: t.winProbability,
    pricePath: result!.prices.filter(p => p.date >= t.entryDate && p.date <= t.exitDate),
  })), [result, strategyName])
  const m = result?.metrics, ml = result?.ml
  const eq = useMemo(() => (result ? bucketSeries(result, bucket) : []), [result, bucket])
  // The bright theme sets --equity, so its curve is always indigo.
  const eqColor = `var(--equity, rgb(var(--${(m?.netPnl ?? 0) < 0 ? 'down' : 'up'})))`
  const monthly = result?.monthlyReturns ?? []
  const shown = useMemo(() => trades.filter(t =>
    (filter === 'All' || (filter === 'Winning' && t.pnl > 0) || (filter === 'Losing' && t.pnl < 0) || (filter === 'Target achieved' && t.outcome === 'Target Hit') || (filter === 'Stop loss triggered' && t.outcome === 'Stop Loss')) &&
    (!dr.from || t.entryDate >= dr.from) && (!dr.to || t.exitDate <= dr.to)).sort((a, b) => b.entryDate.localeCompare(a.entryDate)), [trades, filter, dr])
  const pageSize = 10, pages = Math.max(1, Math.ceil(shown.length / pageSize))
  const pie = ([['Target hit', 'Target Hit', 'up'], ['Stop loss', 'Stop Loss', 'down'], ['Exit rule', 'Signal Exit', 'cyan'], ['Time exit', 'Time Exit', 'warn'], ['Still open', 'End of Data', 'mute']] as const)
    .map(([name, outcome, color]) => ({ name, v: trades.filter(t => t.outcome === outcome).length, c: `rgb(var(--${color}))` })).filter(p => p.v > 0)
  const label = (b: string) => bucket === 'Yearly' ? b : bucket === 'Monthly' ? new Date(b + '-01').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }) : new Date(b).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Module 03 / Historical simulation" title="Backtesting" sub="Configure capital, position sizing, targets and stop-loss, then review how the strategy would have behaved." actions={<Badge className="num !text-[10px]">HISTORICAL SIMULATION · NOT LIVE TRADING</Badge>} />
      <Card glow className="z-10">
        <CardHeader eyebrow="Setup" title="Backtest configuration" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Bay title="Instrument & strategy" icon={<Crosshair size={13} />} className="space-y-4">
            <StockPicker label="Stock" value={selected} onSelect={h => selectLive({ symbol: h.symbol, exchange: h.exchange, name: h.name })} />
            <Select label="Strategy (confirmed only)" value={sid} onChange={setLiveStrategyId} options={confirmed.length ? confirmed.map(s => ({ value: s.id, label: s.name })) : [{ value: "", label: "No confirmed strategies" }]} />
            <div className="space-y-2 border-t border-hair pt-3 text-[11px] leading-relaxed text-mute">
              <p>Bars: <span className="num text-ink">1 day</span>. Signals use the close; orders fill at the next open.</p>
              {saved && <p>{anyLocked ? 'Locked values come from this strategy. To change one, edit its rules in My Strategies.' : 'This strategy does not define a target or stop-loss, so the defaults are shown.'}{saved.exitBasis === 'close' && <> It checks target and stop on the <b className="font-semibold text-ink">closing price</b>, so one candle can never hit both.</>}</p>}
            </div>
          </Bay>
          <Bay title="Risk & execution" icon={<SlidersHorizontal size={13} />} className="md:order-3 md:col-span-2 xl:order-none xl:col-span-1">
            <div className="grid grid-cols-2 content-start gap-x-3 gap-y-3.5">
              <NumberField label="Initial capital" value={capital} onChange={setCapital} suffix="₹" step={50000} min={10000} />
              <NumberField label="Position size" value={sizing} onChange={setSizing} suffix="%" min={1} max={100} />
              <NumberField label="Target" locked={locked.target} value={target} onChange={setTarget} suffix="%" step={0.5} min={0.5} />
              <NumberField label="Stop-loss" locked={locked.stop} value={stop} onChange={setStop} suffix="%" step={0.5} min={0.5} />
              <div className="col-span-2"><RiskRewardBar stop={stop} target={target} /></div>
              <div className="col-span-2"><NumberField label="Max holding" locked={locked.hold} value={maxHold} onChange={setMaxHold} suffix="trading days" min={0} /></div>
              <Select className="col-span-2" label="If one candle hits both" locked={locked.conflict} value={ambiguousBar} onChange={v => setAmbiguousBar(v as "stop" | "target")} options={[{ value: "stop", label: "Stop first (conservative)" }, { value: "target", label: "Target first" }]} />
              <NumberField label="Commission / side" value={commission} onChange={setCommission} suffix="%" step={0.01} />
              <NumberField label="Slippage / side" value={slippage} onChange={setSlippage} suffix="%" step={0.01} />
            </div>
          </Bay>
          <Bay title="Historical window" icon={<CalendarRange size={13} />}><DateRangeSelector value={range} onChange={setRange} compact /></Bay>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hair pt-4">
          <PeriodChip range={range} />
          <button className="btn-primary w-full !px-6 !py-2.5 sm:w-auto" onClick={run} disabled={running || !selected || !sid || !valid}>{running ? <Loader2 size={16} className="animate-spin" /> : <Play size={15} />}Run Backtest</button>
        </div>
      </Card>

      {error && !running && <div role="alert" className="rounded-md border border-down/30 bg-down/10 p-4 text-[13px] text-down">{error}{result && ' The result below is from your previous run.'}</div>}
      {running ? (<><div className="grid grid-cols-2 gap-4 md:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} rows={1} />)}</div><Card><ChartSkeleton h={300} /></Card></>) : !c ? (error ? null : <EmptyState icon={<Crosshair size={24} />} title="No backtest yet" body={loading ? "Loading your confirmed strategies…" : confirmed.length ? "Pick a stock and period, then run the backtest." : "Confirm a strategy first (Upload Strategy), then come back."} />) : !m || !ml || trades.length === 0 ? <div className="space-y-3"><EmptyState title="No trades were triggered" body="Nothing is estimated: with these rules and this period, no entry signal occurred. Try a longer period." />{result!.warnings.map(w => <div key={w} className="rounded-md border border-warn/25 bg-warn/[0.07] p-3 text-xs text-warn">{w}</div>)}</div> : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
            <div className="min-w-0"><div className="eyebrow mb-2">Result</div><h2 className="text-lg font-semibold">{c.strategyName} <span className="text-mute">on</span> <span className="num text-brand">{c.exchange}:{c.symbol}</span></h2></div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-mute"><PeriodChip range={{ start: c.start, end: c.end }} /><span>Capital <span className="num text-ink">{inr(c.capital)}</span></span><span>Target <span className="num text-up">{c.target}%</span></span><span>Stop <span className="num text-down">{c.stop}%</span></span></div>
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
          <div className="well space-y-2 p-4 text-xs leading-relaxed text-mute"><div>Data: <span className="text-ink">{result!.data.source}</span> · retrieved <span className="num text-ink">{new Date(result!.data.fetchedAt).toLocaleString()}</span> · <span className="num text-ink">{result!.data.bars}</span> bars, <span className="num">{fmtDate(result!.data.firstBar)}</span> to <span className="num">{fmtDate(result!.data.lastBar)}</span> · fees paid <span className="num text-ink">{inr(result!.metrics.totalFees)}</span></div>
            {result!.usedRules.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1">Rules used:</span>{result!.usedRules.map(r => <code key={r} className="rounded-sm border border-hair bg-elev/40 px-1.5 py-0.5 text-[11px] text-ink">{r}</code>)}</div>}
            {result!.warnings.map(w => <div key={w} className="flex gap-1.5 text-warn"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{w}</div>)}</div>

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

          <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="eyebrow mb-2">Analytics</div><h2 className="text-lg font-semibold">Performance</h2></div><Segmented options={['Daily', 'Weekly', 'Monthly', 'Yearly'] as const} value={bucket} onChange={setBucket} size="sm" /></div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="lg:col-span-2"><CardHeader eyebrow="Account" title="Equity curve" sub={`Account value, ${bucket.toLowerCase()} · starting ${inr(c.capital)}`} />
              <div className="h-[260px] sm:h-[340px]"><ResponsiveContainer width="100%"><AreaChart data={eq} margin={{ left: 0, right: 20, top: 6 }}>
                <defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={eqColor} stopOpacity={0.3} /><stop offset="100%" stopColor={eqColor} stopOpacity={0} /></linearGradient></defs>
                {grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={72} domain={['auto', 'auto']} tickFormatter={compactInr} />
                <RTooltip content={<ChartTooltip fmt={v => inr(v)} />} /><ReferenceLine y={c.capital} stroke="rgb(var(--mute))" strokeDasharray="4 4" />
                <Area type="monotone" dataKey="equity" name="Equity" stroke={eqColor} strokeWidth={1.75} fill="url(#eqg)" animationDuration={900} /></AreaChart></ResponsiveContainer></div></Card>
            <Card><CardHeader eyebrow="Per period" title="Profit / loss" sub="Change in account value per period, open positions included" />
              <div className="h-[260px] sm:h-[340px]"><ResponsiveContainer width="100%"><BarChart data={eq} margin={{ left: 0, right: 20, top: 6 }}>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={72} tickFormatter={compactInr} />
                <RTooltip content={<ChartTooltip fmt={v => inr(v)} />} /><ReferenceLine y={0} stroke="rgb(var(--mute))" strokeOpacity={0.35} />
                <Bar dataKey="pnl" name="P/L" radius={[3, 3, 0, 0]} animationDuration={800}>{eq.map((d, i) => <Cell key={i} fill={d.pnl >= 0 ? 'rgb(var(--up))' : 'rgb(var(--down))'} />)}</Bar></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader eyebrow="Calendar" title="Monthly returns" sub="Change in account value over each month" />
              <div className="h-[260px] sm:h-[340px]"><ResponsiveContainer width="100%"><BarChart data={monthly} margin={{ left: 0, right: 20, top: 6 }}>{grid}<XAxis dataKey="month" tickFormatter={m => new Date(m + '-01').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })} {...axis} minTickGap={20} /><YAxis {...axis} width={54} tickFormatter={v => v + '%'} />
                <RTooltip content={<ChartTooltip fmt={v => v + '%'} />} /><ReferenceLine y={0} stroke="rgb(var(--mute))" strokeOpacity={0.35} />
                <Bar dataKey="ret" name="Return" radius={[3, 3, 0, 0]}>{monthly.map((d, i) => <Cell key={i} fill={d.ret >= 0 ? 'rgb(var(--up))' : 'rgb(var(--down))'} />)}</Bar></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader eyebrow="Distribution" title="Winning vs losing trades" sub={`Closed trades, ${bucket.toLowerCase()}`} />
              <div className="h-[260px] sm:h-[340px]"><ResponsiveContainer width="100%"><BarChart data={eq} margin={{ left: 0, right: 20, top: 6 }}>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={30} allowDecimals={false} />
                <RTooltip content={<ChartTooltip />} /><Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="wins" name="Winning" stackId="a" fill="rgb(var(--up))" /><Bar dataKey="losses" name="Losing" stackId="a" fill="rgb(var(--down))" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader eyebrow="Exits" title="How trades closed" sub="Number of trades by exit reason" />
              <div className="flex min-h-[260px] flex-col items-center gap-4 sm:h-[340px] sm:flex-row"><div className="h-[200px] w-full min-w-0 flex-none sm:h-full sm:flex-1"><ResponsiveContainer width="100%"><PieChart><Pie data={pie} dataKey="v" nameKey="name" innerRadius="58%" outerRadius="85%" paddingAngle={3} stroke="none" animationDuration={800}>{pie.map(p => <Cell key={p.name} fill={p.c} />)}</Pie><RTooltip content={<ChartTooltip />} /></PieChart></ResponsiveContainer></div>
                <ul className="w-full shrink-0 sm:w-44 divide-y divide-hair text-xs">{pie.map(p => <li key={p.name} className="flex items-center gap-2.5 py-2.5"><span className="h-2.5 w-0.5" style={{ background: p.c }} /><span className="text-mute">{p.name}</span><span className="num ml-auto font-medium">{p.v}<span className="ml-2 inline-block w-9 text-right text-mute">{Math.round((p.v / trades.length) * 100)}%</span></span></li>)}</ul></div></Card>
            <Card><CardHeader eyebrow="Activity" title="Trade frequency" sub={`Trades closed, ${bucket.toLowerCase()}`} />
              <div className="h-[260px] sm:h-[340px]"><ResponsiveContainer width="100%"><BarChart data={eq} margin={{ left: 0, right: 20, top: 6 }}>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={30} allowDecimals={false} /><RTooltip content={<ChartTooltip />} /><Bar dataKey="count" name="Trades" fill="rgb(var(--cyan))" fillOpacity={0.75} radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader eyebrow="Risk" title="Drawdown" sub="Peak-to-trough decline in equity" />
              <div className="h-[260px] sm:h-[340px]"><ResponsiveContainer width="100%"><AreaChart data={eq} margin={{ left: 0, right: 20, top: 6 }}><defs><linearGradient id="ddg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="rgb(var(--down))" stopOpacity={0} /><stop offset="100%" stopColor="rgb(var(--down))" stopOpacity={0.34} /></linearGradient></defs>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={54} tickFormatter={v => v + '%'} /><RTooltip content={<ChartTooltip fmt={v => v + '%'} />} /><Area type="monotone" dataKey="drawdown" name="Drawdown" stroke="rgb(var(--down))" strokeWidth={1.75} fill="url(#ddg)" /></AreaChart></ResponsiveContainer></div></Card>
          </div>

          <Card pad={false}>
            <div className="p-5 pb-4"><CardHeader eyebrow="Blotter" title="Trade performance breakdown" sub="Select any row for full trade details" />
              <div className="flex flex-wrap items-center gap-3">
                <Segmented options={filters} value={filter} onChange={v => { setFilter(v); setPage(1) }} size="sm" />
                <div className="flex flex-wrap items-center gap-2 text-xs text-mute xl:ml-auto"><span className="w-full sm:w-auto">Entry from</span><input type="date" aria-label="From" className="input num min-w-0 !py-1.5 sm:!w-auto" value={dr.from} onChange={e => { setDr({ ...dr, from: e.target.value }); setPage(1) }} />to<input type="date" aria-label="To" className="input num min-w-0 !py-1.5 sm:!w-auto" value={dr.to} onChange={e => { setDr({ ...dr, to: e.target.value }); setPage(1) }} />{(dr.from || dr.to) && <button className="font-semibold text-brand" onClick={() => setDr({ from: '', to: '' })}>Clear</button>}</div>
              </div></div>
            {shown.length === 0 ? <div className="p-5 pt-0"><EmptyState icon={<Crosshair size={24} />} title="No trades match these filters" body="Try clearing the date range or choosing another outcome." /></div> : <>
              <TradeTable trades={shown.slice((page - 1) * pageSize, page * pageSize)} scale={trades} onSelect={setSel} />
              <Pagination page={page} pages={pages} onChange={setPage} total={shown.length} pageSize={pageSize} /></>}
          </Card>
        </>
      )}
      <TradeDrawer trade={sel} onClose={() => setSel(null)} />
    </div>
  )
}