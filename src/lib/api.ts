import { supabase } from './supabase'

/** FastAPI backend (backend/main.py): upload, strategies, stock search, live price and backtests. */
/** On Vercel the backend is served from the same address as the site, so the built app uses relative URLs. */
export const PYTHON_API_URL = (import.meta.env.VITE_PYTHON_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:8000' : '')).replace(/\/$/, '')

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message) }
}

async function send<T>(url: string, init: RequestInit, unreachable: string): Promise<T> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } }
  const headers = new Headers(init.headers)
  if (data.session) headers.set('Authorization', `Bearer ${data.session.access_token}`)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  let res: Response
  try { res = await fetch(url, { ...init, headers }) } catch { throw new ApiError(0, 'NETWORK', unreachable) }
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? `Request failed (${res.status})`, body?.error?.details)
  return body as T
}
/** Python backend. */
const py = <T>(path: string, init: RequestInit = {}) => send<T>(`${PYTHON_API_URL}/api${path}`, init, import.meta.env.DEV ? 'Cannot reach the Python backend. Start it with: python -m uvicorn main:app --reload --port 8000' : 'Cannot reach the server. Check your connection and try again.')
/** Node API: only the "Coming Soon" pages (screener charts, analysis, paper trading) still use it. */
const node = <T>(path: string, init: RequestInit = {}) => send<T>('/api' + path, init, 'Cannot reach the API server. Is it running (npm run dev)?')
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export interface ServerRule {
  id?: string; rule_type: 'entry' | 'exit' | 'filter' | 'target' | 'stop_loss'; metric: string; period: number | null
  operator: '<' | '<=' | '>' | '>=' | '=='; value: number | null; value_unit?: string | null
  compare_metric: string | null; compare_period: number | null; original_text: string; source_page?: number | null
  confidence: number; ambiguous: boolean; ambiguity_note?: string | null; user_acknowledged?: boolean; confirmed?: boolean
}
export interface ExtractedStrategy { id: string; name: string; rules: ServerRule[] }
export interface BatchResult { confirmed: { id: string; name: string; rules: ServerRule[] }[]; failed: { id: string; name: string | null; error: string }[] }
export interface LiveStrategy {
  id: string; name: string; description: string; category: string; pdf_filename: string | null; pdf_size_bytes: number | null; page_count: number | null
  status: 'uploaded' | 'extracting' | 'needs_review' | 'confirmed' | 'failed'; extraction_error: string | null; created_at: string; updated_at: string
  rule_count: number; params: StrategyParams
}
/** Trade parameters saved with a strategy. null = the document does not define it. */
export interface StrategyParams { targetPct: number | null; stopLossPct: number | null; maxHoldingDays: number | null; conflictResolution: 'stop_first' | 'target_first' | null; exitBasis: 'close' | 'intraday' }
export interface ConfirmedStrategy { id: string; name: string; category: string; pdf_filename: string | null; rule_count: number; params: StrategyParams }
/** A document kept as it was uploaded. `strategies` is null until its trading logic has been read, which happens before its first backtest. */
export interface SavedPdf {
  id: string; title: string; filename: string; category: string; description: string; pdf_size_bytes: number | null; page_count: number | null; created_at: string; updated_at: string
  strategies: { name: string; rule_count: number; params: StrategyParams; testable: boolean }[] | null
}
export interface FileValidation { ok: boolean; kind: string; sizeBytes: number; pageCount: number | null; textChars: number; message: string | null; warnings: string[]; checks: { key: string; label: string; value: string; status: 'pass' | 'warn' | 'fail' }[] }
export interface LivePrice { symbol: string; exchange: string | null; name: string | null; currency: string | null; price: number; previousClose: number | null; change: number | null; percentChange: number | null; isMarketOpen: boolean | null; asOf: string | null; source: string; fetchedAt: string }
export interface Health { ok: boolean; database: 'supabase' | 'sqlite'; services: Record<'groq' | 'marketData' | 'deltaExchange' | 'backtestHistory', { configured: boolean }> }
export interface SymbolHit { symbol: string; name: string; exchange: string; country?: string; currency?: string; instrument_type?: string }
export interface Candle { date: string; open: number; high: number; low: number; close: number; volume: number | null }
export interface EvalRow {
  ruleId: string; index: number; original_text: string; metric: string; period: number | null; operator: string; required: number | null; actual: number | null; compareLabel: string | null
  result: 'PASS' | 'FAIL' | 'INSUFFICIENT_DATA'; calculation: string; explanation: string; explanationSource: 'ai' | 'deterministic'; dataSource: string; dataTimestamp: string | null; pointInTime: boolean
}
export interface AnalysisResult {
  reportId: string; stock: { symbol: string; exchange: string; name: string | null }; strategy: { id: string; name: string }; period: { start: string; end: string }
  summary: { compliancePct: number | null; passed: number; failed: number; insufficient: number; asOf: string; exitParameters: { type: string; metric: string; value: number | null; original_text: string }[]; notes: string[] }
  evaluations: EvalRow[]; explanationSource: string; data: { source: string; fetchedAt: string; lastCandle: string; fromCache: boolean }
}
export interface BtMetrics { totalTrades: number; winningTrades: number; losingTrades: number; breakevenTrades: number; winRate: number; lossRate: number; targetHitRate: number; stopHitRate: number; netPnl: number; avgProfit: number; avgLoss: number; maxDrawdown: number; maxDrawdownPct: number; riskReward: number | null; profitFactor: number | null; totalFees: number; returnPct: number; finalEquity: number; avgHoldDays: number; accuracy: number | null }
export interface BtTradeRow { tradeNo: number; entryDate: string; exitDate: string; entryPrice: number; exitPrice: number; targetPrice: number; stopPrice: number; quantity: number; fees: number; pnl: number; returnPct: number; outcome: string; holdDays: number; bothHitSameBar: boolean; winProbability: number | null }
export interface MlReport {
  available: boolean; reason?: string; accuracy: number | null; baselineAccuracy?: number; rocAuc?: number | null; tradeAccuracy?: number | null; tradesScored?: number
  model?: string; method?: string; trainSamples?: number; testSamples?: number; trainPeriod?: [string, string]; testPeriod?: [string, string]; topFeatures?: { name: string; importance: number }[]
}
export interface BacktestResult {
  jobId: string | null; strategy: { id: string; name: string }; source?: 'pdf' | 'strategy'; stock: { symbol: string; exchange: string; name: string | null; currency: string | null }
  params: { start: string; end: string; initialCapital: number; positionPct: number; targetPct: number; stopPct: number; maxHoldDays: number | null; commissionPct: number; slippagePct: number; ambiguousBar: 'stop' | 'target'; exitBasis: 'close' | 'intraday' }
  metrics: BtMetrics; ml: MlReport; trades: BtTradeRow[]; equity: { date: string; equity: number }[]; drawdown: { date: string; drawdown: number; drawdownPct: number }[]
  monthlyReturns: { month: string; ret: number; pnl: number }[]; prices: { date: string; close: number }[]
  warnings: string[]; usedRules: string[]; skippedRules: string[]
  data: { source: string; fetchedAt: string; firstBar: string; lastBar: string; bars: number; warmupBars: number }; disclaimer: string
}
/** Tests a confirmed strategy or a saved PDF: give `strategyId` or `pdfId`, never both. */
export interface BacktestRequest { strategyId?: string; pdfId?: string; pdfStrategy?: number; symbol: string; exchange: string; start: string; end: string; initialCapital: number; positionPct: number; targetPct: number; stopPct: number; maxHoldDays: number | null; commissionPct: number; slippagePct: number; ambiguousBar: 'stop' | 'target' }

