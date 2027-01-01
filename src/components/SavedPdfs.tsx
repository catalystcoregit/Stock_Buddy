import { memo, useCallback, useDeferredValue, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FileText, Play, ScanText, Search, Trash2 } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api, type SavedPdf } from '../lib/api'
import { Card, CardSkeleton, EmptyState, ErrorState } from './ui/primitives'
import { ConfirmDialog } from './ui/overlays'
import { fmtDate } from '../lib/utils'

type Act = (a: 'backtest' | 'extract' | 'delete', p: SavedPdf) => void

const PdfCard = memo(function PdfCard({ p, act }: { p: SavedPdf; act: Act }) {
  const held = p.strategies?.length ?? 0
  return (
    <div className="surface lift flex flex-col p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="eyebrow mb-3">{p.category}</div><h3 className="truncate text-[15px] font-semibold" title={p.title}>{p.title}</h3></div>
        <button className="icon-btn rounded-md border border-transparent p-1.5 text-mute transition hover:border-down/40 hover:text-down" aria-label={`Delete ${p.title}`} title="Delete" onClick={() => act('delete', p)}><Trash2 size={16} /></button>
      </div>
      {p.description && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-mute">{p.description}</p>}
      <div className="mb-4 mt-3 flex items-center gap-1.5 text-[11px] text-mute"><FileText size={13} className="shrink-0 text-brand" /><span className="num truncate" title={p.filename}>{p.filename}</span></div>
      <dl className="well mt-auto grid grid-cols-3 divide-x divide-hair">
        {([['Pages', p.page_count ?? 'n/a'], ['Strategies', held || 'Not read'], ['Saved', fmtDate(p.created_at)]] as const).map(([k, v]) => (
          <div key={k} className="min-w-0 px-2.5 py-2.5"><dt className="eyebrow whitespace-nowrap !text-[9px] !tracking-[0.08em]">{k}</dt><dd className="num mt-2 whitespace-nowrap text-xs font-medium">{v}</dd></div>
        ))}
      </dl>
      <button className="btn-gold mt-3 w-full" onClick={() => act('backtest', p)}><Play size={14} />Run Backtest</button>
      <button className="btn-ghost mt-2 w-full" onClick={() => act('extract', p)}><ScanText size={14} />Extract Rules (Optional)</button>
    </div>
  )
})

/** The documents a user has uploaded. Each can be backtested as it is, or opened for the optional rule review. */
export function SavedPdfs() {
  const { savedPdfs, pdfsLoading, pdfsError, refreshPdfs, livePdfId, setLivePdfId, toast } = useApp()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [deleting, setDeleting] = useState<SavedPdf | null>(null)
  const term = useDeferredValue(q).trim().toLowerCase()
  const list = useMemo(() => savedPdfs.filter(p => `${p.title} ${p.filename} ${p.category}`.toLowerCase().includes(term)), [savedPdfs, term])
  const act = useCallback<Act>((a, p) => {
    if (a === 'backtest') nav(`/backtest?pdfId=${p.id}`)
    else if (a === 'extract') nav('/upload', { state: { extract: p } })
    else setDeleting(p)
  }, [nav])
  const remove = async (p: SavedPdf) => {
    try { await api.deletePdf(p.id); if (livePdfId === p.id) setLivePdfId(''); await refreshPdfs(); toast({ kind: 'success', title: 'PDF deleted' }) } catch (e) { toast({ kind: 'error', title: (e as Error).message }) }
  }
  return (<>
    <Card pad={false} className="mb-5 overflow-hidden">
      <div className="toolbar"><div className="relative w-full"><Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-mute" /><input className="input !pl-10" placeholder="Search saved PDFs" value={q} onChange={e => setQ(e.target.value)} aria-label="Search saved PDFs" /></div></div>
    </Card>
    {pdfsLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <CardSkeleton key={i} />)}</div>
      : pdfsError ? <ErrorState title="Could not load your saved PDFs" body={pdfsError} onRetry={refreshPdfs} />
      : !list.length ? <EmptyState icon={<FileText size={26} />} title={savedPdfs.length ? 'No PDFs match' : 'No saved PDFs yet'} body={savedPdfs.length ? 'Try a different search.' : 'Upload a PDF and it is saved here at once, ready to backtest.'} action={<Link to="/upload" className="btn-primary">Upload PDF</Link>} />
      : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{list.map(p => <PdfCard key={p.id} p={p} act={act} />)}</div>}
    <ConfirmDialog open={!!deleting} danger onClose={() => setDeleting(null)} title="Delete saved PDF?" body={`“${deleting?.title}” and its stored file will be permanently deleted, together with the backtests that were run directly on it. Strategies you extracted from it stay.`} confirmLabel="Delete PDF" onConfirm={() => deleting && void remove(deleting)} />
  </>)
}
