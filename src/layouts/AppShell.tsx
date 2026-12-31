import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BarChart3, Bell, BookOpen, CandlestickChart, ChevronDown, FileText, FlaskConical, FolderKanban, HelpCircle, History,
  LayoutDashboard, LineChart, LogOut, Menu, Moon, MoreHorizontal, Play, Search, Settings as SettingsIcon, Sun, Upload, User, X, Radar, Activity, Clock3,
} from 'lucide-react'
import { useApp } from '../context/AppContext'
import { useAuth } from '../context/AuthContext'
import { api, type Health } from '../lib/api'
import { useSymbolSearch } from '../components/StockPicker'
import { Dropdown, MenuItem } from '../components/ui/primitives'
import { ToastHost } from '../components/ui/overlays'
import { cn, pct } from '../lib/utils'

export const nav = [
  { to: '/upload', label: 'Upload Strategy', icon: Upload },
  { to: '/strategies', label: 'My Strategies', icon: FolderKanban },
  { to: '/backtest', label: 'Backtesting', icon: FlaskConical },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
]

const livePages = nav.map(n => n.to)

const comingSoon = [
  { to: '/overview', label: 'Overview', icon: LayoutDashboard },
  { to: '/stocks', label: 'Stock Screener', icon: Radar },
  { to: '/analysis', label: 'Stock Analysis', icon: CandlestickChart },
  { to: '/paper-trading', label: 'Paper Trading', icon: Activity },
  { to: '/analytics', label: 'Performance Analytics', icon: BarChart3 },
  { to: '/trades', label: 'Trade History', icon: History },
  { to: '/reports', label: 'Reports', icon: FileText },
]

export function Logo({ small }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gold text-onaccent">
        <LineChart size={17} />
      </div>
      {!small && <div className="leading-none"><div className="text-[15px] font-semibold tracking-[-0.02em] text-ink">Quantora</div><div className="eyebrow mt-1.5 !text-[9px]">Strategy Lab</div></div>}
    </div>
  )
}