/** One saved backtest, without its trades. */
export interface BacktestSummary { id: string; strategyId: string | null; pdfId?: string | null; strategyName: string | null; symbol: string | null; exchange: string | null; params: Partial<BacktestResult['params']>; metrics: Partial<BtMetrics>; createdAt: string }

export interface PaperPosition {
  id: string; status: 'open' | 'closed'; entry_date: string; entry_price: number; quantity: number; entry_fee: number; target_pct: number | null; stop_pct: number | null
  last_price: number; last_evaluated_at: string; exit_price: number | null; exit_at: string | null; exit_reason: string | null; exit_fee: number | null; pnl: number | null
  stocks?: { symbol: string; exchange: string; name: string | null }; strategies?: { name: string }
}

const fileForm = (file: File, fields: Record<string, string> = {}) => { const f = new FormData(); Object.entries(fields).forEach(([k, v]) => f.append(k, v)); f.append('file', file); return f }

/** Vercel rejects request bodies over 4.5 MB. Larger files go straight to the user's own storage folder and only the path is sent. */
const DIRECT_LIMIT = 4 * 1024 * 1024
async function uploadForm(file: File, fields: Record<string, string> = {}): Promise<FormData> {
  const user = file.size > DIRECT_LIMIT && supabase ? (await supabase.auth.getSession()).data.session?.user : null
  if (!user || !supabase) return fileForm(file, fields)
  const name = file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-100).replace(/^\.+/, '') || 'strategy.pdf'
  const path = `${user.id}/incoming/${crypto.randomUUID()}/${name}`
  const mime = /\.docx$/i.test(name) ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : /\.txt$/i.test(name) ? 'text/plain' : 'application/pdf'
  const { error } = await supabase.storage.from('strategy-pdfs').upload(path, file, { contentType: mime })
  if (error) throw new ApiError(502, 'STORAGE', `The file could not be uploaded. ${error.message}`)
  const f = new FormData(); Object.entries({ ...fields, storage_path: path }).forEach(([k, v]) => f.append(k, v)); return f
}

