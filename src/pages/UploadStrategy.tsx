import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Edit3, FileText, Loader2, Plus, RefreshCw, ScanText, Trash2, UploadCloud, X } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api, ApiError, type ExtractedStrategy, type FileValidation, type ServerRule } from '../lib/api'
import { blankRule, compareMetrics, defaultPeriod, metricLabel, opText, parameterMetrics, ruleCondition, ruleOption, ruleTitle, ruleValue, typeLabel } from '../lib/rules'
import { Badge, Card, CardHeader, EmptyState, Field, PageHeader, ProgressBar, Select } from '../components/ui/primitives'
import { ConfirmDialog, Modal } from '../components/ui/overlays'
import { cn } from '../lib/utils'

const steps = ['Upload PDF', 'Extract Rules', 'Review Rules', 'Confirm & Save']
const MAX_MB = 10
type Phase = 'idle' | 'ready' | 'uploading' | 'extracting' | 'review' | 'saved'
const sz = (b: number) => (b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB')
export const CATEGORIES = ['Hybrid', 'Momentum', 'Mean Reversion', 'Technical', 'Value', 'Growth', 'Quality']

function Stepper({ current }: { current: number }) {
  return (
    <ol className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
      {steps.map((s, i) => {
        const done = i < current, active = i === current
        return (
          <li key={s} className={cn('flex items-center gap-3 rounded-xl border p-3.5 transition', active ? 'border-brand/60 bg-brand/10' : done ? 'border-line bg-card' : 'border-line bg-card/40')}>
            <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold', done ? 'bg-up/15 text-up' : active ? 'bg-accent text-white' : 'bg-elev text-mute')}>{done ? <Check size={15} /> : i + 1}</span>
            <div><div className="text-[10px] font-semibold uppercase tracking-wider text-mute">Step {i + 1}</div><div className="text-sm font-semibold">{s}</div></div>
          </li>
        )
      })}
    </ol>
  )
}

export function RuleCard({ rule, onEdit, onDelete, onAck, index = 0, readOnly }: { rule: ServerRule; onEdit?: () => void; onDelete?: () => void; onAck?: (b: boolean) => void; index?: number; readOnly?: boolean }) {
  const needsAck = rule.ambiguous && !rule.user_acknowledged
  return (
    <motion.div layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ delay: Math.min(index, 8) * 0.05 }} className={cn('surface p-4', needsAck && 'border-warn/50')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-mute">Rule {index + 1}<Badge tone={rule.rule_type === 'entry' ? 'up' : rule.rule_type === 'stop_loss' ? 'down' : rule.rule_type === 'target' ? 'cyan' : 'brand'}>{typeLabel[rule.rule_type]}</Badge></div>
          <h4 className="mt-1.5 text-[15px] font-semibold">{ruleTitle(rule)}</h4>
        </div>
        <Badge tone={rule.metric === 'unsupported' ? 'down' : needsAck ? 'warn' : 'up'} dot>{rule.metric === 'unsupported' ? 'Unsupported' : needsAck ? 'Needs review' : 'Valid'}</Badge>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-elev/50 p-3">
        <div><div className="text-[11px] text-mute">Condition</div><div className="text-sm font-semibold">{ruleCondition(rule)}</div></div>
        <div><div className="text-[11px] text-mute">Required value</div><div className="num text-sm font-semibold">{ruleValue(rule)}</div></div>
      </div>
      <p className="mt-3 border-l-2 border-brand/40 pl-3 text-xs italic text-mute">“{rule.original_text}” <span className="not-italic">{rule.source_page ? `— p.${rule.source_page}` : ''}</span></p>
      <div className="mt-2 text-[11px] text-mute">Extraction confidence <b className="num text-ink">{Math.round(rule.confidence * 100)}%</b></div>
      {rule.ambiguous && (
        <div className="mt-2 rounded-lg border border-warn/30 bg-warn/10 p-2.5 text-xs text-warn">
          <div className="flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{rule.ambiguity_note || 'This rule is ambiguous.'}</div>
          {!readOnly && rule.metric !== 'unsupported' && <label className="mt-2 flex cursor-pointer items-center gap-2 font-semibold text-ink"><input type="checkbox" checked={!!rule.user_acknowledged} onChange={e => onAck?.(e.target.checked)} />I reviewed this rule and it is correct</label>}
        </div>
      )}
      {!readOnly && (
        <div className="mt-3 flex gap-2">
          <button className="btn-ghost !px-3 !py-1.5 !text-xs" onClick={onEdit}><Edit3 size={13} />Edit</button>
          <button className="btn-ghost !px-3 !py-1.5 !text-xs hover:!border-down/50 hover:!text-down" onClick={onDelete}><Trash2 size={13} />Delete</button>
        </div>
      )}
    </motion.div>
  )
}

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
      footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!complete} onClick={() => r && onSave({ ...r, ambiguous: r.metric === 'unsupported', ambiguity_note: null, confidence: 1, user_acknowledged: true })}>Save rule</button></>}>
      {r && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Select label="Metric" value={r.metric} onChange={changeMetric} options={METRIC_OPTS} />
            {!isParam && <Select label="Type" value={r.rule_type} onChange={v => setR({ ...r, rule_type: v as ServerRule['rule_type'] })} options={['entry', 'filter', 'exit'].map(value => ({ value, label: typeLabel[value] }))} />}
            {r.metric === 'conflict_resolution' && <Select label="Which exit counts" value={String(r.value ?? 0)} onChange={v => setR({ ...r, value: Number(v) })} options={[{ value: '0', label: 'Stop-loss first' }, { value: '1', label: 'Target first' }]} />}
            {isParam && r.metric !== 'conflict_resolution' && <Field label={r.metric === 'max_holding_days' ? 'Trading days' : 'Percent from entry'}><input type="number" step="any" min={0} className="input num" value={r.value ?? ''} onChange={e => setR({ ...r, value: toNum(e.target.value) })} /></Field>}
          </div>
          {['target_pct', 'stop_loss_pct'].includes(r.metric) && <Select label="Checked against" value={ruleOption(r, 'basis') ?? 'intraday'} onChange={v => setR(withOption(r, 'basis', v === 'close' ? 'close' : null))} options={[{ value: 'intraday', label: "The day's high and low" }, { value: 'close', label: 'The closing price only' }]} />}
          {!isParam && (<>
            <div className="grid grid-cols-2 gap-3">
              {r.metric in defaultPeriod && <Field label="Period (days)"><input type="number" min={1} className="input num" value={r.period ?? ''} onChange={e => setR({ ...r, period: toNum(e.target.value) })} /></Field>}
              <Select label="Condition" value={crosses ? `x${r.operator[0]}` : r.operator} onChange={v => setR({ ...withOption(r, 'cross', v[0] === 'x' ? '1' : null), operator: v.replace('x', '') as ServerRule['operator'] })}
                options={[...Object.entries(opText).map(([value, label]) => ({ value, label: `${label} (${value})` })), { value: 'x>', label: 'Crosses above' }, { value: 'x<', label: 'Crosses below' }]} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select label="Compare with" value={r.compare_metric ?? ''} onChange={v => setR({ ...(v ? r : withOption(r, 'ago', null)), compare_metric: v || null, compare_period: defaultPeriod[v] ?? null, value: v ? null : r.value })} options={[{ value: '', label: 'A number' }, ...compareMetrics.map(value => ({ value, label: metricLabel[value] }))]} />
              <Field label={r.compare_metric ? 'Multiplied by (optional)' : 'Required value'}><input type="number" step="any" className="input num" value={r.value ?? ''} placeholder={r.compare_metric ? '1' : ''} onChange={e => setR({ ...r, value: toNum(e.target.value) })} /></Field>
              {r.compare_metric && r.compare_metric in defaultPeriod && <Field label="Comparison period (days)"><input type="number" min={1} className="input num" value={r.compare_period ?? ''} onChange={e => setR({ ...r, compare_period: toNum(e.target.value) })} /></Field>}
              {/bb_|keltner_/.test(`${r.metric} ${r.compare_metric}`) && <Field label={`${r.metric} ${r.compare_metric}`.includes('bb_') ? 'Band width (std. deviations)' : 'Band width (ATR multiple)'}><input type="number" step="0.1" min={0.1} className="input num" value={ruleOption(r, 'stddev') ?? '2'} onChange={e => setR(withOption(r, 'stddev', e.target.value))} /></Field>}
              <Field label="Read this many sessions earlier"><input type="number" min={0} max={250} step={1} className="input num" value={ruleOption(r, 'lag') ?? ''} placeholder="0" onChange={e => setR(withOption(r, 'lag', Number(e.target.value) > 0 ? e.target.value : null))} /></Field>
              {r.compare_metric && <Field label="Compare with its value sessions earlier"><input type="number" min={0} max={250} step={1} className="input num" value={ruleOption(r, 'ago') ?? ''} placeholder="0" onChange={e => setR(withOption(r, 'ago', Number(e.target.value) > 0 ? e.target.value : null))} /></Field>}
              {r.rule_type === 'exit' && <Select label="Sell at" value={ruleOption(r, 'fill') ?? 'next'} onChange={v => setR(withOption(r, 'fill', v === 'close' ? 'close' : null))} options={[{ value: 'next', label: 'Next session open' }, { value: 'close', label: 'Same day close' }]} />}
            </div>
          </>)}
          <div className="rounded-lg border border-line bg-elev/30 p-3 text-xs"><div className="mb-1 font-semibold text-mute">Original text from your document (cannot be edited)</div><p className="italic">“{r.original_text}”</p></div>
        </div>
      )}
    </Modal>
  )
}