function GlobalSearch({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { selectLive, toast } = useApp()
  const nav = useNavigate()
  const { hits, busy, err } = useSymbolSearch(q)
  const results = hits.slice(0, 6)
  const choose = async (s: (typeof hits)[number]) => {
    selectLive({ symbol: s.symbol, exchange: s.exchange, name: s.name }); setOpen(false); setQ(''); onDone?.(); nav('/backtest')
    try { const p = await api.livePrice(s.symbol, s.exchange); toast({ kind: 'info', title: `${s.name}: ${p.currency ?? ''} ${p.price.toLocaleString('en-IN')}`, body: `${s.exchange}:${s.symbol}${p.percentChange !== null ? ` · ${pct(p.percentChange, 2, true)}` : ''}` }) }
    catch (e) { toast({ kind: 'warning', title: `${s.name} selected`, body: `Live price unavailable: ${(e as Error).message}` }) }
  }
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); ref.current?.offsetParent && ref.current.querySelector('input')?.focus() } }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [])
  return (
    <div ref={ref} className="relative w-full">
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-mute" />
      <input autoFocus={autoFocus} className="input !py-[7px] pl-9 pr-3 xl:pr-16 shadow-[inset_0_1px_3px_var(--well)]" placeholder="Search stocks" value={q} onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} aria-label="Global stock search" />
      <kbd className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-ink/10 bg-ink/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-mute xl:block">Ctrl K</kbd>
      {open && q && (
        <div className="glass edge absolute z-50 mt-2 w-full min-w-[300px] rounded-lg border p-1.5">
          {results.length === 0 && <div className={cn('px-3 py-4 text-center text-sm', err ? 'text-down' : 'text-mute')}>{err ?? (busy ? 'Searching…' : `No matches for “${q}”`)}</div>}
          {results.map(s => (
            <button key={s.exchange + s.symbol} className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left hover:bg-brand/[0.08]"
              onClick={() => choose(s)}>
              <div className="min-w-0"><div className="truncate text-[13px] font-semibold">{s.name}</div><div className="text-xs text-mute">{s.country}</div></div>
              <span className="num shrink-0 rounded-sm border border-hair px-1.5 py-0.5 text-[11px] text-brand">{s.exchange}:{s.symbol}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** What the backend is actually connected to. */
function DataStatus({ full }: { full?: boolean }) {
  const [h, setH] = useState<Health | null | undefined>(undefined)
  useEffect(() => { let live = true; api.health().then(x => live && setH(x)).catch(() => live && setH(null)); return () => { live = false } }, [])
  if (h === undefined) return null
  const good = h !== null
  return (
    <div className="num flex items-center gap-2.5 whitespace-nowrap text-[11px]" title={h ? `Market data: Yahoo Finance (NSE/BSE). Strategies are stored in ${h.database === 'supabase' ? 'Supabase' : 'a local SQLite file'}.` : 'The backend did not answer'}>
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', good ? 'pulse-dot bg-up' : 'bg-warn')} />
      {!good ? <span className="text-warn">Backend offline</span> : full ? <span className="text-mute">Market Data: <span className="text-ink">Yahoo Finance (NSE/BSE)</span></span>
        : <span className="hidden text-mute xl:inline"><span className="hidden min-[1400px]:inline">Market Data: </span><span className="text-ink">Yahoo Finance<span className="hidden min-[1400px]:inline"> (NSE/BSE)</span></span></span>}
    </div>
  )
}

const initials = (name: string) => name.split(' ').map(x => x[0]).join('').slice(0, 2)
const modules = nav.slice(0, 3)

function Notifications() {
  const { notifications, markAllRead } = useApp()
  const unread = notifications.filter(n => n.unread).length
  return (
    <Dropdown width="w-80" trigger={() => (
      <button className="btn-ghost icon-btn relative !p-2" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}><Bell size={17} />{unread > 0 && <span className="num absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded bg-gold px-1 text-[10px] font-semibold text-onaccent">{unread}</span>}</button>
    )}>
      {() => (
        <div>
          <div className="flex items-center justify-between px-3 py-2"><span className="text-sm font-semibold">Notifications</span><button className="text-xs font-semibold text-brand" onClick={e => { e.stopPropagation(); markAllRead() }}>Mark all read</button></div>
          {notifications.map(n => (
            <div key={n.id} className="flex gap-3 rounded-md px-3 py-2.5 hover:bg-brand/[0.06]">
              <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.unread ? 'bg-brand' : 'bg-line')} />
              <div className="min-w-0"><div className="text-[13px] font-semibold">{n.title}</div><div className="text-xs text-mute">{n.body}</div></div>
              <span className="num ml-auto text-[11px] text-mute">{n.time}</span>
            </div>
          ))}
        </div>
      )}
    </Dropdown>
  )
}

function ThemeToggle() {
  const { settings, updateSettings } = useApp()
  const next = settings.theme === 'dark' ? 'light' : 'dark'
  const label = next === 'light' ? 'Switch to bright theme' : 'Switch to dark theme'
  return <button className="btn-ghost icon-btn !p-2" aria-label={label} title={label} onClick={() => updateSettings({ theme: next })}>{next === 'light' ? <Sun size={17} /> : <Moon size={17} />}</button>
}

function useHelp() {
  const { toast } = useApp()
  return [
    { icon: BookOpen, label: 'Getting started guide', run: () => toast({ kind: 'info', title: 'Getting started guide', body: 'Opens in the real product (demo).' }) },
    { icon: FileText, label: 'PDF formatting tips', run: () => toast({ kind: 'info', title: 'PDF formatting tips', body: 'Opens in the real product (demo).' }) },
    { icon: HelpCircle, label: 'Contact support', run: () => toast({ kind: 'info', title: 'Support', body: 'Contact form arrives in a later part.' }) },
  ]
}

/** Desktop, 1024px and up. */
function CommandBar() {
  const { settings } = useApp()
  const auth = useAuth(), go = useNavigate(), help = useHelp()
  const { pathname } = useLocation()
  const soonActive = comingSoon.some(i => i.to === pathname)
  const link = 'relative flex h-full items-center whitespace-nowrap px-3 text-[13px] font-medium transition-colors duration-150'
  const bar = <span aria-hidden className="nav-mark absolute inset-x-3 bottom-0 h-0.5" />
  return (
    <div className="mx-auto hidden h-[60px] max-w-[1480px] items-center gap-4 px-6 lg:flex">
      <Link to="/upload" aria-label="Quantora home" className="shrink-0"><Logo /></Link>
      <nav className="flex h-full shrink-0 xl:ml-2 items-stretch" aria-label="Primary">
        {modules.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => cn(link, isActive ? 'nav-on text-ink' : 'text-mute hover:text-ink')}>{({ isActive }) => <>{n.label}{isActive && bar}</>}</NavLink>)}
        <div className="flex h-full items-stretch [&>div]:flex [&>div>div]:flex">
          <Dropdown align="left" width="w-60" trigger={open => <button className={cn(link, 'gap-1.5', soonActive ? 'nav-on text-ink' : 'text-mute hover:text-ink')} aria-expanded={open}>More<ChevronDown size={13} className={cn('transition-transform', open && 'rotate-180')} />{soonActive && bar}</button>}>
            {close => (<>
              <div className="eyebrow flex items-center justify-between px-3 py-2.5">Coming soon<span className="num">{comingSoon.length}</span></div>
              {comingSoon.map(i => <MenuItem key={i.to} icon={<i.icon size={15} />} onClick={() => { close(); go(i.to) }}><span className={pathname === i.to ? 'text-brand' : 'text-mute'}>{i.label}</span></MenuItem>)}
            </>)}
          </Dropdown>
        </div>
      </nav>
      <div className="ml-auto min-w-[120px] max-w-[260px] flex-1"><GlobalSearch /></div>
      <DataStatus />
      <div className="flex shrink-0 items-center gap-2">
        <ThemeToggle />
        <Notifications />
        <Dropdown width="w-60" trigger={() => (
          <button className="flex h-9 w-9 items-center justify-center rounded-md border border-brand/30 bg-brand/10 text-xs font-semibold text-brand transition hover:bg-brand/20" aria-label="Profile menu">{initials(settings.name)}</button>
        )}>
          {close => (<>
            <div className="px-3 py-2"><div className="text-[13px] font-semibold">{settings.name}</div><div className="truncate text-xs text-mute">{settings.email}</div></div>
            <div className="my-1 h-px bg-hair" />
            <MenuItem icon={<User size={15} />} onClick={() => { close(); go('/settings') }}>Profile & settings</MenuItem>
            {help.map(h => <MenuItem key={h.label} icon={<h.icon size={15} />} onClick={() => { close(); h.run() }}>{h.label}</MenuItem>)}
            <div className="my-1 h-px bg-hair" />
            <MenuItem icon={<LogOut size={15} />} danger onClick={() => { close(); auth.signOut() }}>Sign out</MenuItem>
          </>)}
        </Dropdown>
        <Link to="/backtest" className="btn-primary whitespace-nowrap"><Play size={14} className="hidden xl:block" />Run Backtest</Link>
      </div>
    </div>
  )
}

