import React, { useEffect } from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import './index.css'
import { AuthProvider, useAuth } from './context/AuthContext'
import { AppProvider } from './context/AppContext'
import AppShell from './layouts/AppShell'
import Overview from './pages/Overview'
import UploadStrategy from './pages/UploadStrategy'
import MyStrategies from './pages/MyStrategies'
import StockScreener from './pages/StockScreener'
import StockAnalysis from './pages/StockAnalysis'
import Backtesting from './pages/Backtesting'
import PerformanceAnalytics from './pages/PerformanceAnalytics'
import TradeHistory from './pages/TradeHistory'
import Reports from './pages/Reports'
import Settings from './pages/Settings'
import PaperTrading from './pages/PaperTrading'
import { AuthPage, ResetPassword, SetupRequired } from './pages/Auth'

function Gate() {
  const a = useAuth()
  const signedOut = a.configured && !a.loading && !a.session
  // signing in always starts on Upload Strategy, whatever page was open before; other hashes belong to Supabase's email links
  useEffect(() => { if (signedOut && window.location.hash.startsWith('#/')) window.history.replaceState(null, '', '#/upload') }, [signedOut])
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
            <Route path="overview" element={<Overview />} />
            <Route path="upload" element={<UploadStrategy />} />
            <Route path="strategies" element={<MyStrategies />} />
            <Route path="stocks" element={<StockScreener />} />
            <Route path="analysis" element={<StockAnalysis />} />
            <Route path="backtest" element={<Backtesting />} />
            <Route path="paper-trading" element={<PaperTrading />} />
            <Route path="analytics" element={<PerformanceAnalytics />} />
            <Route path="trades" element={<TradeHistory />} />
            <Route path="reports" element={<Reports />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/upload" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </AppProvider>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><AuthProvider><Gate /></AuthProvider></React.StrictMode>)
