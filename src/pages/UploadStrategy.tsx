import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Edit3, FileText, Loader2, Play, Plus, RefreshCw, ScanText, Trash2, UploadCloud, X } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api, ApiError, type ExtractedStrategy, type FileValidation, type SavedPdf, type ServerRule } from '../lib/api'
import { blankRule, compareMetrics, defaultPeriod, metricLabel, needsReview, opText, parameterMetrics, ruleAccent, ruleCondition, ruleFormula, ruleOption, ruleTitle, ruleTypeName, ruleValue, typeLabel } from '../lib/rules'
import { Badge, Card, CardHeader, EmptyState, Field, PageHeader, ProgressBar, Select } from '../components/ui/primitives'
import { Hero } from '../components/Hero'
import { ConfirmDialog, Modal } from '../components/ui/overlays'
import { cn } from '../lib/utils'

const DIRECT = ['Upload & Auto-save', 'Run Backtest']
const REVIEW = ['Upload PDF', 'Extract Rules', 'Review Rules', 'Confirm & Save']
const MAX_MB = 10
/** `stored`: the file is in Saved PDFs and can be backtested. Everything after it belongs to the optional rule review. */
type Phase = 'idle' | 'uploading' | 'rejected' | 'stored' | 'extracting' | 'review' | 'saved'
const sz = (b: number) => (b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB')
export const CATEGORIES = ['Hybrid', 'Momentum', 'Mean Reversion', 'Technical', 'Value', 'Growth', 'Quality']

function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <div className="surface mb-6 px-4 py-4 md:px-5">
    <p className="mb-3.5 flex items-baseline justify-between gap-3 md:hidden"><span className="text-[13px] font-semibold">{current >= steps.length ? 'All steps complete' : steps[current]}</span><span className="num text-[11px] text-mute">{Math.min(current + 1, steps.length)} / {steps.length}</span></p>
    <ol className={cn('grid', steps.length === 2 ? 'grid-cols-[1fr_28px] md:grid-cols-2' : 'grid-cols-[1fr_1fr_1fr_28px] md:grid-cols-4')} aria-label="Progress">
      {steps.map((s, i) => {
        const done = i < current, active = i === current
        return (
          <li key={s} aria-current={active ? 'step' : undefined} className="relative flex flex-col items-start gap-2.5 md:pr-4">
            {i < steps.length - 1 && <span aria-hidden className="absolute left-7 right-0 top-[13px] h-px bg-line"><span className={cn('block h-full bg-gradient-to-r from-brand to-brand/60 transition-[width] duration-500', done ? 'w-full' : 'w-0')} /></span>}
            {active && <span aria-hidden className="absolute -top-[17px] left-0 right-6 hidden h-px md:block bg-gradient-to-r from-brand via-brand/60 to-transparent shadow-[0_0_10px_0_rgb(var(--brand)/0.4)]" />}
            <span className={cn('num relative flex h-7 w-7 items-center justify-center rounded-md border text-xs font-medium transition-colors', done ? 'border-brand/50 bg-panel text-brand' : active ? 'border-transparent bg-gold text-onaccent' : 'border-line bg-panel text-mute')}>{done ? <Check size={14} /> : i + 1}</span>
            <div className="sr-only md:not-sr-only"><div className="eyebrow">{done ? 'Complete' : active ? 'In progress' : `Step ${i + 1}`}</div><div className={cn('mt-1.5 text-[13px] font-semibold leading-tight', active || done ? 'text-ink' : 'text-mute')}>{s}</div></div>
          </li>
        )
      })}
    </ol>
    </div>
  )
}