/** Phone and tablet, below 1024px. */
function MobileBar({ searching, setSearching }: { searching: boolean; setSearching: (b: boolean) => void }) {
  const { setMobileNav } = useApp()
  const btn = 'flex h-11 w-11 items-center justify-center rounded-md text-ink transition-colors hover:bg-elev'
  return (
    <div className="lg:hidden">
      <div className="grid h-14 grid-cols-[44px_1fr_44px] items-center px-2 sm:px-4">
        <button className={btn} onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={20} /></button>
        <Link to="/upload" aria-label="Quantora home" className="tap flex items-center justify-self-center"><Logo /></Link>
        <button className={btn} onClick={() => setSearching(!searching)} aria-label={searching ? 'Close search' : 'Search stocks'} aria-expanded={searching}>{searching ? <X size={20} /> : <Search size={20} />}</button>
      </div>
      {searching && <div className="border-t border-hair px-4 py-3"><GlobalSearch autoFocus onDone={() => setSearching(false)} /></div>}
    </div>
  )
}

function MobileMenu() {
  const { mobileNav, setMobileNav, settings } = useApp()
  const auth = useAuth(), help = useHelp()
  const close = () => setMobileNav(false)
  useEffect(() => {
    if (!mobileNav) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setMobileNav(false)
    const wide = window.matchMedia('(min-width: 1024px)'), w = () => wide.matches && setMobileNav(false)
    document.addEventListener('keydown', k); wide.addEventListener('change', w); document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', k); wide.removeEventListener('change', w); document.body.style.overflow = '' }
  }, [mobileNav, setMobileNav])
  const row = 'relative flex min-h-[44px] items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors'
  const item = (n: (typeof nav)[number], quiet?: boolean) => (
    <NavLink key={n.to} to={n.to} onClick={close} className={({ isActive }) => cn(row, isActive ? 'nav-on bg-gradient-to-r from-brand/[0.14] to-transparent text-ink before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:[background:var(--mark)]' : quiet ? 'text-mute/80' : 'text-mute hover:text-ink')}>
      <n.icon size={18} className="shrink-0" />{n.label}
    </NavLink>
  )
  return (
    <AnimatePresence>
      {mobileNav && (
        <div className="fixed inset-0 z-[80] lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <motion.div className="scrim absolute inset-0 bg-black/60 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <motion.aside initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'tween', duration: 0.24, ease: 'easeOut' }} className="glass sidebar absolute left-0 top-0 flex h-full w-[min(320px,86vw)] flex-col border-r">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-hair pl-4 pr-2"><Logo /><button autoFocus className="flex h-11 w-11 items-center justify-center rounded-md text-mute" onClick={close} aria-label="Close navigation"><X size={20} /></button></div>
            <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-3" aria-label="Primary">
              <div className="eyebrow px-3 pb-2.5 pt-2">Workspace</div>
              {nav.map(n => item(n))}
              <div className="eyebrow !mt-4 border-t border-hair px-3 pb-2.5 pt-5">Coming soon</div>
              {comingSoon.map(n => item(n, true))}
              <div className="eyebrow !mt-4 border-t border-hair px-3 pb-2.5 pt-5">Help</div>
              {help.map(h => <button key={h.label} onClick={() => { close(); h.run() }} className={cn(row, 'w-full text-mute')}><h.icon size={18} />{h.label}</button>)}
            </nav>
            <div className="shrink-0 space-y-3 border-t border-hair p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <DataStatus full />
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-brand/30 bg-brand/10 text-xs font-semibold text-brand">{initials(settings.name)}</span>
                <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-semibold">{settings.name}</div><div className="truncate text-[11px] text-mute">{settings.email}</div></div>
              </div>
              <div className="flex gap-2">
                <button className="btn-ghost flex-1" onClick={() => { close(); auth.signOut() }}><LogOut size={15} />Sign out</button>
                <ThemeToggle />
                <Notifications />
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  )
}

