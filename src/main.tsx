import React, { lazy, Suspense, useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import './index.css'
import { AuthProvider, useAuth } from './context/AuthContext'
import { AppProvider } from './context/AppContext'
import AppShell from './layouts/AppShell'
import UploadStrategy from './pages/UploadStrategy'
import MyStrategies from './pages/MyStrategies'
import Backtesting from './pages/Backtesting'
import Settings from './pages/Settings'
import { AuthPage, ResetPassword, SetupRequired } from './pages/Auth'
import { ComingSoon, Help, Privacy, PublicLegal, Terms } from './pages/Info'
import { ErrorBoundary } from './components/ErrorBoundary'

/** Pages with sample data or without a deployed API. They open in development only; the built site shows "coming soon" and leaves their code out. */
const soon = (path: string, load: () => Promise<{ default: React.ComponentType }>) => {
  const Page = lazy(load)
  return <Route key={path} path={path} element={<Suspense fallback={null}><Page /></Suspense>} />
}
const soonRoutes = import.meta.env.DEV ? [
  soon('overview', () => import('./pages/Overview')), soon('stocks', () => import('./pages/StockScreener')), soon('analysis', () => import('./pages/StockAnalysis')),
  soon('paper-trading', () => import('./pages/PaperTrading')), soon('analytics', () => import('./pages/PerformanceAnalytics')), soon('trades', () => import('./pages/TradeHistory')), soon('reports', () => import('./pages/Reports')),
] : ['overview', 'stocks', 'analysis', 'paper-trading', 'analytics', 'trades', 'reports'].map(path => <Route key={path} path={path} element={<ComingSoon />} />)

const useHash = () => {
  const [hash, setHash] = useState(window.location.hash)
  useEffect(() => { const h = () => setHash(window.location.hash); window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h) }, [])
  return hash
}

function Gate() {
  const a = useAuth()
  const signedOut = a.configured && !a.loading && !a.session
  const legal = useHash().match(/^#\/(privacy|terms)$/)?.[1] as 'privacy' | 'terms' | undefined
  // signing in always starts on Upload Strategy, whatever page was open before; other hashes belong to Supabase's email links
  useEffect(() => { if (signedOut && !legal && window.location.hash.startsWith('#/')) window.history.replaceState(null, '', '#/upload') }, [signedOut, legal])
  if (legal && !a.session && !a.loading) return <PublicLegal page={legal} />
  if (!a.configured && !a.session) return <SetupRequired />
  if (a.loading) return <div className="flex min-h-screen items-center justify-center text-sm text-mute">Loading…</div>
  if (a.recovery) return <ResetPassword />
  if (!a.session) return <AuthPage />
  return (
    <AppProvider>
      <HashRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/upload" replace />} />
            <Route path="upload" element={<UploadStrategy />} />
            <Route path="strategies" element={<MyStrategies />} />
            <Route path="backtest" element={<Backtesting />} />
            {soonRoutes}
            <Route path="settings" element={<Settings />} />
            <Route path="help" element={<Help />} />
            <Route path="privacy" element={<Privacy />} />
            <Route path="terms" element={<Terms />} />
            <Route path="*" element={<Navigate to="/upload" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </AppProvider>
  )
}

// After a new release, a tab that was left open asks for files that no longer exist. Load the new version, once.
window.addEventListener('vite:preloadError', () => {
  try { if (Date.now() - Number(sessionStorage.getItem('q.reloaded') ?? 0) < 60_000) return; sessionStorage.setItem('q.reloaded', String(Date.now())) } catch { return }
  window.location.reload()
})

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><ErrorBoundary><AuthProvider><Gate /></AuthProvider></ErrorBoundary></React.StrictMode>)
