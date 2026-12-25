import { useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowDownRight, BrainCircuit, Coins, ArrowUpRight, Crosshair, Gauge, Loader2, Percent, Play, Repeat, Scale, ShieldAlert, Target, TrendingDown, Wallet } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api, ApiError, type BacktestResult, type ConfirmedStrategy } from '../lib/api'
import { bucketSeries, type Bucket } from '../lib/equity'
import { StockPicker } from '../components/StockPicker'
import type { Trade } from '../data/mock'
import { DateRangeSelector, PeriodChip, presets, type Range } from '../components/DateRange'
import { TradeDrawer, TradeTable } from '../components/domain'
import { Card, CardHeader, ChartSkeleton, ChartTooltip, Badge, EmptyState, MetricCard, NumberField, PageHeader, Pagination, Segmented, Select, CardSkeleton } from '../components/ui/primitives'
import { cn, compactInr, fmtDate, inr, pct } from '../lib/utils'

const axis = { tick: { fill: 'rgb(var(--mute))', fontSize: 11 }, axisLine: { stroke: 'rgb(var(--line))' }, tickLine: false } as const
const grid = <CartesianGrid stroke="rgb(var(--line))" fill="rgb(var(--panel))" fillOpacity={0.6} vertical={false} />
const filters = ['All', 'Winning', 'Losing', 'Target achieved', 'Stop loss triggered'] as const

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

  const valid = range.start < range.end && target > 0 && stop > 0 && stop < 100 && capital > 0 && sizing > 0 && sizing <= 100
  const run = async () => {
    if (!selected || !sid) return
    if (!valid) { toast({ kind: 'error', title: 'Check your inputs', body: 'Dates, capital, position size, target and stop-loss must be valid.' }); return }
    setRunning(true); setError(null)
    try {
      const r = await api.backtest({ strategyId: sid, symbol: selected.symbol, exchange: selected.exchange, start: range.start, end: range.end, initialCapital: capital, positionPct: sizing, targetPct: target, stopPct: stop, maxHoldDays: Math.max(0, Math.round(maxHold)), commissionPct: commission, slippagePct: slippage, ambiguousBar })
      setResult(r); setPage(1); toast({ kind: 'success', title: 'Backtest complete', body: `${r.metrics.totalTrades} trade(s)${r.jobId ? ' · saved to your history' : ''}` })
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Backtest failed.') } finally { setRunning(false) }
  }
  const strategyName = result?.strategy.name ?? 'Strategy'
  const c = result ? { capital: result.params.initialCapital, start: result.params.start, end: result.params.end, symbol: result.stock.symbol, exchange: result.stock.exchange, strategyName, target: result.params.targetPct, stop: result.params.stopPct } : null
  const trades: Trade[] = useMemo(() => (result?.trades ?? []).map(t => ({
    id: `T-${t.tradeNo}`, symbol: result!.stock.symbol, strategyId: result!.strategy.id, strategy: strategyName, entryDate: t.entryDate, exitDate: t.exitDate, entry: t.entryPrice, exit: t.exitPrice,
    target: t.targetPrice, stop: t.stopPrice, qty: t.quantity, pnl: t.pnl, ret: t.returnPct, outcome: t.outcome as Trade['outcome'], holdDays: t.holdDays, rulesAtEntry: result!.usedRules.filter(r => !r.startsWith('Exit')), winProbability: t.winProbability,
    pricePath: result!.prices.filter(p => p.date >= t.entryDate && p.date <= t.exitDate),
  })), [result, strategyName])
  const m = result?.metrics, ml = result?.ml
  const eq = useMemo(() => (result ? bucketSeries(result, bucket) : []), [result, bucket])
  const monthly = result?.monthlyReturns ?? []
  const shown = useMemo(() => trades.filter(t =>
    (filter === 'All' || (filter === 'Winning' && t.pnl > 0) || (filter === 'Losing' && t.pnl < 0) || (filter === 'Target achieved' && t.outcome === 'Target Hit') || (filter === 'Stop loss triggered' && t.outcome === 'Stop Loss')) &&
    (!dr.from || t.entryDate >= dr.from) && (!dr.to || t.exitDate <= dr.to)).sort((a, b) => b.entryDate.localeCompare(a.entryDate)), [trades, filter, dr])
  const pageSize = 10, pages = Math.max(1, Math.ceil(shown.length / pageSize))
  const pie = ([['Target hit', 'Target Hit', 'up'], ['Stop loss', 'Stop Loss', 'down'], ['Exit rule', 'Signal Exit', 'brand'], ['Time exit', 'Time Exit', 'warn'], ['Still open', 'End of Data', 'mute']] as const)
    .map(([name, outcome, color]) => ({ name, v: trades.filter(t => t.outcome === outcome).length, c: `rgb(var(--${color}))` })).filter(p => p.v > 0)
  const label = (b: string) => bucket === 'Yearly' ? b : bucket === 'Monthly' ? new Date(b + '-01').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }) : new Date(b).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Historical simulation" title="Backtesting" sub="Configure capital, position sizing, targets and stop-loss, then review how the strategy would have behaved." actions={<Badge tone="warn">HISTORICAL SIMULATION · NOT LIVE TRADING</Badge>} />
      <Card glow>
        <CardHeader title="Backtest configuration" />
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4">
            <StockPicker label="Stock" value={selected} onSelect={h => selectLive({ symbol: h.symbol, exchange: h.exchange, name: h.name })} />
            <Select label="Strategy (confirmed only)" value={sid} onChange={setLiveStrategyId} options={confirmed.length ? confirmed.map(s => ({ value: s.id, label: s.name })) : [{ value: "", label: "No confirmed strategies" }]} />
            <div className="text-xs text-mute">Bars: <b className="text-ink">daily (1day)</b>. Signals use the close; orders fill at the next open.</div>
            {saved && <div className="text-xs text-mute">{saved.targetPct !== null || saved.stopLossPct !== null || saved.maxHoldingDays !== null ? 'Target, stop-loss and holding period were filled from this strategy where it defines them.' : 'This strategy does not define a target or stop-loss, so the defaults are shown.'}{saved.exitBasis === 'close' && <> It checks target and stop on the <b className="text-ink">closing price</b>, so one candle can never hit both.</>}</div>}
          </div>
          <div className="grid grid-cols-2 content-start gap-4">
            <div className="col-span-2"><NumberField label="Initial capital" value={capital} onChange={setCapital} suffix="₹" step={50000} min={10000} /></div>
            <NumberField label="Position size" value={sizing} onChange={setSizing} suffix="%" min={1} max={100} />
            <div className="col-span-1" />
            <NumberField label="Target" value={target} onChange={setTarget} suffix="%" step={0.5} min={0.5} />
            <NumberField label="Stop-loss" value={stop} onChange={setStop} suffix="%" step={0.5} min={0.5} />
            <NumberField label="Max holding (trading days)" value={maxHold} onChange={setMaxHold} min={0} /><NumberField label="Commission / side" value={commission} onChange={setCommission} suffix="%" step={0.01} />
            <NumberField label="Slippage / side" value={slippage} onChange={setSlippage} suffix="%" step={0.01} />
            <Select label="If one candle hits both" value={ambiguousBar} onChange={v => setAmbiguousBar(v as "stop" | "target")} options={[{ value: "stop", label: "Assume stop first (conservative)" }, { value: "target", label: "Assume target first" }]} />
            <div className="col-span-2 text-xs text-mute">Risk/reward at entry: <b className="num text-ink">1 : {(target / stop).toFixed(2)}</b></div>
          </div>
          <div><label className="label">Historical period</label><DateRangeSelector value={range} onChange={setRange} compact /></div>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <PeriodChip range={range} />
          <button className="btn-primary" onClick={run} disabled={running || !selected || !sid || !valid}>{running ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}Run Backtest</button>
        </div>
      </Card>

      {running ? (<><div className="grid grid-cols-2 gap-4 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} rows={1} />)}</div><Card><ChartSkeleton h={300} /></Card></>) : !c ? (error ? <div role="alert" className="rounded-lg border border-down/30 bg-down/10 p-4 text-sm text-down">{error}</div> : <EmptyState icon={<Crosshair size={24} />} title="No backtest yet" body={loading ? "Loading your confirmed strategies…" : confirmed.length ? "Pick a stock and period, then run the backtest." : "Confirm a strategy first (Upload Strategy), then come back."} />) : !m || !ml || trades.length === 0 ? <div className="space-y-3"><EmptyState title="No trades were triggered" body="Nothing is estimated: with these rules and this period, no entry signal occurred. Try a longer period." />{result!.warnings.map(w => <div key={w} className="rounded-lg border border-warn/30 bg-warn/10 p-3 text-xs text-warn">{w}</div>)}</div> : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-mute"><span><b className="text-ink">{c.strategyName}</b> on <b className="text-ink">{c.exchange}:{c.symbol}</b></span><PeriodChip range={{ start: c.start, end: c.end }} /><span>· capital <b className="num text-ink">{inr(c.capital)}</b> · target <b className="num text-up">{c.target}%</b> · stop <b className="num text-down">{c.stop}%</b></span></div>
          {error && <div role="alert" className="rounded-lg border border-down/30 bg-down/10 p-3 text-sm text-down">{error}</div>}
          <div className="space-y-2 rounded-xl border border-line bg-card/60 p-4 text-xs text-mute"><div>Data: <b className="text-ink">{result!.data.source}</b> · retrieved <b className="num text-ink">{new Date(result!.data.fetchedAt).toLocaleString()}</b> · {result!.data.bars} bars ({fmtDate(result!.data.firstBar)} → {fmtDate(result!.data.lastBar)}) · fees paid <b className="num text-ink">{inr(result!.metrics.totalFees)}</b></div>
            {result!.usedRules.length > 0 && <div>Rules used: {result!.usedRules.join(' · ')}</div>}
            {result!.warnings.map(w => <div key={w} className="flex gap-1.5 text-warn"><span>⚠</span>{w}</div>)}</div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Win rate" numeric={m.winRate} format={n => n.toFixed(1) + '%'} tone={m.winRate >= 50 ? 'up' : 'down'} icon={<Percent size={15} />} />
            <MetricCard label="Loss rate" numeric={m.lossRate} format={n => n.toFixed(1) + '%'} tone="down" icon={<TrendingDown size={15} />} />
            <MetricCard label="ML accuracy" value={m.accuracy === null ? 'n/a' : m.accuracy.toFixed(1) + '%'} tone={m.accuracy === null ? 'neutral' : m.accuracy > (ml.baselineAccuracy ?? 100) ? 'up' : 'warn'} icon={<BrainCircuit size={15} />} sub={ml.available ? `always guessing the usual outcome: ${ml.baselineAccuracy!.toFixed(1)}%` : 'not enough data'} />
            <MetricCard label="Total trades" numeric={m.totalTrades} icon={<Repeat size={15} />} />
            <MetricCard label="Winning trades" numeric={m.winningTrades} tone="up" icon={<ArrowUpRight size={15} />} />
            <MetricCard label="Losing trades" numeric={m.losingTrades} tone="down" icon={<ArrowDownRight size={15} />} />
            <MetricCard label="Target hit rate" numeric={m.targetHitRate} format={n => n.toFixed(1) + '%'} tone="up" icon={<Target size={15} />} />
            <MetricCard label="Stop-loss hit rate" numeric={m.stopHitRate} format={n => n.toFixed(1) + '%'} tone="down" icon={<ShieldAlert size={15} />} />
            <MetricCard label="Net profit / loss" value={(m.netPnl >= 0 ? '+' : '−') + compactInr(Math.abs(m.netPnl))} tone={m.netPnl >= 0 ? 'up' : 'down'} icon={<Wallet size={15} />} sub={pct(m.returnPct, 2, true) + ' on capital'} />
            <MetricCard label="Average profit" value={compactInr(m.avgProfit)} tone="up" icon={<Activity size={15} />} />
            <MetricCard label="Average loss" value={'−' + compactInr(m.avgLoss)} tone="down" icon={<Activity size={15} />} />
            <MetricCard label="Max drawdown" value={compactInr(m.maxDrawdown)} tone="warn" icon={<Gauge size={15} />} sub={pct(m.maxDrawdownPct, 1) + ' from peak'} />
            <MetricCard label="Risk / reward" value={m.riskReward === null ? 'n/a' : '1 : ' + m.riskReward.toFixed(2)} tone={(m.riskReward ?? 0) >= 1 ? 'cyan' : 'warn'} icon={<Scale size={15} />} sub={m.riskReward === null ? 'needs wins and losses' : 'avg win ÷ avg loss'} />
            <MetricCard label="Profit factor" value={m.profitFactor === null ? 'n/a' : m.profitFactor.toFixed(2)} tone={m.profitFactor === null ? 'neutral' : m.profitFactor >= 1 ? 'up' : 'down'} icon={<Scale size={15} />} sub={m.profitFactor === null ? 'no losing trades' : 'total wins ÷ total losses'} />
            <MetricCard label="Total fees" value={compactInr(m.totalFees)} icon={<Coins size={15} />} sub="commission, both sides" />
          </div>

          <Card>
            <CardHeader title="ML signal check" sub={ml.available ? `${ml.model} · ${ml.method}` : 'Not available for this run'} />
            {!ml.available ? <p className="text-sm text-mute">{ml.reason}</p> : (<>
              <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">{([
                ['Accuracy on unseen days', `${ml.accuracy!.toFixed(1)}%`], ['Always guessing the usual outcome', `${ml.baselineAccuracy!.toFixed(1)}%`],
                ['Accuracy on your trades', ml.tradeAccuracy == null ? 'n/a' : `${ml.tradeAccuracy.toFixed(1)}% of ${ml.tradesScored}`], ['ROC AUC (0.5 = chance)', ml.rocAuc == null ? 'n/a' : ml.rocAuc.toFixed(2)],
              ] as const).map(([k, v]) => <div key={k} className="rounded-lg border border-line p-3"><dt className="text-xs text-mute">{k}</dt><dd className="num mt-0.5 font-semibold">{v}</dd></div>)}</dl>
              <p className="mt-3 text-xs text-mute">For each day, the model estimates the chance that a trade opened with these settings would end in profit. It learned from {ml.trainSamples} days ({fmtDate(ml.trainPeriod![0])} → {fmtDate(ml.trainPeriod![1])}) and was tested on {ml.testSamples} later days. {ml.accuracy! > ml.baselineAccuracy! ? 'It did better than always guessing the usual outcome.' : 'It did not beat always guessing the usual outcome, so do not rely on its probabilities here.'} It does not change which trades are taken. Most used signals: {ml.topFeatures!.slice(0, 3).map(f => f.name.replace(/_/g, ' ')).join(', ')}.</p>
            </>)}
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Performance</h2><Segmented options={['Daily', 'Weekly', 'Monthly', 'Yearly'] as const} value={bucket} onChange={setBucket} size="sm" /></div>
          <div className="grid gap-6 xl:grid-cols-2">
            <Card><CardHeader title="Equity curve" sub={`Account value, ${bucket.toLowerCase()} · starting ${inr(c.capital)}`} />
              <div className="h-[270px]"><ResponsiveContainer><AreaChart data={eq} margin={{ left: 0, right: 8 }}>
                <defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="rgb(var(--brand))" stopOpacity={0.22} /><stop offset="100%" stopColor="rgb(var(--brand))" stopOpacity={0} /></linearGradient></defs>
                {grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={72} domain={['auto', 'auto']} tickFormatter={compactInr} />
                <RTooltip content={<ChartTooltip fmt={v => inr(v)} />} /><ReferenceLine y={c.capital} stroke="rgb(var(--mute))" strokeDasharray="4 4" />
                <Area type="monotone" dataKey="equity" name="Equity" stroke="rgb(var(--brand))" strokeWidth={1.75} fill="url(#eqg)" animationDuration={900} /></AreaChart></ResponsiveContainer></div></Card>
            <Card><CardHeader title="Profit / loss" sub="Change in account value per period, open positions included" />
              <div className="h-[270px]"><ResponsiveContainer><BarChart data={eq} margin={{ left: 0, right: 8 }}>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={72} tickFormatter={compactInr} />
                <RTooltip content={<ChartTooltip fmt={v => inr(v)} />} /><ReferenceLine y={0} stroke="rgb(var(--line))" />
                <Bar dataKey="pnl" name="P/L" radius={[2, 2, 0, 0]} animationDuration={800}>{eq.map((d, i) => <Cell key={i} fill={d.pnl >= 0 ? 'rgb(var(--up))' : 'rgb(var(--down))'} />)}</Bar></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader title="Monthly returns" sub="Change in account value over each month" />
              <div className="h-[250px]"><ResponsiveContainer><BarChart data={monthly} margin={{ left: 0, right: 8 }}>{grid}<XAxis dataKey="month" tickFormatter={m => new Date(m + '-01').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })} {...axis} minTickGap={20} /><YAxis {...axis} width={44} tickFormatter={v => v + '%'} />
                <RTooltip content={<ChartTooltip fmt={v => v + '%'} />} /><ReferenceLine y={0} stroke="rgb(var(--line))" />
                <Bar dataKey="ret" name="Return" radius={[2, 2, 0, 0]}>{monthly.map((d, i) => <Cell key={i} fill={d.ret >= 0 ? 'rgb(var(--cyan))' : 'rgb(var(--down))'} />)}</Bar></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader title="Winning vs losing trades" sub={`Closed trades, ${bucket.toLowerCase()}`} />
              <div className="h-[250px]"><ResponsiveContainer><BarChart data={eq} margin={{ left: 0, right: 8 }}>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={30} allowDecimals={false} />
                <RTooltip content={<ChartTooltip />} /><Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="wins" name="Winning" stackId="a" fill="rgb(var(--up))" /><Bar dataKey="losses" name="Losing" stackId="a" fill="rgb(var(--down))" radius={[2, 2, 0, 0]} /></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader title="How trades closed" sub="Number of trades by exit reason" />
              <div className="flex h-[240px] items-center"><div className="h-full flex-1"><ResponsiveContainer><PieChart><Pie data={pie} dataKey="v" nameKey="name" innerRadius="58%" outerRadius="85%" paddingAngle={3} stroke="none" animationDuration={800}>{pie.map(p => <Cell key={p.name} fill={p.c} />)}</Pie><RTooltip content={<ChartTooltip />} /></PieChart></ResponsiveContainer></div>
                <ul className="w-40 space-y-3 text-sm">{pie.map(p => <li key={p.name} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: p.c }} /><span className="text-mute">{p.name}</span><span className="num ml-auto font-semibold">{p.v}</span></li>)}</ul></div></Card>
            <Card><CardHeader title="Trade frequency" sub={`Trades closed, ${bucket.toLowerCase()}`} />
              <div className="h-[240px]"><ResponsiveContainer><BarChart data={eq} margin={{ left: 0, right: 8 }}>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={30} allowDecimals={false} /><RTooltip content={<ChartTooltip />} /><Bar dataKey="count" name="Trades" fill="rgb(var(--brand))" radius={[2, 2, 0, 0]} /></BarChart></ResponsiveContainer></div></Card>
            <Card><CardHeader title="Drawdown" sub="Peak-to-trough decline in equity" />
              <div className="h-[240px]"><ResponsiveContainer><AreaChart data={eq} margin={{ left: 0, right: 8 }}><defs><linearGradient id="ddg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="rgb(var(--down))" stopOpacity={0} /><stop offset="100%" stopColor="rgb(var(--down))" stopOpacity={0.22} /></linearGradient></defs>{grid}<XAxis dataKey="key" tickFormatter={label} {...axis} minTickGap={30} /><YAxis {...axis} width={44} tickFormatter={v => v + '%'} /><RTooltip content={<ChartTooltip fmt={v => v + '%'} />} /><Area type="monotone" dataKey="drawdown" name="Drawdown" stroke="rgb(var(--down))" strokeWidth={1.75} fill="url(#ddg)" /></AreaChart></ResponsiveContainer></div></Card>
          </div>

          <Card pad={false}>
            <div className="p-5 pb-3"><CardHeader title="Trade performance breakdown" sub="Click any row for full trade details" />
              <div className="flex flex-wrap items-center gap-3">
                <Segmented options={filters} value={filter} onChange={v => { setFilter(v); setPage(1) }} size="sm" />
                <div className="flex flex-wrap items-center gap-2 text-xs text-mute sm:ml-auto">Entry from<input type="date" aria-label="From" className="input num !w-auto !py-1.5" value={dr.from} onChange={e => { setDr({ ...dr, from: e.target.value }); setPage(1) }} />to<input type="date" aria-label="To" className="input num !w-auto !py-1.5" value={dr.to} onChange={e => { setDr({ ...dr, to: e.target.value }); setPage(1) }} />{(dr.from || dr.to) && <button className="font-semibold text-brand" onClick={() => setDr({ from: '', to: '' })}>Clear</button>}</div>
              </div></div>
            {shown.length === 0 ? <div className="p-5 pt-0"><EmptyState icon={<Crosshair size={24} />} title="No trades match these filters" body="Try clearing the date range or choosing another outcome." /></div> : <>
              <TradeTable trades={shown.slice((page - 1) * pageSize, page * pageSize)} onSelect={setSel} />
              <Pagination page={page} pages={pages} onChange={setPage} total={shown.length} pageSize={pageSize} /></>}
          </Card>
        </>
      )}
      <TradeDrawer trade={sel} onClose={() => setSel(null)} />
    </div>
  )
}