import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertTriangle, Copy, Edit3, Eye, FileText, FolderKanban, LayoutGrid, List, Loader2, MoreHorizontal, Pencil, Play, Plus, RotateCw, Search, ShieldCheck, Trash2 } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api, ApiError, type LiveStrategy, type ServerRule } from '../lib/api'
import { blankRule, needsReview } from '../lib/rules'
import { Badge, Card, CardSkeleton, Dropdown, EmptyState, ErrorState, Field, MenuItem, PageHeader, Select, Tabs } from '../components/ui/primitives'
import { ConfirmDialog, Drawer, Modal } from '../components/ui/overlays'
import { SavedPdfs } from '../components/SavedPdfs'
import { CATEGORIES, RuleCard, RuleEditor } from './UploadStrategy'
import { cn, fmtDate } from '../lib/utils'

const statusTone = { confirmed: 'up', needs_review: 'warn', uploaded: 'neutral', extracting: 'brand', failed: 'down' } as const
const statusText = { confirmed: 'Confirmed', needs_review: 'Needs review', uploaded: 'Draft', extracting: 'Extracting', failed: 'Failed' } as const

/** What the card's main button does: a confirmed strategy can be tested, anything else has to be reviewed or read again first. */
type Action = 'view' | 'edit' | 'confirm' | 'details' | 'duplicate' | 'backtest' | 'delete' | 'read'
type Act = (a: Action, s: LiveStrategy) => void
const reading = (s: LiveStrategy) => s.status === 'extracting' && Date.now() - new Date(s.updated_at).getTime() < 180_000
const mainAction = (s: LiveStrategy): Action => (s.status === 'confirmed' ? 'backtest' : !s.rule_count && s.pdf_filename && ['failed', 'uploaded', 'extracting'].includes(s.status) ? 'read' : 'edit')

const StatusBadge = ({ s }: { s: LiveStrategy }) => <Badge tone={statusTone[s.status]} dot className={s.status === 'confirmed' ? 'stamp' : undefined}>{statusText[s.status]}</Badge>

function MainButton({ s, act, className }: { s: LiveStrategy; act: Act; className?: string }) {
  if (reading(s)) return <button className={cn('btn-ghost !py-2.5', className)} disabled><Loader2 size={14} className="animate-spin" />Reading document</button>
  const a = mainAction(s)
  return a === 'backtest' ? <button className={cn('btn-gold', className)} onClick={() => act(a, s)}><Play size={14} />Run Backtest</button>
    : a === 'read' ? <button className={cn('btn-review', className)} onClick={() => act(a, s)}><RotateCw size={14} />Read document again</button>
    : <button className={cn('btn-review', className)} onClick={() => act(a, s)}><ShieldCheck size={15} />Review & Confirm</button>
}

function StrategyMenu({ s, act }: { s: LiveStrategy; act: Act }) {
  const item = (a: Action, label: string, icon: JSX.Element, close: () => void, danger?: boolean) => <MenuItem icon={icon} danger={danger} onClick={() => { close(); act(a, s) }}>{label}</MenuItem>
  return (
    <Dropdown width="w-56" trigger={() => <button className="icon-btn rounded-md border border-transparent p-1.5 text-mute transition hover:border-hair hover:bg-elev/60 hover:text-ink" aria-label={`Actions for ${s.name}`}><MoreHorizontal size={17} /></button>}>
      {close => (<>
        {s.status === 'confirmed' && item('backtest', 'Run Backtest', <Play size={15} />, close)}
        {s.status !== 'confirmed' && s.rule_count > 0 && item('confirm', 'Confirm Strategy', <ShieldCheck size={15} />, close)}
        {item('edit', 'Edit & Review Rules', <Edit3 size={15} />, close)}
        {item('view', 'View strategy', <Eye size={15} />, close)}
        {item('details', 'Edit details', <Pencil size={15} />, close)}
        {item('duplicate', 'Duplicate', <Copy size={15} />, close)}
        <div className="my-1 h-px bg-hair" />
        {item('delete', 'Delete', <Trash2 size={15} />, close, true)}
      </>)}
    </Dropdown>
  )
}

