import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { api, type BacktestSummary } from '../lib/api'
import { cn, fmtDate, pct } from '../lib/utils'

/** [x, wick top, body top, body bottom, wick bottom]: a drawing, not market data. */
const candles = [[20, 214, 226, 262, 274], [48, 200, 210, 244, 256], [76, 212, 220, 238, 260], [104, 178, 190, 232, 240], [132, 168, 176, 204, 222], [160, 180, 188, 214, 226], [188, 150, 162, 206, 212], [216, 132, 146, 178, 190],
  [244, 140, 152, 170, 196], [272, 116, 126, 164, 176], [300, 122, 134, 158, 170], [328, 88, 102, 148, 156], [356, 80, 90, 118, 138], [384, 96, 104, 126, 142], [412, 62, 74, 118, 124], [440, 44, 58, 88, 104], [468, 56, 66, 82, 98], [496, 26, 38, 76, 84]]
function Pattern() {
  return (
    <svg aria-hidden viewBox="0 0 520 300" preserveAspectRatio="xMaxYMid slice" className="hidden dark:block pointer-events-none absolute inset-y-0 right-0 h-full w-full opacity-[0.1] sm:w-3/5 lg:opacity-25 [mask-image:linear-gradient(90deg,transparent,#000_65%)]">
      {Array.from({ length: 7 }, (_, i) => <line key={`h${i}`} x1="0" x2="520" y1={i * 50} y2={i * 50} stroke="rgb(var(--mute))" strokeOpacity="0.3" strokeWidth="0.5" />)}
      {Array.from({ length: 10 }, (_, i) => <line key={`v${i}`} y1="0" y2="300" x1={i * 56 + 6} x2={i * 56 + 6} stroke="rgb(var(--mute))" strokeOpacity="0.3" strokeWidth="0.5" />)}
      {candles.map(([x, a, b, c, d], i) => {
        const color = i % 3 === 2 ? 'rgb(var(--mute))' : 'rgb(var(--brand))'
        return <g key={x} stroke={color} strokeWidth="1"><line x1={x} x2={x} y1={a} y2={d} /><rect x={x - 6} y={b} width="12" height={c - b} fill={i % 3 === 2 ? 'rgb(var(--bg))' : color} fillOpacity={i % 3 === 2 ? 1 : 0.35} /></g>
      })}
    </svg>
  )
}

/** Bright theme: sun, mountain, mist and waves, printed in the theme's own pigments. */
const crests = (y: number, w: number, shift: number) => Array.from({ length: Math.ceil(560 / w) + 1 }, (_, i) => { const x = i * w - shift; return [1, 0.68, 0.36].map(k => `M${x - (w / 2) * k} ${y}a${(w / 2) * k} ${(w / 2) * k} 0 0 1 ${w * k} 0`).join('') }).join('')
function Woodblock() {
  return (
    <svg aria-hidden viewBox="0 0 520 300" preserveAspectRatio="xMaxYMax slice" className="pointer-events-none absolute inset-y-0 right-0 h-full w-full opacity-[0.13] dark:hidden sm:w-3/5 sm:opacity-20 lg:opacity-30 xl:opacity-90 [mask-image:linear-gradient(90deg,transparent,#000_55%)]">
      <defs>
        <linearGradient id="ukiyo-peak" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1B3B5F" stopOpacity="0.85" /><stop offset="100%" stopColor="#1B3B5F" stopOpacity="0.12" /></linearGradient>
        <linearGradient id="ukiyo-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1B3B5F" stopOpacity="0.16" /><stop offset="100%" stopColor="#1B3B5F" stopOpacity="0.42" /></linearGradient>
      </defs>
      <circle className="hidden sm:block" cx="446" cy="112" r="36" fill="#C83E2B" fillOpacity="0.88" />
      <path d="M150 238C222 214 268 164 306 104l12-8 10 5 11-6 11 9c36 62 84 108 170 132v12H150z" fill="url(#ukiyo-peak)" />
      <path d="M306 104l12-8 10 5 11-6 11 9 17 27-11-5-8 12-9-13-9 17-10-16-9 11-6-12-13 9z" fill="#FAF7F0" />
      <g fill="#F6F1E6"><rect x="196" y="176" width="150" height="5" rx="2.5" /><rect x="262" y="189" width="210" height="4" rx="2" /><rect x="380" y="164" width="160" height="4" rx="2" /></g>
      <rect y="232" width="520" height="68" fill="#F4EFE6" /><rect y="232" width="520" height="68" fill="url(#ukiyo-sea)" />
      <g fill="none" stroke="#1B3B5F" strokeWidth="0.9" strokeOpacity="0.5"><path d={crests(254, 40, 0)} /><path d={crests(276, 40, 20)} /><path d={crests(298, 40, 0)} /></g>
      <path d="M0 232.5H520" stroke="#1B3B5F" strokeOpacity="0.45" />
    </svg>
  )
}

