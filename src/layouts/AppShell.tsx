import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BarChart3, Bell, BookOpen, CandlestickChart, ChevronsLeft, ChevronsRight, ChevronDown, FileText, FlaskConical, FolderKanban, HelpCircle, History,
  LayoutDashboard, LineChart, LogOut, Menu, Moon, Search, Settings as SettingsIcon, Sun, Upload, User, X, Radar, Activity, Clock3,
} from 'lucide-react'
import { useApp } from '../context/AppContext'
import { useAuth } from '../context/AuthContext'
import { api, type Health } from '../lib/api'
import { useSymbolSearch } from '../components/StockPicker'
import { Dropdown, MenuItem, Tooltip } from '../components/ui/primitives'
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

function SidebarBody({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { settings } = useApp()
  const { pathname } = useLocation()
  const [comingOpen, setComingOpen] = useState(comingSoon.some(item => item.to === pathname))
  const comingActive = comingSoon.some(item => item.to === pathname)
  useEffect(() => {
    if (comingActive) setComingOpen(true)
  }, [comingActive])
  return (
    <>
      <div className={cn('flex h-14 shrink-0 items-center border-b border-hair px-4', collapsed && 'justify-center px-0')}><Logo small={collapsed} /></div>
      <nav className={cn('flex-1 space-y-0.5 px-3 py-4', collapsed ? '[&>span]:flex' : 'overflow-y-auto')} aria-label="Primary">
        {!collapsed && <div className="eyebrow px-3 pb-2.5 pt-1">Workspace</div>}
        {nav.slice(0, 3).map(n => {
          const link = (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} onClick={onNavigate}
              className={({ isActive }) => cn('group relative flex items-center gap-3 rounded-md px-3 py-2.5 text-[13px] font-medium transition-colors duration-150', collapsed && 'justify-center px-0', isActive ? 'text-ink' : 'text-mute hover:bg-elev/50 hover:text-ink')}>
              {({ isActive }) => (
                <>
                  {isActive && <motion.span layoutId={`nav-active-${collapsed}`} className="absolute inset-0 bg-gradient-to-r from-brand/[0.12] to-transparent before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-brand" transition={{ type: 'spring', stiffness: 380, damping: 34 }} />}
                  <n.icon size={17} className={cn('relative shrink-0', isActive && 'text-ink')} />
                  {!collapsed && <span className="relative truncate">{n.label}</span>}
                  {!collapsed && (n as { demo?: boolean }).demo && <span className="relative ml-auto rounded bg-warn/15 px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-warn" title="This page still shows simulated demo data">DEMO</span>}
                </>
              )}
            </NavLink>
          )
          return collapsed ? <Tooltip key={n.to} text={n.label}><div className="w-full">{link}</div></Tooltip> : link
        })}
        <div className={cn('relative !my-3 border-y border-hair py-2')}>
          <button type="button" aria-expanded={comingOpen} aria-controls={`coming-soon-${collapsed ? 'collapsed' : 'expanded'}`} aria-label="Coming Soon menu" onClick={() => setComingOpen(open => !open)}
            className={cn('group relative flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-[13px] font-medium transition-colors duration-150', collapsed && 'justify-center px-0', comingActive ? 'text-ink' : 'text-mute/80 hover:bg-elev/50 hover:text-ink')}>
            {comingActive && <motion.span layoutId={`nav-active-${collapsed}`} className="absolute inset-0 bg-gradient-to-r from-brand/[0.12] to-transparent before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-brand" transition={{ type: 'spring', stiffness: 380, damping: 34 }} />}
            <Clock3 size={17} className={cn('relative shrink-0', comingActive && 'text-ink')} />
            {!collapsed && <><span className="relative truncate">Coming Soon</span><span className="relative ml-auto num rounded-sm border border-hair px-1.5 py-px text-[10px] font-medium text-mute">7</span><ChevronDown size={14} className={cn('relative transition-transform', comingOpen && 'rotate-180')} /></>}
          </button>
          <AnimatePresence initial={false}>{comingOpen && <motion.div initial={collapsed ? { opacity: 0, x: -4 } : { opacity: 0, height: 0 }} animate={collapsed ? { opacity: 1, x: 0 } : { opacity: 1, height: 'auto' }} exit={collapsed ? { opacity: 0, x: -4 } : { opacity: 0, height: 0 }} transition={{ duration: 0.18, ease: 'easeOut' }} id={`coming-soon-${collapsed ? 'collapsed' : 'expanded'}`} className={cn('space-y-0.5', collapsed ? 'glass absolute left-full top-0 z-50 ml-3 w-60 rounded-lg border p-1.5' : 'ml-[18px] mt-1 overflow-hidden border-l border-hair pl-1.5')}>
            {comingSoon.map(item => {
              const ItemIcon = item.icon
              return <NavLink key={item.to} to={item.to} end={item.to === '/'} onClick={() => { setComingOpen(false); onNavigate?.() }}
                className={({ isActive }) => cn('flex items-center gap-2 rounded-md px-2 py-[7px] text-xs transition-colors duration-150', isActive ? 'bg-brand/10 font-medium text-ink' : 'text-mute/80 hover:bg-elev/60 hover:text-ink')}>
                <ItemIcon size={14} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{item.label}</span>
              </NavLink>
            })}
          </motion.div>}</AnimatePresence>
        </div>
        {nav.slice(3).map(n => {
          const Icon = n.icon
          return <NavLink key={n.to} to={n.to} onClick={onNavigate}
            className={({ isActive }) => cn('group relative flex items-center gap-3 rounded-md px-3 py-2.5 text-[13px] font-medium transition-colors duration-150', collapsed && 'justify-center px-0', isActive ? 'text-ink' : 'text-mute hover:bg-elev/50 hover:text-ink')}>
            {({ isActive }) => <>{isActive && <motion.span layoutId={`nav-active-${collapsed}`} className="absolute inset-0 bg-gradient-to-r from-brand/[0.12] to-transparent before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-brand" transition={{ type: 'spring', stiffness: 380, damping: 34 }} />}<Icon size={17} className={cn('relative shrink-0', isActive && 'text-ink')} />{!collapsed && <span className="relative truncate">{n.label}</span>}</>}
          </NavLink>
        })}
      </nav>
      <div className={cn('border-t border-hair p-3', collapsed && 'flex justify-center')}>
        <div className={cn('flex items-center gap-3 rounded-md p-2', !collapsed && 'border border-hair bg-well')}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-brand/30 bg-brand/10 text-xs font-semibold text-brand">{settings.name.split(' ').map(x => x[0]).join('').slice(0, 2)}</div>
          {!collapsed && <div className="min-w-0"><div className="truncate text-[13px] font-semibold">{settings.name}</div><div className="truncate text-[11px] text-mute">{settings.role}</div></div>}
        </div>
      </div>
    </>
  )
}