const StrategyCard = memo(function StrategyCard({ s, index, act }: { s: LiveStrategy; index: number; act: Act }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(index, 8) * 0.03, duration: 0.2 }} className="surface lift flex flex-col p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="mb-3 flex flex-wrap items-center gap-2"><StatusBadge s={s} /><span className="eyebrow">{s.category}</span></div><h3 className="truncate text-[15px] font-semibold" title={s.name}>{s.name}</h3></div><StrategyMenu s={s} act={act} />
      </div>
      <p className="mt-1.5 line-clamp-2 min-h-[2.4rem] text-xs leading-relaxed text-mute">{s.description || 'No description'}</p>
      <div className="mb-4 mt-3 flex items-center gap-1.5 text-[11px] text-mute"><FileText size={13} className="shrink-0 text-brand" /><span className="num truncate" title={s.pdf_filename ?? undefined}>{s.pdf_filename ?? 'No PDF'}</span></div>
      {s.status === 'failed' && s.extraction_error && <p className="mb-4 text-xs leading-relaxed text-down">{s.extraction_error}</p>}
      <dl className="well mt-auto grid grid-cols-[0.8fr_1.2fr_1.5fr] divide-x divide-hair">
        {([['Rules', s.rule_count, undefined], ['PDF pages', s.page_count ?? 'n/a', undefined], ['Updated', fmtDate(s.updated_at), `Created ${fmtDate(s.created_at)}`]] as const).map(([k, v, tip]) => (
          <div key={k} className="min-w-0 px-2.5 py-2.5" title={tip}><dt className="eyebrow whitespace-nowrap !text-[9px] !tracking-[0.08em]">{k}</dt><dd className="num mt-2 whitespace-nowrap text-xs font-medium">{v}</dd></div>
        ))}
      </dl>
      <MainButton s={s} act={act} className="mt-3 w-full" />
    </motion.div>
  )
}, (a, b) => a.s === b.s && a.act === b.act)
const StrategyRow = memo(function StrategyRow({ s, act }: { s: LiveStrategy; act: Act }) {
  return <tr className="!cursor-default"><td className="td"><div className="max-w-[260px] truncate font-semibold" title={s.name}>{s.name}</div><div className="text-xs text-mute">{s.category}</div></td><td className="td num max-w-[220px] truncate text-mute" title={s.pdf_filename ?? undefined}>{s.pdf_filename}</td><td className="td num">{s.rule_count}</td><td className="td num text-mute">{fmtDate(s.created_at)}</td><td className="td num text-mute">{fmtDate(s.updated_at)}</td><td className="td"><StatusBadge s={s} /></td><td className="td"><MainButton s={s} act={act} className="whitespace-nowrap !py-1.5 !text-xs" /></td><td className="td"><StrategyMenu s={s} act={act} /></td></tr>
})

