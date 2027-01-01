import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarRange, Crosshair, Loader2, Play, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api, ApiError, type BacktestResult, type ConfirmedStrategy, type SavedPdf } from '../lib/api'
import { StockPicker } from '../components/StockPicker'
import type { Kept } from '../components/BacktestResults'
import { DateRangeSelector, PeriodChip, presets, type Range } from '../components/DateRange'
import { Card, CardHeader, ChartSkeleton, Badge, EmptyState, NumberField, PageHeader, Select, CardSkeleton } from '../components/ui/primitives'
import { holdingWindow, presetDays, RISK_LEVELS, sizePosition, TRADING_STYLES, type Sizing, type TradingStyle } from '../lib/risk'
import { documentExits, isCustomized } from '../lib/tuning'
import { cn, inr, RUN_BACKTEST } from '../lib/utils'

/** The charts are a separate download. It starts as soon as this page opens, so it is ready before the first result. */
const loadResults = () => import('../components/BacktestResults')
const BacktestResults = lazy(loadResults)

/** One of the three configuration columns. */
function Bay({ title, icon, right, children, className }: { title: string; icon: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-lg border border-hair bg-ink/[0.012] p-4', className)}>
      <div className="mb-4 border-b border-hair pb-3">
        <h4 className="eyebrow flex items-center gap-2 [&_svg]:text-brand">{icon}{title}</h4>
        {right}
      </div>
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

/** Worked out from the capital, the risk limit and the stop-loss. It is never typed in. */
function PositionSize({ sizing, target }: { sizing: Sizing | null; target: number }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-1.5 text-xs font-medium text-mute"><span>Position size</span><span className="num shrink-0 rounded-sm border border-brand/25 bg-brand/[0.08] px-1 text-[9px] font-medium leading-[14px] text-brand">AUTO</span></div>
      <output aria-label="Position size" className="input input-locked num block" title="Calculated from your capital, risk per trade and stop-loss">{sizing ? `${sizing.positionPct}% · ${inr(sizing.allocated)} · ${sizing.riskPct}% risk` : 'Needs capital and a stop-loss'}</output>
      {sizing && <p className="mt-1.5 text-[11px] leading-relaxed text-mute">First trade: about <span className="num text-down">{inr(sizing.maxRisk)}</span> lost at the stop-loss{target > 0 && <>, <span className="num text-up">{inr(sizing.allocated * target / 100)}</span> gained at the target</>}, before costs and price gaps. {sizing.capped ? 'The stop-loss is tighter than the risk limit, so the position is capped at 100% of capital.' : 'Later trades use the same % of the account.'}</p>}
    </div>
  )
}

export default function Backtesting() {
  const { liveStrategyId, setLiveStrategyId, savedPdfs, pdfsLoading, pdfsError, putPdf, livePdfId, setLivePdfId, selected, selectLive, settings, toast, reduceMotion } = useApp()
  const nav = useNavigate()
  const [confirmed, setConfirmed] = useState<ConfirmedStrategy[]>([]); const [strategiesLoading, setLoading] = useState(true)
  const loading = strategiesLoading || pdfsLoading
  // What is tested: the PDF named in the address or chosen earlier, else a confirmed strategy, else the newest PDF.
  const urlPdf = useSearchParams()[0].get('pdfId')
  useEffect(() => { if (urlPdf) setLivePdfId(urlPdf) }, [urlPdf, setLivePdfId])
  const askedPdf = urlPdf ?? livePdfId
  const pdf = savedPdfs.find(p => p.id === askedPdf) ?? (!askedPdf && !strategiesLoading && !confirmed.length ? savedPdfs[0] : undefined)
  const lost = !!urlPdf && !loading && !pdfsError && !pdf
  const sid = pdf ? '' : confirmed.some(s => s.id === liveStrategyId) ? liveStrategyId : confirmed[0]?.id ?? ''
  const choose = (v: string) => {
    const [kind, id] = v.split(':')
    setPicked(null)
    if (kind === 'pdf') { setLivePdfId(id); nav(`/backtest?pdfId=${id}`, { replace: true }) } else { setLiveStrategyId(id); nav('/backtest', { replace: true }) }
  }
  // A PDF can hold several strategies. The first one that can be tested is chosen until the user picks another.
  const [part, setPart] = useState({ pdf: '', index: 0 })
  const partOf = (p: SavedPdf) => (part.pdf === p.id ? part.index : Math.max(0, p.strategies?.findIndex(s => s.testable) ?? 0))
  // A PDF is read once, when it is selected, so its own values can be shown before the first run. A run that starts meanwhile waits for the same reading.
  const reads = useRef(new Map<string, Promise<SavedPdf>>()), tried = useRef(new Set<string>())
  const [readingIds, setReadingIds] = useState<string[]>([]); const [readError, setReadError] = useState({ pdf: '', text: '' })
  const reading = !!pdf && readingIds.includes(pdf.id)
  const readPdf = (id: string) => {
    const open = reads.current.get(id)
    if (open) return open
    setReadingIds(x => [...x, id]); setReadError({ pdf: '', text: '' })
    const p = api.preparePdf(id).then(r => { putPdf(r); return r })
      .catch(e => { setReadError({ pdf: id, text: (e as Error).message }); throw e }).finally(() => { reads.current.delete(id); setReadingIds(x => x.filter(y => y !== id)) })
    reads.current.set(id, p)
    return p
  }
  const unread = pdf && !pdf.strategies ? pdf.id : ''
  useEffect(() => {
    if (!unread || tried.current.has(unread)) return
    tried.current.add(unread); readPdf(unread).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread])
  const [range, setRange] = useState<Range>(presets[2].range())
  const [capital, setCapital] = useState(1000000); const [riskPct, setRiskPct] = useState<number>(1)
  const [target, setTarget] = useState(settings.target); const [stop, setStop] = useState(settings.stop)
  const [picked, setPicked] = useState<{ source: string; style: TradingStyle } | null>(null); const [commission, setCommission] = useState(0.1); const [slippage, setSlippage] = useState(0.05)
  const [ambiguousBar, setAmbiguousBar] = useState<'stop' | 'target'>('stop')
  const [running, setRunning] = useState(false); const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [kept] = useState<Kept>(() => ({ bucket: 'Monthly', filter: 'All', dr: { from: '', to: '' } }))

  useEffect(() => { void loadResults().catch(() => undefined) }, [])
  useEffect(() => {
    let live = true
    api.confirmedStrategies().then(r => live && setConfirmed(r.strategies)).catch(e => live && setError((e as Error).message)).finally(() => live && setLoading(false))
    return () => { live = false }
  }, [])
  const saved = pdf ? pdf.strategies?.[partOf(pdf)]?.params : confirmed.find(s => s.id === sid)?.params
  const source = pdf ? `pdf:${pdf.id}` : sid ? `strategy:${sid}` : ''
  const keyOf = (p?: SavedPdf) => (p ? `pdf:${p.id}:${partOf(p)}` : source)
  const tested = keyOf(pdf)
  // Choosing a strategy loads the values from its document; anything it does not define falls back to the defaults.
  // A PDF that is read later keeps what the user typed meanwhile for the values it does not state.
  const filled = useRef({ source: '', read: true })
  useEffect(() => {
    const late = filled.current.source === source && !filled.current.read
    filled.current = { source, read: !!saved }
    setTarget(t => saved?.targetPct ?? (late ? t : settings.target)); setStop(s => saved?.stopLossPct ?? (late ? s : settings.stop))
    setAmbiguousBar(b => (saved?.conflictResolution ? (saved.conflictResolution === 'target_first' ? 'target' : 'stop') : late ? b : 'stop'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tested, !saved])

  // What the document states is locked until one backtest of this strategy has completed, so the first run is the strategy as written.
  // `baseline` names the strategy that run belongs to. Choosing another one clears it.
  const [baseline, setBaseline] = useState('')
  useEffect(() => setBaseline(b => (b === tested ? b : '')), [tested])
  const doc = documentExits(saved), states = Object.keys(doc).length > 0
  const unlocked = !!tested && baseline === tested
  const customized = unlocked && isCustomized(doc, { target, stop, conflict: ambiguousBar })
  const resetExits = () => { if (doc.target != null) setTarget(doc.target); if (doc.stop != null) setStop(doc.stop); if (doc.conflict) setAmbiguousBar(doc.conflict) }
  const wait = reading && !saved && 'READING PDF'
  const locked = { target: wait || (!unlocked && doc.target != null), stop: wait || (!unlocked && doc.stop != null), conflict: wait || (!unlocked && !!doc.conflict) }
  // Both follow the form directly, so they can never lag behind it. A picked style belongs to the strategy it was picked for.
  const sizing = sizePosition(capital, riskPct, stop)
  const pick = picked?.source === source ? picked.style : null
  const hold = holdingWindow(saved?.maxHoldingDays, pick)
  const setStyle = (style: TradingStyle | null) => setPicked(style && { source, style })

  /** The first thing that stops a run, in words the user can act on. Pressing Run Backtest always runs the test or says this. */
  const problem = loading ? 'Your PDFs and strategies are still loading. Try again in a moment.'
    : !source ? 'Upload a PDF first, in Upload Strategy.'
    : !selected ? 'Choose a stock first.'
    : !range.start || !range.end || range.start >= range.end ? 'The start date must be before the end date.'
    : !(target > 0 && stop > 0 && stop < 100) ? 'Target and stop-loss must be above 0.'
    : !sizing ? 'Enter a capital amount above 0.' : null
  const current = useRef(tested); current.current = tested
  const page = useRef<HTMLDivElement>(null), output = useRef<HTMLDivElement>(null)
  const run = async () => {
    if (running) return
    if (problem || !selected || !sizing) {
      toast({ kind: 'error', title: 'Backtest not started', body: problem ?? '' })
      if (!loading && source && !selected) page.current?.querySelector<HTMLInputElement>('[aria-label="Search stock"]')?.focus()
      return
    }
    setRunning(true); setError(null)
    try {
      let size = sizing, window = hold
      let what: { strategyId: string } | { pdfId: string; pdfStrategy: number } = { strategyId: sid }
      let key = tested
      if (pdf) {  // normally read when it was selected; after the first time the server has its logic
        const ready = pdf.strategies ? pdf : await readPdf(pdf.id)
        key = keyOf(ready)
        const read = ready.strategies?.[partOf(ready)]?.params
        size = sizePosition(capital, riskPct, customized ? stop : read?.stopLossPct ?? stop) ?? sizing; window = holdingWindow(read?.maxHoldingDays, pick)
        what = { pdfId: pdf.id, pdfStrategy: partOf(ready) }
      }
      const r = await api.backtest({ ...what, symbol: selected.symbol, exchange: selected.exchange, start: range.start, end: range.end, initialCapital: capital, positionPct: size.positionPct, riskPerTradePct: riskPct, targetPct: target, stopPct: stop, maxHoldDays: window.days, tradingStyle: window.style, commissionPct: commission, slippagePct: slippage, ambiguousBar, useCustomOverrides: customized })
      setResult(r); if (key === current.current) setBaseline(key); toast({ kind: 'success', title: 'Backtest complete', body: `${r.strategy.name} on ${r.stock.exchange}:${r.stock.symbol} · ${r.metrics.totalTrades} trade(s)${r.jobId ? ' · saved to your history' : ''}` }, true)
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Backtest failed.') } finally { setRunning(false) }
  }
  // The gold button in the top bar runs the test when this page is already open.
  const latest = useRef(run); latest.current = run
  useEffect(() => { const h = () => void latest.current(); window.addEventListener(RUN_BACKTEST, h); return () => window.removeEventListener(RUN_BACKTEST, h) }, [])
  // The form fills the first screen, so bring the progress, the result or the error into view.
  const behavior = reduceMotion ? 'auto' : 'smooth'
  useEffect(() => { if (running || error) output.current?.scrollIntoView({ behavior, block: 'start' }) }, [running, error, behavior])

  const runButton = (className?: string) => <button className={cn('btn-primary !px-6 !py-2.5', className)} onClick={run} disabled={running}>{running ? <Loader2 size={16} className="animate-spin" /> : <Play size={15} />}{reading ? 'Reading PDF' : running ? 'Running' : 'Run Backtest'}</button>
  return (
    <div className="space-y-6" ref={page}>
      <PageHeader eyebrow="Module 03 / Historical simulation" title="Backtesting" sub="Configure capital, position sizing, targets and stop-loss, then review how the strategy would have behaved." actions={<Badge className="num !text-[10px]">HISTORICAL SIMULATION · NOT LIVE TRADING</Badge>} />
      <Card glow className="z-10">
        <CardHeader eyebrow="Setup" title="Backtest configuration" right={runButton()} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Bay title="Instrument & strategy" icon={<Crosshair size={13} />} className="space-y-4">
            <StockPicker label="Stock" value={selected} onSelect={h => selectLive({ symbol: h.symbol, exchange: h.exchange, name: h.name })} />
            <Select label="Saved PDF or strategy" value={source} onChange={choose} options={source ? [
              ...savedPdfs.map(p => ({ value: `pdf:${p.id}`, label: p.title, group: 'Saved PDFs (Direct Backtest)' })),
              ...confirmed.map(s => ({ value: `strategy:${s.id}`, label: s.name, group: 'Confirmed Extracted Strategies' })),
            ] : [{ value: '', label: loading ? 'Loading…' : 'Nothing saved yet' }]} />
            {pdf?.strategies && pdf.strategies.length > 1 && <Select label={`Strategy in this PDF (${pdf.strategies.length} found)`} value={partOf(pdf)} onChange={index => { setPart({ pdf: pdf.id, index }); setPicked(null) }} options={pdf.strategies.map((s, value) => ({ value, label: s.testable ? s.name : `${s.name} (cannot be tested)` }))} />}
            {lost && <p role="alert" className="text-xs leading-relaxed text-warn">That saved PDF was not found. It may have been deleted, so another entry is selected.</p>}
            {pdfsError && <p role="alert" className="text-xs leading-relaxed text-warn">Your saved PDFs could not be loaded. {pdfsError}</p>}
            {pdf && reading && <p role="status" className="flex items-center gap-2 text-xs text-mute"><Loader2 size={13} className="shrink-0 animate-spin text-brand" />Reading the rules in this PDF. This happens once.</p>}
            {pdf && !pdf.strategies && !reading && <p className="text-xs leading-relaxed text-mute">{readError.pdf === pdf.id ? `This PDF could not be read yet. ${readError.text} Run Backtest tries again.` : 'This PDF is read before its first backtest.'} A target or stop-loss it states then replaces the value shown here, and the position size follows. Its holding period applies unless you pick a trading style.</p>}
            <div className="space-y-2 border-t border-hair pt-3 text-[11px] leading-relaxed text-mute">
              <p>Bars: <span className="num text-ink">1 day</span>. Signals use the close; orders fill at the next open.</p>
              {saved && <p>{states ? (unlocked ? 'The first backtest is done, so you can now change the values from the document and run again. The document itself is not changed.' : `Locked values come from this ${pdf ? 'PDF' : 'strategy'}. They unlock for tuning after its first backtest.`) : `This ${pdf ? 'PDF' : 'strategy'} does not define a target or stop-loss, so the defaults are shown.`}{saved.exitBasis === 'close' && <> It checks target and stop on the <b className="font-semibold text-ink">closing price</b>, so one candle can never hit both.</>}</p>}
            </div>
          </Bay>
          <Bay title="Risk & execution" icon={<SlidersHorizontal size={13} />} right={unlocked && states && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2" role="status">
              <Badge tone={customized ? 'warn' : 'brand'} className="num !text-[10px]">{customized ? 'CUSTOMIZED' : 'TUNING UNLOCKED'}</Badge>
              <button type="button" className="btn-ghost !px-2.5 !py-1 !text-xs" onClick={resetExits} disabled={!customized}><RotateCcw size={12} />Reset to PDF Defaults</button>
            </div>
          )} className="md:order-3 md:col-span-2 xl:order-none xl:col-span-1">
            <div className="grid grid-cols-2 content-start gap-x-3 gap-y-3.5">
              <NumberField label="Initial capital" value={capital} onChange={setCapital} suffix="₹" step={50000} min={10000} />
              <Select label="Risk per trade" value={riskPct} onChange={setRiskPct} options={RISK_LEVELS.map(value => ({ value: value as number, label: `${value}% of capital` }))} />
              <NumberField label="Target" locked={locked.target} value={target} onChange={setTarget} suffix="%" step={0.5} min={0.5} />
              <NumberField label="Stop-loss" locked={locked.stop} value={stop} onChange={setStop} suffix="%" step={0.5} min={0.5} />
              <div className="col-span-2"><PositionSize sizing={sizing} target={target} /></div>
              <div className="col-span-2"><RiskRewardBar stop={stop} target={target} /></div>
              <div className="col-span-2">
                <Select label="Trading style" value={hold.style} onChange={setStyle} options={TRADING_STYLES} />
                <p className="mt-1.5 text-[11px] leading-relaxed text-mute" aria-live="polite">Auto holding period: <span className="num text-ink">{hold.style === 'intraday' ? '1 trading day' : `${hold.days} trading days`}</span>{hold.fromDocument && ', from your document'}. {hold.style === 'intraday' && 'Approximated with daily candles: buys at the open and exits by the same day\'s close. '}
                  {hold.fromDocument && hold.days !== presetDays(hold.style) && <button type="button" className="font-semibold text-brand" onClick={() => setStyle(hold.style)}>Use {presetDays(hold.style)} days</button>}
                  {!hold.fromDocument && !!saved?.maxHoldingDays && hold.days !== saved.maxHoldingDays && <button type="button" className="font-semibold text-brand" onClick={() => setStyle(null)}>Use the document's {saved.maxHoldingDays} day{saved.maxHoldingDays === 1 ? '' : 's'}</button>}</p>
              </div>
              <Select className="col-span-2" label="If one candle hits both" locked={locked.conflict} value={ambiguousBar} onChange={v => setAmbiguousBar(v as "stop" | "target")} options={[{ value: "stop", label: "Stop first (conservative)" }, { value: "target", label: "Target first" }]} />
              <NumberField label="Commission / side" value={commission} onChange={setCommission} suffix="%" step={0.01} />
              <NumberField label="Slippage / side" value={slippage} onChange={setSlippage} suffix="%" step={0.01} />
            </div>
          </Bay>
          <Bay title="Historical window" icon={<CalendarRange size={13} />}><DateRangeSelector value={range} onChange={setRange} compact /></Bay>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hair pt-4">
          <PeriodChip range={range} />
          <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
            {problem && !loading && <p className="text-xs text-warn">{problem}</p>}
            {runButton('w-full sm:w-auto')}
          </div>
        </div>
      </Card>

      <div ref={output} className="scroll-mt-20 space-y-6">
      {error && !running && <div role="alert" className="rounded-md border border-down/30 bg-down/10 p-4 text-[13px] text-down">{error}{result && ' The result below is from your previous run.'}</div>}
      {running ? (<><div className="grid grid-cols-2 gap-4 md:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} rows={1} />)}</div><Card><ChartSkeleton h={300} /></Card></>) : !result ? (error ? null : <EmptyState icon={<Crosshair size={24} />} title="No backtest yet" body={loading ? "Loading your PDFs and strategies…" : source ? "Pick a stock and period, then run the backtest." : "Upload a PDF first (Upload Strategy), then come back."} />) : result.trades.length === 0 ? <div className="space-y-3"><EmptyState title="No trades were triggered" body="Nothing is estimated: with these rules and this period, no entry signal occurred. Try a longer period." />{result.usedRules.length > 0 && <div className="well flex flex-wrap items-center gap-1.5 p-3 text-xs text-mute"><span className="mr-1">Rules used:</span>{result.usedRules.map(r => <code key={r} className="rounded-sm border border-hair bg-elev/40 px-1.5 py-0.5 text-[11px] text-ink">{r}</code>)}</div>}{result.warnings.map(w => <div key={w} className="rounded-md border border-warn/25 bg-warn/[0.07] p-3 text-xs text-warn">{w}</div>)}</div> : (
        <Suspense fallback={<Card><ChartSkeleton h={300} /></Card>}><BacktestResults result={result} kept={kept} /></Suspense>
      )}
      </div>
    </div>
  )
}