const strip = { cyan: 'bg-cyan', brand: 'bg-filter', down: 'bg-down', up: 'bg-up', warn: 'bg-warn' } as const
const ruleInk = { cyan: 'text-cyan', brand: 'text-filter', down: 'text-down', up: 'text-up', warn: 'text-warn' } as const
/** Memoised: pass stable callbacks, so editing one rule or typing a name leaves the other cards alone. */
export const RuleCard = memo(function RuleCard({ rule, onEdit, onDelete, onAck, index = 0, readOnly }: { rule: ServerRule; onEdit?: (i: number) => void; onDelete?: (i: number) => void; onAck?: (i: number, b: boolean) => void; index?: number; readOnly?: boolean }) {
  const needsAck = needsReview(rule), untestable = rule.metric === 'unsupported'
  const accent = ruleAccent(rule)
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ delay: Math.min(index, 8) * 0.04 }} className={cn('surface lift flex flex-col overflow-hidden py-4 pl-5 pr-4', needsAck && 'border-warn/40')}>
      <span aria-hidden className={cn('absolute inset-y-0 left-0 w-[3px]', strip[accent])} />
      <div className="flex items-center justify-between gap-3">
        <div className="eyebrow flex items-center gap-2"><span className="num">{String(index + 1).padStart(2, '0')}</span><span className={ruleInk[accent]}>{ruleTypeName(rule)}</span></div>
        <Badge tone={untestable && needsAck ? 'down' : needsAck ? 'warn' : 'neutral'} dot>{untestable ? (needsAck ? 'Unsupported' : 'Left out') : needsAck ? 'Needs review' : 'Valid'}</Badge>
      </div>
      <h4 className="mt-3 text-sm font-semibold">{ruleTitle(rule)}</h4>
      <code className="well mt-2.5 block break-words px-3 py-2.5 text-xs font-medium leading-relaxed text-ink">{ruleFormula(rule)}</code>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
        <div><dt className="text-[11px] text-mute">Condition</dt><dd className="mt-0.5 font-medium">{ruleCondition(rule)}</dd></div>
        <div><dt className="text-[11px] text-mute">Required value</dt><dd className="num mt-0.5 font-medium">{ruleValue(rule)}</dd></div>
      </dl>
      <p className="mt-3 border-t border-hair pt-3 text-xs leading-relaxed text-mute">“{rule.original_text}”</p>
      <div className="mt-2 flex flex-wrap justify-between gap-2 text-[11px] text-mute"><span>Extraction confidence <span className="num text-ink">{Math.round(rule.confidence * 100)}%</span></span>{rule.source_page ? <span className="num">p. {rule.source_page}</span> : null}</div>
      {(rule.ambiguous || untestable) && (
        <div className="mt-3 rounded-md border border-warn/25 bg-warn/[0.07] p-2.5 text-xs leading-relaxed text-warn">
          <div className="flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{rule.ambiguity_note || 'This rule is ambiguous.'}</div>
          {!readOnly && <label className="mt-2 tap flex cursor-pointer items-center gap-2 font-semibold text-ink"><input type="checkbox" checked={!!rule.user_acknowledged} onChange={e => onAck?.(index, e.target.checked)} />{untestable ? 'Keep this rule, but leave it out of backtests' : 'I reviewed this rule and it is correct'}</label>}
        </div>
      )}
      {!readOnly && (
        <div className="mt-auto flex gap-2 pt-3">
          <button className="btn-ghost !px-3 !py-1.5 !text-xs" onClick={() => onEdit?.(index)}><Edit3 size={13} />Edit</button>
          <button className="btn-ghost !px-3 !py-1.5 !text-xs hover:!border-down/50 hover:!text-down" onClick={() => onDelete?.(index)}><Trash2 size={13} />Delete</button>
        </div>
      )}
    </motion.div>
  )
})