export default function UploadStrategy() {
  const { toast, refreshLive, setLiveStrategyId } = useApp()
  const [phase, setPhase] = useState<Phase>('idle')
  const [file, setFile] = useState<File | null>(null)
  const [fileErr, setFileErr] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const [name, setName] = useState(''); const [desc, setDesc] = useState(''); const [cat, setCat] = useState('Hybrid')
  const [sid, setSid] = useState<string | null>(null)
  const [rules, setRules] = useState<ServerRule[]>([])
  const [found, setFound] = useState<(ExtractedStrategy & { confirmed?: boolean })[]>([])
  const [info, setInfo] = useState<{ model: string; warnings: string[] } | null>(null)
  const [validation, setValidation] = useState<FileValidation | null>(null)
  const picked = useRef<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<number | null>(null); const [adding, setAdding] = useState<ServerRule | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const pick = async (f?: File) => {
    if (!f) return
    setError(null)
    if (!/\.(pdf|docx|txt)$/i.test(f.name)) { setFileErr('Only PDF, DOCX and TXT files are accepted.'); return }
    if (f.size > MAX_MB * 1048576) { setFileErr(`File exceeds the ${MAX_MB} MB limit.`); return }
    if (f.size === 0) { setFileErr('File is empty.'); return }
    setFileErr(null); setFile(f); setPhase('ready'); setName(n => n || f.name.replace(/\.(pdf|docx|txt)$/i, '').replace(/[-_]/g, ' '))
    setValidation(null); picked.current = f
    try { const v = await api.validateFile(f); if (picked.current === f) { setValidation(v); if (v.message) setError(v.message) } } catch (e) { if (picked.current === f) fail(e) }
  }
  const reset = () => { picked.current = null; setValidation(null); setName(''); setDesc(''); setFile(null); setPhase('idle'); setRules([]); setFound([]); setSid(null); setInfo(null); setError(null); setFileErr(null); if (inputRef.current) inputRef.current.value = '' }
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Something went wrong.')

  const process = async () => {
    if (!file || !name.trim()) { toast({ kind: 'error', title: 'Give the strategy a name first' }); return }
    setError(null)
    try {
      setPhase('uploading')
      let id = sid
      if (!id) { id = (await api.uploadStrategy(file, { name: name.trim(), description: desc, category: cat })).strategy.id; setSid(id) }
      setPhase('extracting')
      const r = await api.extract(id)
      const several = r.strategies && r.strategies.length > 1 ? r.strategies : []
      setFound(several); if (several.length) { setSid(several[0].id); setName(several[0].name) }
      setRules(r.rules); setInfo({ model: r.model, warnings: r.warnings }); setPhase('review'); refreshLive()
      toast({ kind: 'success', title: several.length ? `${several.length} strategies found` : `${r.rules.length} rule(s) extracted`, body: several.length ? 'Each is saved separately. Review and confirm them one by one.' : 'Review them carefully before confirming.' })
    } catch (e) { fail(e); setPhase('ready') }
  }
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
      if (confirm) { setPhase('saved'); setLiveStrategyId(sid); toast({ kind: 'success', title: 'Strategy confirmed', body: 'It is now in My Strategies and ready to backtest.' }) } else toast({ kind: 'success', title: 'Draft saved' })
    } catch (e) { fail(e) } finally { setSaving(false) }
  }
  const upd = (i: number, p: Partial<ServerRule>) => setRules(x => x.map((r, k) => (k === i ? { ...r, ...p } : r)))
  const stepIdx = phase === 'idle' || phase === 'ready' || phase === 'uploading' ? 0 : phase === 'extracting' ? 1 : phase === 'review' ? 2 : 3
  const unreviewed = rules.filter(r => r.metric === 'unsupported' || (r.ambiguous && !r.user_acknowledged)).length

  const pending = { status: 'pending' as const }
  const checks: { label: string; value: string; status: 'pass' | 'warn' | 'fail' | 'pending' }[] = !file ? [] : [
    ...(validation?.checks ?? ['File format', 'File size', 'Page count', 'Selectable text', 'Status'].map(label => ({ label, value: error ? 'Not checked' : 'Checking…', ...pending }))),
    { label: 'Rule extraction', value: phase === 'extracting' ? 'Running…' : info ? `Complete (${info.model})` : 'Not started', status: info ? 'pass' : 'pending' },
  ]

  return (
    <div>
      <PageHeader eyebrow="Step-by-step" title="Upload Strategy" sub="Upload a PDF of your rules. The text is extracted and converted to structured rules for you to review — nothing is used until you confirm it." />
      <Stepper current={stepIdx} />
      {error && <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-down/30 bg-down/10 p-3.5 text-sm text-down"><AlertTriangle size={16} className="mt-0.5 shrink-0" /><div className="flex-1">{error}</div><button onClick={() => setError(null)} aria-label="Dismiss"><X size={14} /></button></div>}

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="1 · PDF document" sub={`Accepted: .pdf, .docx, .txt · Max ${MAX_MB} MB · must contain selectable text`} />
            <AnimatePresence mode="wait">
              {!file ? (
                <motion.div key="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <div onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]) }}
                    onClick={() => inputRef.current?.click()} role="button" tabIndex={0} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
                    className={cn('cursor-pointer rounded-xl border border-dashed p-8 text-center transition', drag ? 'border-brand bg-brand/10' : 'border-line hover:border-brand/60 hover:bg-brand/5')}>
                    <div className="relative mx-auto mb-4 flex h-20 w-16 items-center justify-center rounded-lg border border-line bg-elev"><FileText size={30} className="text-down" /><span className="absolute -bottom-2 -right-3 flex h-8 w-8 items-center justify-center rounded-full bg-accent text-white"><UploadCloud size={15} /></span></div>
                    <p className="font-semibold">Drag & drop your strategy PDF</p>
                    <p className="mt-1 text-xs text-mute">or click to browse · PDF, DOCX or TXT · up to {MAX_MB} MB</p>
                    <button className="btn-primary mt-5" onClick={e => { e.stopPropagation(); inputRef.current?.click() }}><UploadCloud size={16} />Choose PDF</button>
                  </div>
                  <input ref={inputRef} type="file" accept=".pdf,.docx,.txt" hidden onChange={e => pick(e.target.files?.[0])} />
                  {fileErr && <div role="alert" className="mt-3 flex items-center gap-2 rounded-lg border border-down/30 bg-down/10 p-3 text-sm text-down"><AlertTriangle size={15} />{fileErr}</div>}
                </motion.div>
              ) : (
                <motion.div key="file" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                  <div className="flex items-center gap-3 rounded-xl border border-line bg-elev/40 p-3.5">
                    <div className="flex h-12 w-10 items-center justify-center rounded-md bg-down/15 text-down"><FileText size={22} /></div>
                    <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{file.name}</div><div className="num text-xs text-mute">{sz(file.size)}</div></div>
                    {phase === 'uploading' || phase === 'extracting' ? <Loader2 size={18} className="animate-spin text-brand" /> : <CheckCircle2 size={18} className="text-up" />}
                  </div>
                  {(phase === 'uploading' || phase === 'extracting') && <div className="mt-3"><div className="mb-1 text-xs text-mute">{phase === 'uploading' ? 'Checking and saving the file…' : 'Extracting rules with AI (usually a few seconds)…'}</div><ProgressBar value={phase === 'uploading' ? 35 : 80} /></div>}
                  {(phase === 'ready' || phase === 'review' || phase === 'saved') && (
                    <div className="mt-3 flex gap-2">
                      <button className="btn-ghost flex-1 !text-xs" onClick={() => { reset(); setTimeout(() => inputRef.current?.click(), 0) }}><RefreshCw size={13} />Replace</button>
                      <button className="btn-ghost flex-1 !text-xs hover:!text-down" onClick={() => { reset(); toast({ kind: 'info', title: 'Selection cleared', body: sid ? 'The uploaded strategy remains in My Strategies.' : undefined }) }}><X size={13} />Remove</button>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </Card>

          <Card>
            <CardHeader title="Strategy details" />
            <div className="space-y-4">
              <Field label="Strategy name"><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Quality Value Screen" disabled={phase === 'saved'} maxLength={160} /></Field>
              <Select label="Category" value={cat} onChange={setCat} options={CATEGORIES} />
              <Field label="Description"><textarea className="input min-h-[70px] resize-y" value={desc} onChange={e => setDesc(e.target.value)} placeholder="What is this strategy trying to capture?" disabled={phase === 'saved'} maxLength={2000} /></Field>
              {phase === 'ready' && <button className="btn-primary w-full" disabled={validation?.ok === false} onClick={process}><ScanText size={16} />Upload & extract rules</button>}
            </div>
          </Card>

          <Card>
            <CardHeader title="PDF validation" />
            {checks.length === 0 ? <p className="py-4 text-center text-sm text-mute">Select a PDF to see validation checks.</p> : (
              <ul className="space-y-1">{checks.map(c => (
                <li key={c.label} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 text-sm"><span className="flex shrink-0 items-center gap-2.5">{c.status === 'pass' ? <CheckCircle2 size={15} className="text-up" /> : c.status === 'pending' ? (c.value.endsWith('…') ? <Loader2 size={15} className="animate-spin text-brand" /> : <span className="h-3.5 w-3.5 rounded-full border border-line" />) : <AlertTriangle size={15} className={c.status === 'fail' ? 'text-down' : 'text-warn'} />}{c.label}</span><span className="num text-right text-xs text-mute">{c.value}</span></li>
              ))}{validation?.warnings.map(w => <li key={w} className="px-2 text-xs text-warn">{w}</li>)}</ul>
            )}
          </Card>
        </div>

        <div className="xl:col-span-3">
          <Card className="min-h-[420px]">
            <CardHeader title="2 · Extracted rules" sub={rules.length ? `${rules.length} rules · edit, delete or acknowledge before confirming` : 'Rules appear here after extraction'}
              right={phase === 'review' && <button className="btn-ghost !text-xs" onClick={() => setAdding(blankRule())}><Plus size={14} />Add rule</button>} />
            {phase === 'extracting' && <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map(i => <div key={i} className="surface space-y-2 p-4"><div className="skeleton h-4 w-1/3" /><div className="skeleton h-5 w-2/3" /><div className="skeleton h-12" /></div>)}</div>}
            {(phase === 'idle' || phase === 'ready' || phase === 'uploading') && <EmptyState icon={<ScanText size={26} />} title="No rules yet" body="Upload a PDF and the rules found in it will appear here as editable cards." />}
            {(phase === 'review' || phase === 'saved') && (<>
              {found.length > 1 && (
                <div className="mb-4">
                  <p className="mb-2 text-xs text-mute">This document holds {found.length} strategies. Each one is saved and tested separately.</p>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Strategies in this document">{found.map(s => (
                    <button key={s.id} disabled={saving} aria-pressed={s.id === sid} onClick={() => open(s)} className={cn('flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-left text-xs font-semibold transition', s.id === sid ? 'border-brand/60 bg-brand/10' : 'border-line text-mute hover:text-ink')}>{s.confirmed && <Check size={13} className="text-up" />}{s.id === sid ? name : s.name}</button>
                  ))}</div>
                </div>
              )}
              {info?.warnings.map(w => <div key={w} className="mb-3 rounded-lg border border-warn/30 bg-warn/10 p-3 text-xs text-warn">{w}</div>)}
              <div key={sid} className="grid gap-3 sm:grid-cols-2">
                <AnimatePresence>{rules.map((r, i) => <RuleCard key={r.id ?? `n${i}-${r.original_text.slice(0, 12)}`} rule={r} index={i} readOnly={phase === 'saved'} onEdit={() => setEditing(i)} onDelete={() => setDeleting(i)} onAck={b => upd(i, { user_acknowledged: b })} />)}</AnimatePresence>
                {rules.length === 0 && <div className="sm:col-span-2"><EmptyState title="No rules found" body="The AI found no trading rules in this PDF. Add rules manually or upload a different document." /></div>}
              </div>
              {phase === 'review' && (
                <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
                  {unreviewed > 0 && <span className="mr-auto text-xs text-warn">{unreviewed} rule(s) still need your review</span>}
                  <button className="btn-ghost" disabled={saving} onClick={() => save(false)}>Save draft</button>
                  <button className="btn-primary" disabled={saving || rules.length === 0 || unreviewed > 0} onClick={() => save(true)}>{saving ? <Loader2 size={15} className="animate-spin" /> : null}Confirm rules<ArrowRight size={15} /></button>
                </div>
              )}
              {phase === 'saved' && (
                <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-up/30 bg-up/10 p-4"><CheckCircle2 className="text-up" /><div className="flex-1 text-sm"><b>Rules confirmed and saved.</b> This strategy is ready for backtesting.</div><Link to="/backtest" className="btn-primary">Backtest it<ArrowRight size={15} /></Link>{nextOpen ? <button className="btn-ghost" onClick={() => open(nextOpen)}>Review next strategy</button> : <button className="btn-ghost" onClick={reset}>Upload another</button>}</div>
              )}
            </>)}
          </Card>
        </div>
      </div>

      <RuleEditor rule={editing !== null ? rules[editing] : adding} onClose={() => { setEditing(null); setAdding(null) }} onSave={r => { if (editing !== null) setRules(x => x.map((y, k) => (k === editing ? r : y))); else setRules(x => [...x, r]); setEditing(null); setAdding(null) }} />
      <ConfirmDialog open={deleting !== null} onClose={() => setDeleting(null)} danger title="Delete this rule?" body={deleting !== null ? `“${ruleTitle(rules[deleting] ?? { metric: '', period: null, value_unit: null })}” will be removed from this strategy.` : ''} confirmLabel="Delete rule" onConfirm={() => setRules(x => x.filter((_, k) => k !== deleting))} />
    </div>
  )
}
