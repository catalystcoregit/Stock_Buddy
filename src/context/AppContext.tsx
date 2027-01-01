import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { strategies as seed, type Strategy } from '../data/mock'
import { api, type LiveStrategy, type SavedPdf, type SymbolHit } from '../lib/api'
import { useAuth } from './AuthContext'

export interface Settings {
  name: string; email: string; role: string
  density: 'Comfortable' | 'Compact'; currency: 'INR (₹)' | 'USD ($)'; animations: boolean
  exchange: 'NSE' | 'BSE'; timeframe: string; target: number; stop: number
  chartType: 'Area' | 'Line'; showGrid: boolean; showVolume: boolean
  notifyReports: boolean; notifyBacktests: boolean; notifyExtraction: boolean; notifyEmail: boolean
  theme: 'dark' | 'light'
}
const defaults: Settings = {
  name: '', email: '', role: '',
  density: 'Comfortable', currency: 'INR (₹)', animations: true,
  exchange: 'NSE', timeframe: 'Daily', target: 8, stop: 4,
  chartType: 'Area', showGrid: true, showVolume: false,
  notifyReports: true, notifyBacktests: true, notifyExtraction: true, notifyEmail: false,
  theme: 'dark',
}
/** Preferences kept on this device. */
const PREFS = ['exchange', 'target', 'stop', 'animations'] as const
const savedPrefs = (): Partial<Settings> => {
  try {
    const p = JSON.parse(localStorage.getItem('q.prefs') ?? '{}'), ok = (n: unknown) => typeof n === 'number' && n > 0 && n < 100
    return { exchange: p.exchange === 'BSE' ? 'BSE' : 'NSE', target: ok(p.target) ? p.target : defaults.target, stop: ok(p.stop) ? p.stop : defaults.stop, animations: p.animations !== false }
  } catch { return {} }
}
const savedTheme = (): Settings['theme'] => { try { return localStorage.getItem('q.theme') === 'light' ? 'light' : 'dark' } catch { return 'dark' } }
export interface Toast { id: number; kind: 'success' | 'error' | 'info' | 'warning'; title: string; body?: string }
export interface Notice { id: number; title: string; body?: string; at: string; unread: boolean }

export type LiveStock = Pick<SymbolHit, 'symbol' | 'exchange'> & { name?: string | null }
interface Ctx {
  liveStrategies: LiveStrategy[]
  liveLoading: boolean
  liveError: string | null
  refreshLive: () => Promise<void>
  savedPdfs: SavedPdf[]
  /** True until the list has been loaded once. */
  pdfsLoading: boolean
  pdfsError: string | null
  refreshPdfs: () => Promise<void>
  /** Adds a saved PDF to the list, or replaces it. */
  putPdf: (p: SavedPdf) => void
  /** The saved PDF chosen on the Backtesting page. Empty when a strategy is chosen. */
  livePdfId: string
  setLivePdfId: (id: string) => void
  selected: LiveStock | null
  selectLive: (s: LiveStock) => void
  liveStrategyId: string
  setLiveStrategyId: (id: string) => void
  strategies: Strategy[]
  setStrategies: (f: (s: Strategy[]) => Strategy[]) => void
  selectedStock: string
  selectStock: (s: string) => void
  selectedStrategy: string
  setSelectedStrategy: (s: string) => void
  recent: string[]
  watchlist: string[]
  toggleWatch: (s: string) => void
  settings: Settings
  updateSettings: (p: Partial<Settings>) => void
  collapsed: boolean
  setCollapsed: (b: boolean) => void
  mobileNav: boolean
  setMobileNav: (b: boolean) => void
  /** `notify` also keeps the message in the notification list. */
  toast: (t: Omit<Toast, 'id'>, notify?: boolean) => void
  reduceMotion: boolean
}
/** Messages have their own context, so showing or hiding a toast never re-renders the pages. */
interface Messages { toasts: Toast[]; dismissToast: (id: number) => void; notifications: Notice[]; markAllRead: () => void }
const MessagesCtx = createContext<Messages>(null as unknown as Messages)
export const useMessages = () => useContext(MessagesCtx)
const AppCtx = createContext<Ctx>(null as unknown as Ctx)
export const useApp = () => useContext(AppCtx)