const METRIC_OPTS = Object.keys(metricLabel).map(k => ({ value: k, label: metricLabel[k] }))
const withOption = (r: ServerRule, key: string, value: string | null): ServerRule => {
  const rest = (r.value_unit ?? '').split(';').filter(p => p.includes('=') && !p.startsWith(`${key}=`))
  return { ...r, value_unit: [...rest, ...(value ? [`${key}=${value}`] : [])].join(';') || null }
}
const toNum = (s: string) => (s === '' ? null : Number(s))
export function RuleEditor({ rule, onClose, onSave }: { rule: ServerRule | null; onClose: () => void; onSave: (r: ServerRule) => void }) {
  const [r, setR] = useState<ServerRule | null>(rule)
  const [seen, setSeen] = useState(rule)
  if (rule !== seen) { setSeen(rule); setR(rule) }
  const isParam = !!r && parameterMetrics.includes(r.metric)
  const changeMetric = (metric: string) => r && setR({
    ...r, metric, period: defaultPeriod[metric] ?? null, value_unit: null,
    ...(parameterMetrics.includes(metric) ? { compare_metric: null, compare_period: null, value: metric === 'conflict_resolution' ? 0 : r.value, rule_type: metric === 'target_pct' ? 'target' as const : metric === 'stop_loss_pct' ? 'stop_loss' as const : 'exit' as const }
      : ['target', 'stop_loss'].includes(r.rule_type) ? { rule_type: 'exit' as const } : {}),
  })
  const complete = !!r && (r.value !== null || !!r.compare_metric) && (!(r.metric in defaultPeriod) || !!r.period) && (!r.compare_metric || !(r.compare_metric in defaultPeriod) || !!r.compare_period)
  const crosses = r && ruleOption(r, 'cross')
  return (
    <Modal open={!!rule && !!r} onClose={onClose} title="Edit rule"
      footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!complete} onClick={() => r && onSave({ ...r, ambiguous: r.metric === 'unsupported', ambiguity_note: null, confidence: 1, user_acknowledged: r.metric !== 'unsupported' })}>Save rule</button></>}>
      {r && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Metric" value={r.metric} onChange={changeMetric} options={METRIC_OPTS} />
            {!isParam && <Select label="Type" value={r.rule_type} onChange={v => setR({ ...r, rule_type: v as ServerRule['rule_type'] })} options={['entry', 'filter', 'exit'].map(value => ({ value, label: typeLabel[value] }))} />}
            {r.metric === 'conflict_resolution' && <Select label="Which exit counts" value={String(r.value ?? 0)} onChange={v => setR({ ...r, value: Number(v) })} options={[{ value: '0', label: 'Stop-loss first' }, { value: '1', label: 'Target first' }]} />}
            {isParam && r.metric !== 'conflict_resolution' && <Field label={r.metric === 'max_holding_days' ? 'Trading days' : 'Percent from entry'}><input type="number" step="any" min={0} className="input num" value={r.value ?? ''} onChange={e => setR({ ...r, value: toNum(e.target.value) })} /></Field>}
          </div>
          {['target_pct', 'stop_loss_pct'].includes(r.metric) && <Select label="Checked against" value={ruleOption(r, 'basis') ?? 'intraday'} onChange={v => setR(withOption(r, 'basis', v === 'close' ? 'close' : null))} options={[{ value: 'intraday', label: "The day's high and low" }, { value: 'close', label: 'The closing price only' }]} />}
          {!isParam && (<>
            <div className="grid gap-3 sm:grid-cols-2">
              {r.metric in defaultPeriod && <Field label="Period (days)"><input type="number" min={1} className="input num" value={r.period ?? ''} onChange={e => setR({ ...r, period: toNum(e.target.value) })} /></Field>}
              <Select label="Condition" value={crosses ? `x${r.operator[0]}` : r.operator} onChange={v => setR({ ...withOption(r, 'cross', v[0] === 'x' ? '1' : null), operator: v.replace('x', '') as ServerRule['operator'] })}
                options={[...Object.entries(opText).map(([value, label]) => ({ value, label: `${label} (${value})` })), { value: 'x>', label: 'Crosses above' }, { value: 'x<', label: 'Crosses below' }]} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Compare with" value={r.compare_metric ?? ''} onChange={v => setR({ ...(v ? r : withOption(r, 'ago', null)), compare_metric: v || null, compare_period: defaultPeriod[v] ?? null, value: v ? null : r.value })} options={[{ value: '', label: 'A number' }, ...compareMetrics.map(value => ({ value, label: metricLabel[value] }))]} />
              <Field label={r.compare_metric ? 'Multiplied by (optional)' : 'Required value'}><input type="number" step="any" className="input num" value={r.value ?? ''} placeholder={r.compare_metric ? '1' : ''} onChange={e => setR({ ...r, value: toNum(e.target.value) })} /></Field>
              {r.compare_metric && r.compare_metric in defaultPeriod && <Field label="Comparison period (days)"><input type="number" min={1} className="input num" value={r.compare_period ?? ''} onChange={e => setR({ ...r, compare_period: toNum(e.target.value) })} /></Field>}
              {/bb_|keltner_/.test(`${r.metric} ${r.compare_metric}`) && <Field label={`${r.metric} ${r.compare_metric}`.includes('bb_') ? 'Band width (std. deviations)' : 'Band width (ATR multiple)'}><input type="number" step="0.1" min={0.1} className="input num" value={ruleOption(r, 'stddev') ?? '2'} onChange={e => setR(withOption(r, 'stddev', e.target.value))} /></Field>}
              <Field label="Read this many sessions earlier"><input type="number" min={0} max={250} step={1} className="input num" value={ruleOption(r, 'lag') ?? ''} placeholder="0" onChange={e => setR(withOption(r, 'lag', Number(e.target.value) > 0 ? e.target.value : null))} /></Field>
              {r.compare_metric && <Field label="Compare with its value sessions earlier"><input type="number" min={0} max={250} step={1} className="input num" value={ruleOption(r, 'ago') ?? ''} placeholder="0" onChange={e => setR(withOption(r, 'ago', Number(e.target.value) > 0 ? e.target.value : null))} /></Field>}
              {r.rule_type === 'exit' && <Select label="Sell at" value={ruleOption(r, 'fill') ?? 'next'} onChange={v => setR(withOption(r, 'fill', v === 'close' ? 'close' : null))} options={[{ value: 'next', label: 'Next session open' }, { value: 'close', label: 'Same day close' }]} />}
            </div>
          </>)}
          <div className="well p-3 text-xs leading-relaxed"><div className="eyebrow mb-2">Original text / read only</div><p>“{r.original_text}”</p></div>
        </div>
      )}
    </Modal>
  )
}