/** Figures from the user's most recent saved backtest. Nothing is shown in their place when there is none. */
function LatestRun() {
  const [run, setRun] = useState<BacktestSummary | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    api.backtests().then(r => live && setRun(r.backtests[0] ?? null)).catch(() => { if (live) { setRun(null); setFailed(true) } })
    return () => { live = false }
  }, [])
  const m = run?.metrics
  const num = (v: number | null | undefined, f: (n: number) => string, tone: (n: number) => string) => (v == null ? { text: 'n/a', cls: 'text-mute' } : { text: f(v), cls: tone(v) })
  const cells = [
    ['Win rate', num(m?.winRate, v => pct(v), v => (v >= 50 ? 'text-up' : 'text-down'))],
    ['Net return', num(m?.returnPct, v => pct(v, 2, true), v => (v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink'))],
    ['Max drawdown', num(m?.maxDrawdownPct, v => pct(-Math.abs(v)), v => (v ? 'text-down' : 'text-ink'))],
    ['Profit factor', num(m?.profitFactor, v => v.toFixed(2), v => (v >= 1 ? 'text-up' : 'text-down'))],
  ] as const
  return (
    <div className="relative border-t border-hair bg-elev/40 backdrop-blur-md">
      <dl className="grid grid-cols-2 md:grid-cols-4">
        {cells.map(([label, v], i) => (
          <div key={label} className={cn('border-hair px-4 py-3.5 sm:px-6 sm:py-5', i % 2 === 1 && 'border-l', i > 1 && 'border-t md:border-t-0', i === 2 && 'md:border-l')}>
            <dt className="eyebrow">{label}</dt>
            <dd className={cn('num mt-2.5 whitespace-nowrap text-xl font-medium leading-none sm:text-[26px]', run === undefined ? 'text-mute' : v.cls)}>{run === undefined ? <span className="skeleton inline-block h-6 w-20" /> : v.text}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-hair px-4 py-2.5 text-[11px] leading-relaxed text-mute sm:px-6">
        {run === undefined ? 'Loading your latest backtest' : failed ? 'Your saved backtests could not be loaded.' : !run ? 'No saved backtest yet. Your latest result will appear here.'
          : <>Latest backtest: <span className="text-ink">{run.strategyName ?? 'Strategy'}</span> on <span className="num text-ink">{run.exchange}:{run.symbol}</span> · <span className="num">{fmtDate(run.createdAt)}</span></>}
      </p>
    </div>
  )
}

export function Hero() {
  return (
    <section className="hero edge relative mb-8 overflow-hidden rounded-lg border border-hair">
      <div className="relative">
        <Pattern /><Woodblock />
        <div className="relative px-4 py-9 sm:px-8 sm:py-12 lg:px-10 lg:py-14">
          <p className="num text-[10px] uppercase leading-relaxed !tracking-[0.14em] text-brand sm:text-[11px]">Quantora Strategy Lab · Quantitative Terminal</p>
          <h1 className="mt-4 max-w-2xl text-3xl leading-[1.12] sm:text-5xl sm:leading-[1.08]">Backtest, Simulate & Validate Market Strategies</h1>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-mute sm:text-base">Upload rule-based trading strategies, enforce exact PDF risk parameters, and run historical NSE/BSE simulations with institutional precision.</p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <Link to="/backtest" className="btn-primary !px-6 !py-3 !font-bold">Run Backtest<ArrowRight size={16} /></Link>
            <Link to="/strategies" className="btn-ghost !border-ink/15 !bg-elev/60 !px-6 !py-3">View Strategies</Link>
          </div>
        </div>
      </div>
      <LatestRun />
    </section>
  )
}
