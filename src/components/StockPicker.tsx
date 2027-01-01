import { useEffect, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { api, ApiError, type LivePrice, type SymbolHit } from '../lib/api'
import { cn, pct, tone } from '../lib/utils'
import { useApp, type LiveStock } from '../context/AppContext'

/** Debounced NSE/BSE symbol search, preferred exchange first. */
export function useSymbolSearch(q: string) {
  const { settings } = useApp()
  const [hits, setHits] = useState<SymbolHit[]>([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const t = q.trim()
    if (t.length < 1) { setHits([]); setErr(null); setBusy(false); return }
    setBusy(true)
    const id = setTimeout(async () => {
      try { const r = await api.searchStocks(t); if (live) { setHits([...r.results].sort((a, b) => Number(b.exchange === settings.exchange) - Number(a.exchange === settings.exchange))); setErr(null) } }
      catch (e) { if (live) { setErr(e instanceof ApiError ? e.message : 'Search failed'); setHits([]) } } finally { if (live) setBusy(false) }
    }, 350)
    return () => { live = false; clearTimeout(id) }
  }, [q, settings.exchange])
  return { hits, busy, err }
}

/** Latest Yahoo Finance quote for the selected stock. */
function LiveQuote({ stock }: { stock: LiveStock }) {
  const [state, setState] = useState<{ price?: LivePrice; err?: string }>({})
  useEffect(() => {
    let live = true
    setState({})
    api.livePrice(stock.symbol, stock.exchange).then(price => live && setState({ price })).catch(e => live && setState({ err: (e as Error).message }))
    return () => { live = false }
  }, [stock.symbol, stock.exchange])
  const { price: p, err } = state
  if (err) return <p className="mt-1.5 text-xs text-warn">Live price unavailable: {err}</p>
  if (!p) return <p className="mt-1.5 text-xs text-mute">Loading live price…</p>
  return <p className="mt-2 text-[11px] leading-relaxed text-mute">Live price <b className="num text-xs font-medium text-ink">{p.currency} {p.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</b>{p.percentChange !== null && <b className={cn('num ml-1.5 text-xs font-medium', tone(p.percentChange))}>{pct(p.percentChange, 2, true)}</b>} · {p.isMarketOpen ? 'market open' : 'market closed'}{p.asOf ? <> · <span className="num">{p.asOf}</span></> : null}</p>
}

/** NSE/BSE symbol search with debounce and keyboard-friendly dropdown. */
export function StockPicker({ value, onSelect, label = 'Stock' }: { value: LiveStock | null; onSelect: (s: SymbolHit) => void; label?: string }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false)
  const { hits, busy, err } = useSymbolSearch(q)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h) }, [])
  return (
    <div ref={ref} className="relative">
      <label className="label">{label}</label>
      <div className="relative">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-mute" />
        <input className={cn('input truncate pl-9 pr-9', value && 'placeholder:text-ink')} placeholder={value ? `${value.exchange}:${value.symbol}${value.name ? ' · ' + value.name : ''}` : 'Search company or ticker…'} value={q} onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} aria-label="Search stock" />
        {busy && <Loader2 size={15} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-mute" />}
      </div>
      {open && q.trim() && (
        <div className="glass absolute z-40 mt-2 max-h-72 w-full overflow-y-auto rounded-lg border p-1.5">
          {err && <div className="px-3 py-3 text-sm text-down">{err}</div>}
          {!err && !busy && hits.length === 0 && <div className="px-3 py-3 text-sm text-mute">No matches.</div>}
          {hits.map(h => (
            <button key={h.exchange + h.symbol} type="button" className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left hover:bg-brand/[0.08]" onClick={() => { onSelect(h); setQ(''); setOpen(false) }}>
              <div className="min-w-0"><div className="truncate text-[13px] font-semibold">{h.name}</div><div className="text-xs text-mute">{h.country ?? ''} {h.instrument_type ? '· ' + h.instrument_type : ''} {h.currency ? '· ' + h.currency : ''}</div></div>
              <span className="num ml-3 shrink-0 rounded-sm border border-hair px-1.5 py-0.5 text-[11px] text-brand">{h.exchange}:{h.symbol}</span>
            </button>
          ))}
        </div>
      )}
      {value && <LiveQuote stock={value} />}
    </div>
  )
}