export default function AppShell() {
  const { reduceMotion } = useApp()
  const loc = useLocation()
  const [searching, setSearching] = useState(false)
  useEffect(() => { window.scrollTo(0, 0); setSearching(false) }, [loc.pathname])
  return (
    <div className="relative flex min-h-screen flex-col">
      <div className="atmosphere pointer-events-none fixed inset-0" aria-hidden />
      <header className="topbar sticky top-0 z-40 border-b border-hair bg-bg/80 backdrop-blur-xl">
        <CommandBar />
        <MobileBar searching={searching} setSearching={setSearching} />
      </header>
      <MobileMenu />
      <main className="relative mx-auto w-full max-w-[1480px] flex-1 px-4 py-5 sm:py-6 lg:px-6 lg:py-7">
        {/* Fade only: a transform here would trap fixed drawers and dialogs inside the page. */}
        <motion.div key={loc.pathname} style={{ willChange: 'auto' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}><Outlet /></motion.div>
      </main>
      <footer className="relative border-t border-hair px-4 py-4 text-center text-[11px] leading-relaxed text-mute">
        {livePages.includes(loc.pathname) ? <>Quantora · backtests are historical simulations on Yahoo Finance (NSE/BSE) prices, not investment advice.</>
          : <>Quantora · preview page · figures here may be <b className="text-warn">simulated demo data</b>, not investment advice.</>}
      </footer>
      <ToastHost />
    </div>
  )
}