/** One request per PDF at a time, so opening the Backtesting page and pressing Run Backtest share the same reading. */
const reading = new Map<string, Promise<SavedPdf>>()

export const api = {
  health: () => py<Health>('/health'),

  // Stocks
  searchStocks: (q: string) => py<{ results: SymbolHit[]; source: string }>(`/stocks/search?q=${encodeURIComponent(q)}`),
  livePrice: (symbol: string, exchange?: string) => py<LivePrice>(`/stocks/live/${encodeURIComponent(symbol)}${exchange ? `?exchange=${encodeURIComponent(exchange)}` : ''}`),

  // Module 1: Upload Strategy
  /** A document can hold several strategies. The first one is the uploaded strategy; the others were saved as strategies of their own. */
  extract: (id: string) => py<{ rules: ServerRule[]; strategies?: ExtractedStrategy[]; pageCount: number | null; warnings: string[]; model: string }>(`/strategies/${id}/extract`, { method: 'POST' }),
  saveRules: (id: string, rules: ServerRule[], confirm: boolean) => py<{ rules: ServerRule[]; confirmed: boolean; status: LiveStrategy['status'] }>(`/strategies/${id}/rules`, json('PUT', { rules, confirm })),

  /** Confirms every strategy of a document at once. `failed` lists the ones that still need work. */
  confirmBatch: (strategies: { id: string; name?: string; description?: string; category?: string; rules?: ServerRule[] }[]) => py<BatchResult>('/strategies/confirm-batch', json('POST', { strategies })),

  // Saved PDFs: stored as they are, no extraction needed
  uploadPdf: async (file: File, meta: { title: string; description: string; category: string }) => py<SavedPdf & { validation: FileValidation }>('/pdfs/upload', { method: 'POST', body: await uploadForm(file, meta) }),
  pdfs: () => py<{ pdfs: SavedPdf[] }>('/pdfs'),
  patchPdf: (id: string, p: Partial<{ title: string; description: string; category: string }>) => py<SavedPdf>(`/pdfs/${id}`, json('PATCH', p)),
  deletePdf: (id: string) => py<{ ok: true }>(`/pdfs/${id}`, { method: 'DELETE' }),
  /** Reads the trading logic once; the server keeps it, so every later call and backtest is immediate. */
  preparePdf: (id: string) => {
    const running = reading.get(id) ?? py<SavedPdf>(`/pdfs/${id}/prepare`, { method: 'POST' }).finally(() => reading.delete(id))
    reading.set(id, running)
    return running
  },
  /** Starts the optional rule review: creates the strategy that `extract` then fills. */
  strategyFromPdf: (id: string) => py<{ strategy: LiveStrategy }>(`/pdfs/${id}/strategy`, { method: 'POST' }),

  // Module 2: My Strategies
  strategies: () => py<{ strategies: LiveStrategy[] }>('/strategies'),
  strategy: (id: string) => py<{ strategy: LiveStrategy & { extracted_rules: ServerRule[] } }>(`/strategies/${id}`),
  patchStrategy: (id: string, p: Partial<{ name: string; description: string; category: string }>) => py<{ strategy: LiveStrategy }>(`/strategies/${id}`, json('PATCH', p)),
  duplicateStrategy: (id: string) => py<{ strategy: LiveStrategy }>(`/strategies/${id}/duplicate`, { method: 'POST' }),
  deleteStrategy: (id: string) => py<{ ok: true }>(`/strategies/${id}`, { method: 'DELETE' }),

  // Module 3: Backtesting
  confirmedStrategies: () => py<{ strategies: ConfirmedStrategy[] }>('/strategies/confirmed'),
  backtests: () => py<{ backtests: BacktestSummary[] }>('/backtests'),
  backtest: (b: BacktestRequest) => py<BacktestResult>('/backtest/run', json('POST', b)),

  // Coming Soon pages (Node API)
  prices: (ex: string, sym: string, start: string, end: string) => node<{ stock: { symbol: string; exchange: string; name: string | null; currency: string | null }; candles: Candle[]; source: string; fetchedAt: string; fromCache: boolean; gaps: unknown[] }>(`/stocks/${ex}/${sym}/prices?start=${start}&end=${end}`),
  analyze: (b: { strategyId: string; symbol: string; exchange: string; start: string; end: string }) => node<AnalysisResult>('/analysis', json('POST', b)),
  paperPositions: () => node<{ positions: PaperPosition[] }>('/paper-trading'),
  runPaperTrading: (b: { strategyId: string; symbol: string; exchange: string; capital: number; positionPct: number; commissionPct: number; slippagePct: number }) => node<{ action: string; position: PaperPosition | null; stock: { symbol: string; exchange: string }; quote: { price: number | null }; signalDate: string; skippedRules: string[]; simulatedOnly: true }>('/paper-trading/run', json('POST', b)),
}