export default function MyStrategies() {
  const { savedPdfs, pdfsLoading, liveStrategies, liveLoading, liveError, refreshLive, toast, setLiveStrategyId } = useApp()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  // Without a choice in the address, open on the side that has something in it. Saved PDFs come first.
  const asked = params.get('tab')
  const tab = asked === 'extracted' || (!asked && !pdfsLoading && !savedPdfs.length && liveStrategies.length > 0) ? 'Extracted Strategies' : 'Saved PDFs'
  const [q, setQ] = useState(''); const [cat, setCat] = useState('All categories'); const [stat, setStat] = useState('All statuses'); const [sort, setSort] = useState('Newest modified')
  const [view, setView] = useState<'Grid' | 'List'>('Grid')
  const [viewing, setViewing] = useState<(LiveStrategy & { extracted_rules: ServerRule[] }) | null>(null)
  const [editing, setEditing] = useState<{ s: LiveStrategy; rules: ServerRule[] } | null>(null)
  const [ruleEdit, setRuleEdit] = useState<{ i: number | null; rule: ServerRule } | null>(null)
  const [renaming, setRenaming] = useState<LiveStrategy | null>(null); const [form, setForm] = useState({ name: '', category: 'Hybrid', description: '' })
  const [deleting, setDeleting] = useState<LiveStrategy | null>(null)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)

  const term = useDeferredValue(q).trim().toLowerCase()
  const list = useMemo(() => {
    const l = liveStrategies.filter(s => (cat === 'All categories' || s.category === cat) && (stat === 'All statuses' || statusText[s.status] === stat) && (s.name + (s.pdf_filename ?? '')).toLowerCase().includes(term))
    const by: Record<string, (a: LiveStrategy, b: LiveStrategy) => number> = {
      'Newest modified': (a, b) => b.updated_at.localeCompare(a.updated_at), 'Newest created': (a, b) => b.created_at.localeCompare(a.created_at),
      'Oldest created': (a, b) => a.created_at.localeCompare(b.created_at), 'Name A–Z': (a, b) => a.name.localeCompare(b.name),
    }
    return [...l].sort(by[sort])
  }, [liveStrategies, term, cat, stat, sort])

  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true); setErr(null)
    try { await f(); await refreshLive(); toast({ kind: 'success', title: ok }); return true } catch (e) { const m = e instanceof ApiError ? e.message : 'Action failed'; setErr(m); toast({ kind: 'error', title: m }); return false } finally { setBusy(false) }
  }
  const load = async (s: LiveStrategy) => { try { return (await api.strategy(s.id)).strategy } catch (e) { toast({ kind: 'error', title: (e as Error).message }); return null } }
  const openRules = async (s: LiveStrategy) => { const full = await load(s); if (full) { setErr(null); setEditing({ s, rules: full.extracted_rules }) } }
  /** Confirms straight away when nothing is open. Otherwise it shows the rules that still need a decision. */
  const confirmNow = async (s: LiveStrategy) => {
    const full = await load(s)
    if (!full) return
    const open = full.extracted_rules.filter(needsReview).length
    if (!open && await run(() => api.saveRules(s.id, full.extracted_rules, true), 'Strategy confirmed')) return
    setEditing({ s, rules: full.extracted_rules })
    if (open) toast({ kind: 'warning', title: `${open} rule${open === 1 ? '' : 's'} to check first`, body: 'Tick or edit the marked rules, then press Confirm Strategy.' })
  }
  const perform: Act = (a, s) => {
    if (a === 'backtest') { setLiveStrategyId(s.id); nav('/backtest') }
    else if (a === 'view') void load(s).then(full => full && setViewing(full))
    else if (a === 'edit') void openRules(s)
    else if (a === 'confirm') void confirmNow(s)
    else if (a === 'details') { setRenaming(s); setForm({ name: s.name, category: s.category, description: s.description }) }
    else if (a === 'duplicate') void run(() => api.duplicateStrategy(s.id), 'Strategy duplicated')
    else if (a === 'delete') setDeleting(s)
    else if (a === 'read') { toast({ kind: 'info', title: 'Reading the document again', body: 'This usually takes a few seconds.' }); void run(() => api.extract(s.id), 'Rules extracted').then(ok => { if (!ok) void refreshLive() }) }
  }
  // Cards get one callback that never changes, so typing in the search box only redraws what it filters.
  const latest = useRef(perform); latest.current = perform
  const act = useCallback<Act>((a, s) => latest.current(a, s), [])
  const current = useRef(editing); current.current = editing
  const editRule = useCallback((i: number) => { if (current.current) setRuleEdit({ i, rule: current.current.rules[i] }) }, [])
  const dropRule = useCallback((i: number) => setEditing(e => e && { ...e, rules: e.rules.filter((_, k) => k !== i) }), [])
  const ackRule = useCallback((i: number, b: boolean) => setEditing(e => e && { ...e, rules: e.rules.map((x, k) => (k === i ? { ...x, user_acknowledged: b } : x)) }), [])
  const open = editing?.rules.filter(needsReview).length ?? 0
  const saveEdits = async (confirm: boolean) => {
    if (!editing) return
    const ok = await run(() => api.saveRules(editing.s.id, editing.rules, confirm), confirm ? 'Strategy confirmed' : 'Saved as draft')
    if (ok) setEditing(null)
  }

  return (
    <div>
      <PageHeader eyebrow="Module 02 / Strategy library" title="My Strategies" sub="Your saved PDFs, ready to backtest as they are, and the strategies you extracted and reviewed." actions={<Link to="/upload" className="btn-primary w-full sm:w-auto"><Plus size={16} />Upload PDF</Link>} />
      <div className="mb-5"><Tabs tabs={['Saved PDFs', 'Extracted Strategies'] as const} value={tab} onChange={t => setParams({ tab: t === 'Saved PDFs' ? 'pdfs' : 'extracted' }, { replace: true })} /></div>
      {tab === 'Saved PDFs' ? <SavedPdfs /> : (<>
      <Card pad={false} className="mb-5 overflow-hidden">
        <div className="toolbar md:divide-x md:divide-hair">
          <div className="relative w-full border-b border-hair lg:w-auto lg:min-w-[180px] lg:flex-1 lg:border-b-0"><Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-mute" /><input className="input !pl-10" placeholder="Search strategies or PDF names" value={q} onChange={e => setQ(e.target.value)} aria-label="Search strategies" /></div>
          <Select value={stat} onChange={setStat} options={['All statuses', 'Confirmed', 'Needs review', 'Draft', 'Failed']} className="w-1/2 border-r border-hair md:w-auto md:min-w-[140px] md:flex-1 md:border-r-0 lg:w-36 lg:flex-none" />
          <Select value={cat} onChange={setCat} options={['All categories', ...CATEGORIES]} className="w-1/2 md:w-auto md:min-w-[150px] md:flex-1 lg:w-40 lg:flex-none" />
          <Select value={sort} onChange={setSort} options={['Newest modified', 'Newest created', 'Oldest created', 'Name A–Z']} className="min-w-0 flex-1 border-t border-hair md:min-w-[160px] md:border-t-0 lg:w-44 lg:flex-none" />
          <div className="flex items-center gap-1 border-l border-t border-hair px-2 md:border-t-0" role="group" aria-label="Layout">{([['Grid', LayoutGrid], ['List', List]] as const).map(([v, Icon]) => <button key={v} aria-label={`${v} view`} title={`${v} view`} aria-pressed={view === v} onClick={() => setView(v)} className={cn('icon-btn rounded-md border p-1.5 transition', view === v ? 'border-brand/30 bg-brand/10 text-brand' : 'border-transparent text-mute hover:text-ink')}><Icon size={15} /></button>)}</div>
        </div>
      </Card>
      {err && <div role="alert" className="mb-4 flex items-center gap-2 rounded-md border border-down/30 bg-down/10 p-3 text-[13px] text-down"><AlertTriangle size={15} />{err}</div>}

      {liveLoading && !liveStrategies.length ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <CardSkeleton key={i} />)}</div>
        : liveError ? <ErrorState title="Could not load strategies" body={liveError} onRetry={refreshLive} />
        : list.length === 0 ? <EmptyState icon={<FolderKanban size={26} />} title={liveStrategies.length ? 'No strategies match' : 'No strategies yet'} body={liveStrategies.length ? 'Try a different search or filter.' : 'Upload a PDF, then choose Extract Rules to create your first strategy. This step is optional.'} action={<Link to="/upload" className="btn-primary">Upload PDF</Link>} />
        : view === 'Grid' ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.map((s, i) => <StrategyCard key={s.id} s={s} index={i} act={act} />)}
          </div>
        ) : (
          <Card pad={false} className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-hair bg-well"><tr>{['Strategy', 'PDF', 'Rules', 'Created', 'Modified', 'Status', '', ' '].map(h => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody className="rows divide-y divide-hair">{list.map(s => <StrategyRow key={s.id} s={s} act={act} />)}</tbody>
            </table>
          </Card>
        )}
      </>)}

      <Drawer open={!!viewing} onClose={() => setViewing(null)} width="max-w-xl" title={viewing?.name ?? ''} subtitle={viewing && <span>{viewing.pdf_filename} · {viewing.extracted_rules.length} rules</span>}>
        {viewing && (
          <div className="space-y-5">
            <p className="text-sm text-mute">{viewing.description || 'No description'}</p>
            <div className="space-y-3">{viewing.extracted_rules.map((r, i) => <RuleCard key={r.id} rule={r} index={i} readOnly />)}</div>
            <MainButton s={viewing} act={(a, x) => { setViewing(null); act(a, x) }} className="w-full" />
          </div>
        )}
      </Drawer>

      <Modal open={!!editing} onClose={() => setEditing(null)} width="max-w-3xl" title={`${editing?.s.status === 'confirmed' ? 'Edit rules' : 'Review & confirm'} · ${editing?.s.name ?? ''}`}
        footer={<><button className="btn-ghost" onClick={() => setRuleEdit({ i: null, rule: blankRule() })}><Plus size={14} />Add rule</button><button className="btn-ghost" disabled={busy} onClick={() => saveEdits(false)}>Save draft</button><button className="btn-primary" disabled={busy || !editing?.rules.length || open > 0} onClick={() => saveEdits(true)}>{busy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={15} />}{editing?.s.status === 'confirmed' ? 'Save & confirm' : 'Confirm Strategy'}</button></>}>
        {open > 0 && <p className="mb-4 flex items-start gap-2 rounded-md border border-warn/30 bg-warn/[0.07] p-3 text-xs leading-relaxed text-warn"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{open} rule{open === 1 ? '' : 's'} still need{open === 1 ? 's' : ''} your decision. Tick, edit or delete {open === 1 ? 'it' : 'them'} to confirm this strategy.</p>}
        {err && <p role="alert" className="mb-4 rounded-md border border-down/30 bg-down/10 p-3 text-xs leading-relaxed text-down">{err}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {editing?.rules.map((r, i) => <RuleCard key={r.id ?? i} rule={r} index={i} onEdit={editRule} onDelete={dropRule} onAck={ackRule} />)}
          {editing?.rules.length === 0 && <div className="sm:col-span-2"><EmptyState title="No rules" body="Add a rule to get started." /></div>}
        </div>
      </Modal>
      <RuleEditor rule={ruleEdit?.rule ?? null} onClose={() => setRuleEdit(null)} onSave={r => { if (editing && ruleEdit) setEditing({ ...editing, rules: ruleEdit.i === null ? [...editing.rules, r] : editing.rules.map((x, k) => (k === ruleEdit.i ? r : x)) }); setRuleEdit(null) }} />

      <Modal open={!!renaming} onClose={() => setRenaming(null)} title="Edit details" width="max-w-md"
        footer={<><button className="btn-ghost" onClick={() => setRenaming(null)}>Cancel</button><button className="btn-primary" disabled={!form.name.trim() || busy} onClick={async () => { if (await run(() => api.patchStrategy(renaming!.id, { ...form, name: form.name.trim() }), 'Strategy updated')) setRenaming(null) }}>Save</button></>}>
        <div className="space-y-4">
          <Field label="Strategy name"><input className="input" autoFocus value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} maxLength={160} /></Field>
          <Select label="Category" value={form.category} onChange={v => setForm({ ...form, category: v })} options={CATEGORIES} />
          <Field label="Description"><textarea className="input min-h-[70px] resize-y" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} maxLength={2000} /></Field>
        </div>
      </Modal>
      <ConfirmDialog open={!!deleting} danger onClose={() => setDeleting(null)} title="Delete strategy?" body={`“${deleting?.name}”, its rules and its stored file will be permanently deleted. Existing analyses and backtests for it are deleted too.`} confirmLabel="Delete strategy" onConfirm={() => run(() => api.deleteStrategy(deleting!.id), 'Strategy deleted')} />
    </div>
  )
}