export default function UploadStrategy() {
  const { toast, refreshLive, setLiveStrategyId, putPdf } = useApp()
  const nav = useNavigate(), { state } = useLocation()
  const [phase, setPhase] = useState<Phase>('idle')
  const [file, setFile] = useState<{ name: string; size: number } | null>(null)
  const [pdf, setPdf] = useState<SavedPdf | null>(null)
  const [fileErr, setFileErr] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const [name, setName] = useState(''); const [desc, setDesc] = useState(''); const [cat, setCat] = useState('Hybrid')
  const [sid, setSid] = useState<string | null>(null)
  const [rules, setRules] = useState<ServerRule[]>([])
  const [found, setFound] = useState<(ExtractedStrategy & { confirmed?: boolean })[]>([])
  const [info, setInfo] = useState<{ model: string; warnings: string[] } | null>(null)
  const [validation, setValidation] = useState<FileValidation | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<number | null>(null); const [adding, setAdding] = useState<ServerRule | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const pick = async (f?: File) => {
    if (!f) return
    setError(null)
    if (!/\.(pdf|docx|txt)$/i.test(f.name)) { setFileErr('Only PDF, DOCX and TXT files are accepted.'); return }
    if (f.size > MAX_MB * 1048576) { setFileErr(`File exceeds the ${MAX_MB} MB limit.`); return }
    if (f.size === 0) { setFileErr('File is empty.'); return }
    setFileErr(null); setFile(f); setValidation(null); setPhase('uploading')
    const sent = { title: name.trim(), description: desc, category: cat }
    try {
      const { validation: checked, ...saved } = await api.uploadPdf(f, sent)
      setValidation(checked); setPdf(saved); putPdf(saved); setPhase('stored')
      setName(n => n.trim() || saved.title)
      toast({ kind: 'success', title: 'PDF saved', body: `${saved.title} is in Saved PDFs and ready to backtest.` }, true)
    } catch (e) {
      setValidation((e instanceof ApiError && (e.details as { validation?: FileValidation } | undefined)?.validation) || null)
      fail(e); setPhase('rejected')
    }
  }
  const reset = () => { setPdf(null); setValidation(null); setName(''); setDesc(''); setFile(null); setPhase('idle'); setRules([]); setFound([]); setSid(null); setInfo(null); setError(null); setFileErr(null); if (inputRef.current) inputRef.current.value = '' }
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Something went wrong.')

  // Name, category and description are saved with the PDF as they are edited, also when they were typed during the upload.
  useEffect(() => {
    if (phase !== 'stored' || !pdf) return
    const now = { title: name.trim() || pdf.title, description: desc.trim(), category: cat }
    if (now.title === pdf.title && now.description === pdf.description && now.category === pdf.category) return
    const t = setTimeout(() => { api.patchPdf(pdf.id, now).then(p => { setPdf(p); putPdf(p) }).catch(fail) }, 600)
    return () => clearTimeout(t)
  }, [phase, pdf, name, desc, cat, putPdf])
  useEffect(() => { if (phase === 'stored') card.current?.scrollIntoView({ block: 'nearest' }) }, [phase])

  /** The optional review: reads the rules into editable cards and saves them to My Strategies. */
  const extract = async (from: SavedPdf) => {
    setError(null); setPhase('extracting')
    try {
      let id = sid
      if (!id) { id = (await api.strategyFromPdf(from.id)).strategy.id; setSid(id) }
      const r = await api.extract(id)
      const several = r.strategies && r.strategies.length > 1 ? r.strategies : []
      setFound(several); if (several.length) { setSid(several[0].id); setName(several[0].name) }
      setRules(r.rules); setInfo({ model: r.model, warnings: r.warnings }); setPhase('review'); refreshLive()
      toast({ kind: 'success', title: several.length ? `${several.length} strategies found` : `${r.rules.length} rule(s) extracted`, body: several.length ? 'Each is saved separately. Confirm them all at once, or one by one.' : 'Review them carefully before confirming.' }, true)
    } catch (e) { fail(e); setPhase('stored'); refreshLive() }
  }
  // "Extract Rules" on a saved PDF opens this page with that PDF. The state is cleared, so reloading the page does not extract again.
  const started = useRef<SavedPdf | null>(null)
  useEffect(() => {
    const from = (state as { extract?: SavedPdf } | null)?.extract
    if (!from || started.current === from) return
    started.current = from
    nav('/upload', { replace: true, state: null })
    setPdf(from); setFile({ name: from.filename, size: from.pdf_size_bytes ?? 0 }); setName(from.title); setDesc(from.description); setCat(from.category)
    void extract(from)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])
  /** Keeps the edits of the strategy on screen and shows another one from the same document. */
  const open = (next: ExtractedStrategy & { confirmed?: boolean }) => {
    if (next.id === sid) return
    setFound(x => x.map(s => (s.id === sid ? { ...s, name, rules } : s)))
    setSid(next.id); setName(next.name); setRules(next.rules); setError(null); setEditing(null); setAdding(null); setDeleting(null)
    setPhase(next.confirmed ? 'saved' : 'review')
  }
  const nextOpen = found.find(s => s.id !== sid && !s.confirmed)
  const save = async (confirm: boolean) => {
    if (!sid) return
    setSaving(true); setError(null)
    try {
      await api.patchStrategy(sid, { name: name.trim() || undefined, description: desc, category: cat })
      const r = await api.saveRules(sid, rules, confirm); setRules(r.rules)
      setFound(x => x.map(s => (s.id === sid ? { ...s, name, rules: r.rules, confirmed: confirm } : s)))
      await refreshLive()
      if (confirm) { setPhase('saved'); setLiveStrategyId(sid); toast({ kind: 'success', title: 'Strategy confirmed', body: `${name.trim()} is now in My Strategies and ready to backtest.` }, true) } else toast({ kind: 'success', title: 'Draft saved' })
    } catch (e) { fail(e) } finally { setSaving(false) }
  }
  /** Every strategy of this document that is not confirmed yet, with the edits on screen. */
  const remaining = found.filter(s => !s.confirmed).map(s => (s.id === sid ? { ...s, name: name.trim() || s.name, rules } : s))
  const flagged = remaining.flatMap(s => s.rules.filter(needsReview).map(rule => ({ strategy: s, rule })))
  const confirmAll = async () => {
    setChecking(false); setSaving(true); setError(null)
    try {
      // Rules that needed a decision were listed in the dialog, and pressing its button accepted them.
      const r = await api.confirmBatch(remaining.map(s => ({ id: s.id, name: s.name, description: desc, category: cat, rules: s.rules.map(x => (needsReview(x) ? { ...x, user_acknowledged: true } : x)) })))
      const saved = new Map(r.confirmed.map(s => [s.id, s]))
      const after = found.map(s => { const c = saved.get(s.id); return c ? { ...s, name: c.name, rules: c.rules, confirmed: true } : s.id === sid ? { ...s, name, rules } : s })
      await refreshLive()
      setFound(after)
      const next = after.find(s => s.id === r.failed[0]?.id) ?? after.find(s => s.id === sid) ?? after[0]
      setSid(next.id); setName(next.name); setRules(next.rules); setPhase(next.confirmed ? 'saved' : 'review')
      if (r.confirmed[0]) setLiveStrategyId((saved.get(sid ?? '') ?? r.confirmed[0]).id)
      if (r.failed.length) setError(`${r.confirmed.length} of ${remaining.length} confirmed. Still open: ${r.failed.map(f => `${f.name ?? 'Strategy'} (${f.error})`).join(' ')}`)
      else toast({ kind: 'success', title: `${r.confirmed.length} strategies confirmed`, body: 'They are all in My Strategies and ready to backtest.' }, true)
    } catch (e) { fail(e) } finally { setSaving(false) }
  }
  const askAll = () => (flagged.length ? setChecking(true) : confirmAll())
  const ack = useCallback((i: number, b: boolean) => setRules(x => x.map((r, k) => (k === i ? { ...r, user_acknowledged: b } : r))), [])
  const reviewing = phase === 'extracting' || phase === 'review' || phase === 'saved'
  const unreviewed = rules.filter(needsReview).length

  const confirmAllButton = <button className="btn-primary w-full sm:w-auto" disabled={saving} onClick={askAll}>{saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}Confirm & Save All ({remaining.length} Strategies)</button>
  const pending = { status: 'pending' as const }
  const checks: { label: string; value: string; status: 'pass' | 'warn' | 'fail' | 'pending' }[] = !file ? [] : [
    ...(validation?.checks ?? ['File format', 'File size', 'Page count', 'Selectable text', 'Status'].map(label => ({ label, value: phase === 'uploading' ? 'Checking…' : 'Not checked', ...pending }))),
    { label: 'Rule extraction', value: phase === 'extracting' ? 'Running…' : info ? `Complete (${info.model})` : 'Optional', status: info ? 'pass' : 'pending' },
  ]

  return (
    <div>
      {phase === 'idle' && <Hero />}
      <PageHeader as={phase === 'idle' ? 'h2' : 'h1'} eyebrow="Module 01 / Strategy intake" title="Upload Strategy" sub="Upload a PDF of your rules. It is saved at once and can be backtested straight away. Reviewing the rules first is optional." />
      {reviewing ? <Stepper steps={REVIEW} current={phase === 'extracting' ? 1 : phase === 'review' ? 2 : REVIEW.length} /> : <Stepper steps={DIRECT} current={phase === 'stored' ? 1 : 0} />}
      {error && <div role="alert" className="mb-4 flex items-start gap-2 rounded-md border border-down/30 bg-down/10 p-3.5 text-[13px] text-down"><AlertTriangle size={16} className="mt-0.5 shrink-0" /><div className="flex-1">{error}</div><button onClick={() => setError(null)} aria-label="Dismiss"><X size={14} /></button></div>}

      {phase === 'stored' && pdf && (
        <div ref={card} className="mb-6 flex scroll-mt-24 flex-col gap-4 rounded-lg border border-brand/30 bg-brand/[0.07] p-5 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-brand" />
            <div className="min-w-0" role="status"><h3 className="truncate text-[15px] font-semibold" title={pdf.title}>{pdf.title}</h3><p className="mt-1 text-[13px] leading-relaxed text-mute">Saved to <Link to="/strategies?tab=pdfs" className="text-brand underline underline-offset-2">Saved PDFs</Link>. You can test it now, without reviewing any rules.</p></div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Link to={`/backtest?pdfId=${pdf.id}`} className="btn-primary !px-5 !py-2.5"><Play size={15} />Run Backtest Now</Link>
            <button className="btn-ghost !py-2.5" onClick={() => void extract(pdf)}><ScanText size={15} />Extract & Edit Rules (Optional)</button>
          </div>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          <Card>
            <CardHeader eyebrow="Source" title="Strategy document" sub={`PDF, DOCX or TXT · max ${MAX_MB} MB · must contain selectable text`} />
            <AnimatePresence mode="wait">
              {!file ? (
                <motion.div key="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <div onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]) }}
                    onClick={() => inputRef.current?.click()} role="button" tabIndex={0} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
                    data-drag={drag} className="dropzone px-4 py-9 sm:px-6">
                    <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-lg border border-brand/25 bg-brand/[0.07] text-brand"><UploadCloud size={22} /></div>
                    <p className="text-sm font-semibold">{drag ? 'Release to add this file' : 'Drop your strategy PDF here'}</p>
                    <p className="mt-1.5 text-xs text-mute">or browse for a file on this device</p>
                    <button className="btn-primary mt-5" onClick={e => { e.stopPropagation(); inputRef.current?.click() }}><FileText size={15} />Choose PDF</button>
                  </div>
                  <input ref={inputRef} type="file" accept=".pdf,.docx,.txt" hidden onChange={e => pick(e.target.files?.[0])} />
                  {fileErr && <div role="alert" className="mt-3 flex items-center gap-2 rounded-md border border-down/30 bg-down/10 p-3 text-sm text-down"><AlertTriangle size={15} />{fileErr}</div>}
                </motion.div>
              ) : (
                <motion.div key="file" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                  <div className="well flex items-center gap-3.5 p-3.5">
                    <div className="flex h-11 w-9 shrink-0 items-center justify-center rounded border border-brand/25 bg-brand/[0.07] text-brand"><FileText size={18} /></div>
                    <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-semibold" title={file.name}>{file.name}</div><div className="num mt-1 text-[11px] text-mute">{[file.name.split('.').pop()?.toUpperCase(), sz(file.size), validation?.pageCount ? `${validation.pageCount} page${validation.pageCount === 1 ? '' : 's'}` : null].filter(Boolean).join(' / ')}</div></div>
                    {phase === 'uploading' || phase === 'extracting' ? <Loader2 size={18} className="animate-spin text-brand" /> : phase === 'rejected' ? <AlertTriangle size={18} className="shrink-0 text-down" /> : <CheckCircle2 size={18} className="shrink-0 text-brand" />}
                  </div>
                  {(phase === 'uploading' || phase === 'extracting') && <div className="mt-3"><div className="mb-2 text-xs text-mute">{phase === 'uploading' ? 'Checking and saving the file…' : 'Extracting rules with AI (usually a few seconds)…'}</div><ProgressBar value={phase === 'uploading' ? 35 : 80} /></div>}
                  {(phase === 'rejected' || phase === 'stored' || phase === 'review' || phase === 'saved') && (
                    <div className="mt-3 flex gap-2">
                      <button className="btn-ghost flex-1 !text-xs" onClick={() => { reset(); setTimeout(() => inputRef.current?.click(), 0) }}><RefreshCw size={13} />Replace</button>
                      <button className="btn-ghost flex-1 !text-xs hover:!text-down" onClick={() => { reset(); toast({ kind: 'info', title: 'Selection cleared', body: pdf ? 'The PDF stays in Saved PDFs.' : undefined }) }}><X size={13} />Remove</button>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </Card>

          <Card>
            <CardHeader eyebrow="Metadata" title="Name & category" />
            <div className="space-y-4">
              <Field label="Strategy name"><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Quality Value Screen" disabled={phase === 'saved'} maxLength={160} /></Field>
              <Select label="Category" value={cat} onChange={setCat} options={CATEGORIES} />
              <Field label="Description"><textarea className="input min-h-[70px] resize-y" value={desc} onChange={e => setDesc(e.target.value)} placeholder="What is this strategy trying to capture?" disabled={phase === 'saved'} maxLength={2000} /></Field>
              {!reviewing && <p className="text-[11px] leading-relaxed text-mute">Optional. Without a name, the file name is used. Changes after the upload are saved automatically.</p>}
            </div>
          </Card>

          <Card>
            <CardHeader eyebrow="Pre-flight" title="PDF validation" right={checks.length > 0 && <span className="num text-[11px] text-mute">{checks.filter(c => c.status === 'pass').length}/{checks.length} passed</span>} />
            {checks.length === 0 ? <p className="well px-4 py-6 text-center text-xs text-mute">Select a PDF to see validation checks.</p> : (
              <ul className="divide-y divide-hair">{checks.map(c => (
                <li key={c.label} className="flex items-center justify-between gap-3 py-2.5 text-[13px]"><span className="flex shrink-0 items-center gap-2.5">{c.status === 'pass' ? <CheckCircle2 size={15} className="text-up" /> : c.status === 'pending' ? (c.value.endsWith('…') ? <Loader2 size={15} className="animate-spin text-brand" /> : <span className="h-3.5 w-3.5 rounded-sm border border-line" />) : <AlertTriangle size={15} className={c.status === 'fail' ? 'text-down' : 'text-warn'} />}{c.label}</span><span className="flex min-w-0 items-center gap-2.5"><span className="num min-w-0 break-words text-right text-[11px] text-mute">{c.value}</span>{c.status !== 'pending' && <span className={cn('num w-9 shrink-0 rounded-sm border py-px text-center text-[9px] font-medium', c.status === 'pass' ? 'border-up/25 text-up' : c.status === 'warn' ? 'border-warn/30 text-warn' : 'border-down/30 text-down')}>{c.status.toUpperCase()}</span>}</span></li>
              ))}{validation?.warnings.map(w => <li key={w} className="py-2.5 text-xs leading-relaxed text-warn">{w}</li>)}</ul>
            )}
          </Card>
        </div>

        <div className="min-w-0 xl:col-span-3">
          <Card className="min-h-[420px]">
            <CardHeader eyebrow="Rule book" title={reviewing ? 'Extracted rules' : 'Rule review (optional)'} sub={rules.length ? `${rules.length} rules · edit, delete or acknowledge before confirming` : 'Only needed if you want to inspect or edit the rules'}
              right={phase === 'review' && <button className="btn-ghost !text-xs" onClick={() => setAdding(blankRule())}><Plus size={14} />Add rule</button>} />
            {phase === 'extracting' && <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map(i => <div key={i} className="surface space-y-2 p-4"><div className="skeleton h-4 w-1/3" /><div className="skeleton h-5 w-2/3" /><div className="skeleton h-12" /></div>)}</div>}
            {!reviewing && <EmptyState icon={<ScanText size={26} />} title="No review needed" body="A saved PDF can be backtested as it is. To check how its rules are read, or to change them, choose Extract & Edit Rules after the upload." />}
            {(phase === 'review' || phase === 'saved') && (<>
              {found.length > 1 && (
                <div className="mb-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-mute">This document holds <span className="num text-ink">{found.length}</span> strategies. <span className="num text-ink">{found.length - remaining.length}</span> confirmed.</p>
                    {remaining.length > 1 && confirmAllButton}
                  </div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Strategies in this document">{found.map(s => (
                    <button key={s.id} disabled={saving} aria-pressed={s.id === sid} onClick={() => open(s)} className={cn('flex items-center gap-1.5 rounded-md border px-3 py-2 text-left text-xs font-medium transition', s.id === sid ? 'border-brand/50 bg-brand/10 text-ink' : 'border-hair bg-well text-mute hover:border-brand/30 hover:text-ink')}>{s.confirmed && <Check size={13} className="text-brand" />}{s.id === sid ? name : s.name}</button>
                  ))}</div>
                </div>
              )}
              {info?.warnings.map(w => <div key={w} className="mb-3 rounded-md border border-warn/25 bg-warn/[0.07] p-3 text-xs leading-relaxed text-warn">{w}</div>)}
              <div key={sid} className="grid gap-3 sm:grid-cols-2">
                <AnimatePresence>{rules.map((r, i) => <RuleCard key={r.id ?? `n${i}-${r.original_text.slice(0, 12)}`} rule={r} index={i} readOnly={phase === 'saved'} onEdit={setEditing} onDelete={setDeleting} onAck={ack} />)}</AnimatePresence>
                {rules.length === 0 && <div className="sm:col-span-2"><EmptyState title="No rules found" body="The AI found no trading rules in this PDF. Add rules manually or upload a different document." /></div>}
              </div>
              {phase === 'review' && (
                <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-hair pt-4">
                  {unreviewed > 0 && <span className="mr-auto w-full text-xs text-warn sm:w-auto">{unreviewed} rule(s) still need your review</span>}
                  <button className="btn-ghost flex-1 sm:flex-none" disabled={saving} onClick={() => save(false)}>Save draft</button>
                  <button className={cn(remaining.length > 1 ? 'btn-ghost' : 'btn-primary', 'flex-1 sm:flex-none')} disabled={saving || rules.length === 0 || unreviewed > 0} onClick={() => save(true)}>{found.length > 1 ? 'Confirm this strategy' : <>{saving ? <Loader2 size={15} className="animate-spin" /> : null}Confirm rules<ArrowRight size={15} /></>}</button>
                  {remaining.length > 1 && confirmAllButton}
                </div>
              )}
              {phase === 'saved' && (
                <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-brand/30 bg-brand/[0.07] p-4"><CheckCircle2 size={20} className="text-brand" /><div className="min-w-[200px] flex-1 text-[13px]">{found.length > 1 && !remaining.length ? <><b>All {found.length} strategies confirmed and saved.</b> They are ready for backtesting.</> : <><b>Rules confirmed and saved.</b> This strategy is ready for backtesting.</>}</div><Link to="/backtest" className="btn-primary">Backtest it<ArrowRight size={15} /></Link>{nextOpen ? <button className="btn-ghost" disabled={saving} onClick={() => open(nextOpen)}>Review next strategy</button> : <button className="btn-ghost" onClick={reset}>Upload another</button>}</div>
              )}
            </>)}
          </Card>
        </div>
      </div>

      <RuleEditor rule={editing !== null ? rules[editing] : adding} onClose={() => { setEditing(null); setAdding(null) }} onSave={r => { if (editing !== null) setRules(x => x.map((y, k) => (k === editing ? r : y))); else setRules(x => [...x, r]); setEditing(null); setAdding(null) }} />
      <Modal open={checking} onClose={() => setChecking(false)} width="max-w-2xl" title={`Check ${flagged.length} rule${flagged.length === 1 ? '' : 's'} before confirming`}
        footer={<><button className="btn-ghost" onClick={() => setChecking(false)}>Go back and edit</button><button className="btn-primary" onClick={confirmAll}><Check size={15} />Accept and confirm all {remaining.length}</button></>}>
        <p className="mb-4 text-[13px] leading-relaxed text-mute">Every other rule was read without doubts. Rules the app cannot test stay with their strategy but are left out of backtests, so its results will not follow the document exactly.</p>
        <ul className="space-y-3">{flagged.map(({ strategy, rule }, i) => (
          <li key={i} className="well p-3.5 text-xs leading-relaxed">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="text-[13px] font-semibold">{strategy.name}</span><Badge tone="warn">{rule.metric === 'unsupported' ? 'Will be left out' : 'Will be used as read'}</Badge></div>
            <p>“{rule.original_text}”</p>
            {rule.metric !== 'unsupported' && <code className="mt-2 block text-ink">{ruleFormula(rule)}</code>}
            {rule.ambiguity_note && <p className="mt-2 text-mute">{rule.ambiguity_note}</p>}
          </li>
        ))}</ul>
      </Modal>
      <ConfirmDialog open={deleting !== null} onClose={() => setDeleting(null)} danger title="Delete this rule?" body={deleting !== null ? `“${ruleTitle(rules[deleting] ?? { metric: '', period: null, value_unit: null })}” will be removed from this strategy.` : ''} confirmLabel="Delete rule" onConfirm={() => setRules(x => x.filter((_, k) => k !== deleting))} />
    </div>
  )
}