export function AppProvider({ children }: { children: ReactNode }) {
  const [strategies, _set] = useState<Strategy[]>(import.meta.env.DEV ? seed : [])
  const [selectedStock, setStock] = useState('INFY')
  const [selectedStrategy, setSelectedStrategy] = useState('s1')
  const [recent, setRecent] = useState(['TCS', 'RELIANCE', 'HDFCBANK'])
  const [watchlist, setWatch] = useState(['INFY', 'ICICIBANK', 'LT'])
  const [settings, setSettings] = useState<Settings>(() => ({ ...defaults, ...savedPrefs(), theme: savedTheme() }))
  const [collapsed, setCollapsed] = useState(false)
  const [mobileNav, setMobileNav] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [notifications, setNotifs] = useState<Notice[]>([])
  const [osReduce, setOsReduce] = useState(false)
  const { session } = useAuth()
  const [liveStrategies, setLive] = useState<LiveStrategy[]>([])
  const [liveLoading, setLiveLoading] = useState(false)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [liveStrategyId, setStrategyId] = useState('')
  const [livePdfId, setLivePdfId] = useState('')
  const setLiveStrategyId = useCallback((id: string) => { setStrategyId(id); setLivePdfId('') }, [])
  const [savedPdfs, setPdfs] = useState<SavedPdf[]>([])
  const [pdfsLoading, setPdfsLoading] = useState(true)
  const [pdfsError, setPdfsError] = useState<string | null>(null)
  const refreshPdfs = useCallback(async () => {
    if (!session) { setPdfs([]); return }
    try { setPdfs((await api.pdfs()).pdfs); setPdfsError(null) } catch (e) { setPdfsError((e as Error).message) } finally { setPdfsLoading(false) }
  }, [session])
  const putPdf = useCallback((p: SavedPdf) => setPdfs(list => (list.some(x => x.id === p.id) ? list.map(x => (x.id === p.id ? p : x)) : [p, ...list])), [])
  const [selected, setSelected] = useState<LiveStock | null>(() => { try { return JSON.parse(localStorage.getItem('q.selected') ?? 'null') } catch { return null } })
  const refreshLive = useCallback(async () => {
    if (!session) { setLive([]); return }
    setLiveLoading(true)
    try { setLive((await api.strategies()).strategies); setLiveError(null) } catch (e) { setLiveError((e as Error).message) } finally { setLiveLoading(false) }
  }, [session])
  useEffect(() => { refreshLive() }, [refreshLive])
  useEffect(() => { refreshPdfs() }, [refreshPdfs])
  useEffect(() => { const u = session?.user; if (u) setSettings(s => ({ ...s, name: (u.user_metadata?.full_name as string) || u.email?.split('@')[0] || s.name, email: u.email ?? s.email })) }, [session])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setOsReduce(mq.matches)
    const h = () => setOsReduce(mq.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])
  // Before paint, so a switch never shows a mix of both themes. index.html applies the saved one on load.
  useLayoutEffect(() => { document.documentElement.setAttribute('data-theme', settings.theme); try { localStorage.setItem('q.theme', settings.theme) } catch { /* ignore */ } }, [settings.theme])

  useEffect(() => { try { localStorage.setItem('q.prefs', JSON.stringify(Object.fromEntries(PREFS.map(k => [k, settings[k]])))) } catch { /* ignore */ } }, [settings])

  const toast = useCallback((t: Omit<Toast, 'id'>, notify?: boolean) => {
    const id = Date.now() + Math.random()
    if (notify) setNotifs(n => [{ id, title: t.title, body: t.body, at: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }), unread: true }, ...n].slice(0, 8))
    setToasts(x => [...x, { ...t, id }])
    setTimeout(() => setToasts(x => x.filter(i => i.id !== id)), 4200)
  }, [])

  const value = useMemo<Ctx>(() => ({
    liveStrategies, liveLoading, liveError, refreshLive, selected, liveStrategyId, setLiveStrategyId,
    savedPdfs, pdfsLoading, pdfsError, refreshPdfs, putPdf, livePdfId, setLivePdfId,
    selectLive: s => { setSelected(s); try { localStorage.setItem('q.selected', JSON.stringify(s)) } catch { /* ignore */ } },
    strategies, setStrategies: f => _set(f),
    selectedStock,
    selectStock: s => { setStock(s); setRecent(r => [s, ...r.filter(x => x !== s)].slice(0, 6)) },
    selectedStrategy, setSelectedStrategy,
    recent, watchlist,
    toggleWatch: s => setWatch(w => (w.includes(s) ? w.filter(x => x !== s) : [...w, s])),
    settings, updateSettings: p => setSettings(s => ({ ...s, ...p })),
    collapsed, setCollapsed, mobileNav, setMobileNav,
    toast,
    reduceMotion: osReduce || !settings.animations,
  }), [liveStrategies, liveLoading, liveError, refreshLive, selected, liveStrategyId, setLiveStrategyId, savedPdfs, pdfsLoading, pdfsError, refreshPdfs, putPdf, livePdfId, strategies, selectedStock, selectedStrategy, recent, watchlist, settings, collapsed, mobileNav, toast, osReduce])
  const messages = useMemo<Messages>(() => ({
    toasts, dismissToast: id => setToasts(x => x.filter(i => i.id !== id)),
    notifications, markAllRead: () => setNotifs(n => n.map(x => ({ ...x, unread: false }))),
  }), [toasts, notifications])

  return <AppCtx.Provider value={value}><MessagesCtx.Provider value={messages}>{children}</MessagesCtx.Provider></AppCtx.Provider>
}