function GlobalSearch() {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { selectLive, toast } = useApp()
  const nav = useNavigate()
  const { hits, busy, err } = useSymbolSearch(q)
  const results = hits.slice(0, 6)
  const choose = async (s: (typeof hits)[number]) => {
    selectLive({ symbol: s.symbol, exchange: s.exchange, name: s.name }); setOpen(false); setQ(''); nav('/backtest')
    try { const p = await api.livePrice(s.symbol, s.exchange); toast({ kind: 'info', title: `${s.name}: ${p.currency ?? ''} ${p.price.toLocaleString('en-IN')}`, body: `${s.exchange}:${s.symbol}${p.percentChange !== null ? ` · ${pct(p.percentChange, 2, true)}` : ''}` }) }
    catch (e) { toast({ kind: 'warning', title: `${s.name} selected`, body: `Live price unavailable: ${(e as Error).message}` }) }
  }
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); ref.current?.querySelector('input')?.focus() } }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [])
  return (
    <div ref={ref} className="relative w-full max-w-md">
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-mute" />
      <input className="input !py-[7px] pl-9 pr-16 shadow-[inset_0_1px_3px_var(--well)]" placeholder="Search stocks, e.g. TCS or Reliance" value={q} onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} aria-label="Global stock search" />
      <kbd className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-ink/10 bg-ink/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-mute sm:block">Ctrl K</kbd>
      {open && q && (
        <div className="glass edge absolute z-50 mt-2 w-full rounded-lg border p-1.5">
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
function DataStatus() {
  const [h, setH] = useState<Health | null | undefined>(undefined)
  useEffect(() => { let live = true; api.health().then(x => live && setH(x)).catch(() => live && setH(null)); return () => { live = false } }, [])
  if (h === undefined) return null
  const [good, text] = h === null ? [false, 'BACKEND OFFLINE'] : [true, 'YAHOO FINANCE · NSE/BSE']
  return (
    <div className={'hidden items-center gap-2.5 px-2 md:flex'} title={h ? `Strategies are stored in ${h.database === 'supabase' ? 'Supabase' : 'a local SQLite file'}` : 'Start the Python backend on port 8000'}>
      <span className={cn('h-1.5 w-1.5 rounded-full', good ? 'pulse-dot bg-up' : 'bg-warn')} /><span className="sr-only">Market data: </span><span className={cn('num whitespace-nowrap text-[11px]', good ? 'hidden text-mute lg:inline' : 'text-warn')}>{text}</span>
    </div>
  )
}

function Topbar() {
  const { setMobileNav, notifications, markAllRead, settings, updateSettings, toast } = useApp()
  const unread = notifications.filter(n => n.unread).length
  const auth = useAuth()
  const nav = useNavigate()
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-hair bg-bg/75 px-4 backdrop-blur-xl lg:px-6">
      <button className="btn-ghost !p-2 lg:hidden" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={18} /></button>
      <GlobalSearch />
      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        <DataStatus />
        <button className="btn-ghost !p-2" aria-label="Toggle theme" onClick={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>
          {settings.theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <Dropdown width="w-80" trigger={() => (
          <button className="btn-ghost relative !p-2" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}><Bell size={17} />{unread > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded bg-gold px-1 text-[10px] font-semibold text-onaccent">{unread}</span>}</button>
        )}>
          {() => (
            <div>
              <div className="flex items-center justify-between px-3 py-2"><span className="text-sm font-semibold">Notifications</span><button className="text-xs font-semibold text-brand" onClick={e => { e.stopPropagation(); markAllRead() }}>Mark all read</button></div>
              {notifications.map(n => (
                <div key={n.id} className="flex gap-3 rounded-md px-3 py-2.5 hover:bg-brand/[0.06]">
                  <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', n.unread ? 'bg-brand' : 'bg-line')} />
                  <div className="min-w-0"><div className="text-sm font-semibold">{n.title}</div><div className="text-xs text-mute">{n.body}</div></div>
                  <span className="num ml-auto text-[11px] text-mute">{n.time}</span>
                </div>
              ))}
            </div>
          )}
        </Dropdown>
        <Dropdown width="w-60" trigger={() => <button className="btn-ghost !p-2" aria-label="Help center"><HelpCircle size={17} /></button>}>
          {close => (<>
            <MenuItem icon={<BookOpen size={15} />} onClick={() => { close(); toast({ kind: 'info', title: 'Getting started guide', body: 'Opens in the real product (demo).' }) }}>Getting started guide</MenuItem>
            <MenuItem icon={<FileText size={15} />} onClick={() => { close(); toast({ kind: 'info', title: 'PDF formatting tips', body: 'Opens in the real product (demo).' }) }}>PDF formatting tips</MenuItem>
            <MenuItem icon={<HelpCircle size={15} />} onClick={() => { close(); toast({ kind: 'info', title: 'Support', body: 'Contact form arrives in a later part.' }) }}>Contact support</MenuItem>
          </>)}
        </Dropdown>
        <Dropdown width="w-60" trigger={() => (
          <button className="flex items-center gap-2 rounded-md border border-hair bg-elev/40 py-1 pl-1 pr-2.5 hover:bg-elev/80" aria-label="Profile menu">
            <span className="flex h-7 w-7 items-center justify-center rounded bg-gold text-[11px] font-semibold text-onaccent">{settings.name.split(' ').map(x => x[0]).join('').slice(0, 2)}</span>
            <span className="hidden text-[13px] font-semibold md:block">{settings.name.split(' ')[0]}</span>
          </button>
        )}>
          {close => (<>
            <div className="px-3 py-2"><div className="text-sm font-semibold">{settings.name}</div><div className="truncate text-xs text-mute">{settings.email}</div></div>
            <div className="my-1 h-px bg-line" />
            <MenuItem icon={<User size={15} />} onClick={() => { close(); nav('/settings') }}>Profile & settings</MenuItem>
            <MenuItem icon={<LogOut size={15} />} danger onClick={() => { close(); auth.signOut() }}>Sign out</MenuItem>
          </>)}
        </Dropdown>
      </div>
    </header>
  )
}

export default function AppShell() {
  const { collapsed, setCollapsed, mobileNav, setMobileNav, reduceMotion } = useApp()
  const loc = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [loc.pathname])
  return (
    <div className="relative flex min-h-screen">
      <div className="atmosphere pointer-events-none fixed inset-0" aria-hidden />
      <aside className={cn('sticky top-0 z-30 hidden h-screen shrink-0 flex-col bg-bg/80 transition-[width] duration-300 lg:flex', collapsed ? 'w-[68px]' : 'w-60')}>
        <span className="absolute inset-y-0 right-0 w-px bg-gradient-to-b from-brand/40 via-ink/10 to-transparent" aria-hidden />
        <SidebarBody collapsed={collapsed} />
        <button onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="absolute -right-3 top-[68px] flex h-6 w-6 items-center justify-center rounded border border-line bg-elev text-mute hover:text-ink">
          {collapsed ? <ChevronsRight size={13} /> : <ChevronsLeft size={13} />}
        </button>
      </aside>
      <AnimatePresence>
        {mobileNav && (
          <div className="fixed inset-0 z-[80] lg:hidden">
            <motion.div className="absolute inset-0 bg-black/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobileNav(false)} />
            <motion.aside initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'spring', stiffness: 320, damping: 36 }} className="absolute left-0 top-0 flex h-full w-72 flex-col border-r border-hair bg-panel">
              <button className="absolute right-3 top-4 text-mute" onClick={() => setMobileNav(false)} aria-label="Close navigation"><X size={18} /></button>
              <SidebarBody collapsed={false} onNavigate={() => setMobileNav(false)} />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
      <div className="relative flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 lg:px-6 lg:py-7 2xl:px-8">
          {/* Fade only: a transform here would trap fixed drawers and dialogs inside the page. */}
          <motion.div key={loc.pathname} style={{ willChange: 'auto' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}><Outlet /></motion.div>
        </main>
        <footer className="border-t border-hair px-6 py-4 text-center text-[11px] text-mute">
          {livePages.includes(loc.pathname) ? <>Quantora · backtests are historical simulations on Yahoo Finance (NSE/BSE) prices, not investment advice.</>
            : <>Quantora · preview page · figures here may be <b className="text-warn">simulated demo data</b>, not investment advice.</>}
        </footer>
      </div>
      <ToastHost />
    </div>
  )
}
