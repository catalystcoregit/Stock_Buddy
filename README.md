# Quantora - Stock Strategy Analysis & Backtesting

Vite + React + TypeScript frontend, Express + TypeScript API (`server/`), Supabase (Auth, Postgres, private Storage),
local Python Catalyst Core (PDF extraction and deterministic analysis), Yahoo Finance (NSE/BSE prices for search, quotes and backtests),
Twelve Data (only the "Coming Soon" pages served by the Node API).

## Setup
1. `npm install`
2. Supabase: create a project, then run every SQL file in `supabase/migrations/` in filename order in the SQL editor
   (or `supabase db push`). Under Authentication > URL Configuration set Site URL to `http://localhost:3000`
   and add it to Redirect URLs (needed for email confirmation and password reset).
3. Fill `.env.local` (see `.env.example`):
   | Variable | Where it comes from | Exposed to browser? |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase > Project Settings > API | yes |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key or new `sb_publishable_...` key | yes |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role key or new `sb_secret_...` key | **never** (server only) |
   | `PYTHON_EXECUTABLE` | Python 3.11+ executable; use an absolute path if it is not on PATH | never |
| `CATALYST_MODEL` | pretrained local model; default `Qwen/Qwen2.5-1.5B-Instruct` | never |
| `CATALYST_CORE_TOKEN` | shared random secret, at least 32 characters, configured on both the Node API and Python service | never |
   | `STOCK_API_KEY` | twelvedata.com | never |
   | `STOCK_API_PROVIDER`, `STOCK_API_BASE_URL` | defaults `twelvedata`, `https://api.twelvedata.com` | never |
   | `STOCK_API_RATE_PER_MIN` (optional) | your plan's per-minute credit limit (free = 8) | never |
4. Install Python dependencies with `python -m pip install -r catalyst_core/requirements.txt`.
5. Set `PYTHON_EXECUTABLE` in `.env.local` if Python is not on PATH. `npm run dev` starts the web app, Node API, and Python Catalyst Core service.
6. Web: http://localhost:3000, Node API: :8787, Python API: :8789.
7. Run `python -m pytest tests_py -q` and `python -m catalyst_core.evaluate`.

Vercel deployments need `CATALYST_CORE_URL` pointed at a separately deployed Python Catalyst Core service and the same `CATALYST_CORE_TOKEN` configured on both services; the local Python process is started by `npm run dev` only.

## Python backend (Upload, My Strategies, Backtesting)

`backend/` is a FastAPI service on port 8000 that serves the Upload, My Strategies and Backtesting pages. The Node API on
port 8787 now only serves the "Coming Soon" pages. `backtest_service/` is an earlier prototype that also uses port 8000: do not run both.

First time, in PowerShell from the project folder:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
notepad .env
```

Every time, in two terminals:

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
```

```powershell
npm run dev
```

Open http://localhost:3000/#/upload. API reference: http://127.0.0.1:8000/docs. Tests, from `backend/` after `pip install -r requirements-dev.txt`: `.\.venv\Scripts\python.exe -m pytest tests -q`.

- Empty slots in `backend/.env` fall back to `.env.local`, so keys that are already there do not need to be pasted twice.
- `SUPABASE_KEY` is the **service_role** (or `sb_secret_...`) key. It stays on the server. Requests still run as the signed-in user, so Row Level Security applies.
- The browser reads its own `NEXT_PUBLIC_SUPABASE_*` values from `.env.local`. Set both sides or neither. With neither, everything is kept in
  `backend/data/quantora.db` and there is no login (development only).
- NSE/BSE prices come from Yahoo Finance through `yfinance`, with no key. `RELIANCE` on the NSE is `RELIANCE.NS`, on the BSE `RELIANCE.BO`. The data is unofficial,
  can be delayed, is adjusted for splits but not dividends, and Yahoo can rate-limit requests. Common stocks are listed in `backend/services/symbols.py`; other searches ask Yahoo.
- Run `supabase/migrations/20261226000000_quantora_backend.sql` in the Supabase SQL editor to allow the Momentum and Mean Reversion categories and `.docx`/`.txt` uploads.
- Run `supabase/migrations/20270102000000_saved_pdfs.sql` for Saved PDFs and direct backtests (`/api/pdfs`, and `pdfId` on `/api/backtest/run`). Apply it before deploying the code that uses it.
- Run `supabase/migrations/20270101000000_phase1_hardening.sql` to close two helper functions to API callers and tie paper positions to the owner's own strategies.
- Check that one account cannot reach another's data with `supabase/tests/run_isolation.sh`. It starts a temporary local Postgres and never touches a real project.

## Deployment (Vercel)

One Vercel project serves everything from one address, as described in `vercel.json` (Vercel Services, in beta): the Vite site at `/` and the
FastAPI backend (`backend/`) at `/api`. Import the repository, leave the build settings as detected, and set these environment variables:

| Variable | Used by |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | site (at build time) and backend |
| `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_KEY`) | backend only, secret |
| `GROQ_API_KEY` | backend only, secret |

- Do not set `VITE_PYTHON_API_URL` or `NEXT_PUBLIC_APP_URL` on Vercel: the site and backend share an address.
- Supabase > Authentication > URL Configuration: set Site URL to the Vercel address and add it to Redirect URLs.
- Vercel limits a Python function to 500 MB, so Linux installs `xgboost-cpu`. Test packages are in `backend/requirements-dev.txt`.
- Vercel limits a request to 4.5 MB, so larger files go from the browser to the user's own Supabase Storage folder first.
- The backend accepts cross-origin calls only from the production address on Vercel and from localhost in development. Set `CORS_ORIGINS` (comma separated) if the address changes.
- Security headers, including the Content Security Policy, are in `vercel.json`. A new outside service needs its address added there.
- The Node API (`server/`) is not deployed, so the "Coming Soon" pages have no data on the live site.

## Architecture / security
- Browser only holds the Supabase URL + anon key. All other keys live in the API process.
- The API verifies the user's JWT and then queries Postgres/Storage **as that user**, so Row Level Security is enforced.
  The service-role client is used only for the shared `stocks` / `stock_prices` cache.
- PDFs live in the private `strategy-pdfs` bucket under `<user_id>/<strategy_id>/`; storage policies match the folder to `auth.uid()`.

## How results are produced
- The local pretrained Qwen model turns PDF text into structured candidate rules; the Python API validates them and the existing UI requires review and confirmation before execution.
  Ambiguous/unsupported rules must be reviewed before they can be confirmed. The original PDF quote is immutable.
- Analysis and backtests use **deterministic code** (`server/engine/`). AI explanations are rejected if they contain a number
  not present in the computed facts; the code-generated explanation is used instead.
- Backtest: daily bars, signal at close -> fill at next open, one long position at a time, commission + slippage per side,
  gap-aware exits, a candle touching both target and stop resolves to the stop by default (configurable).
- Position size is never typed in: `min(100, risk per trade / stop-loss * 100)` percent of the account, with 1% risk by default (`src/lib/risk.ts`, repeated in `backend/services/risk.py`).
- Trading style sets the holding limit: Intraday closes on the entry day (approximated with daily candles), Swing after 10 trading days, Positional after 60. A period stated in the document is used exactly until the user picks a style.
- The document's target, stop-loss and same-candle rule are locked until one backtest of that strategy completes. Edited values are then sent with `useCustomOverrides: true`; without it, a saved PDF's own values win.
- Paper trading: the Paper Trading page evaluates confirmed rules against the latest daily indicator values and a Twelve Data quote, then stores virtual positions in Supabase. It never submits broker orders.

## Known limitations
- Twelve Data fundamentals (`/statistics`) are a *current snapshot*, not point-in-time, so they are used in analysis (flagged) but never in backtests.
- Indian exchanges (NSE/BSE) and fundamentals depend on your Twelve Data plan. Use `npm run check:integrations` to see what your key can access.
- The Overview, Screener, Analysis, Paper Trading, Performance Analytics, Trade History and Reports prototypes open only under `npm run dev`. The production build shows a "Coming soon" page in their place.
- Backtests use daily candles, so intraday strategies and "within the prior N sessions" rules cannot be tested yet.
- Image-only pages use RapidOCR when installed, then PyMuPDF's Tesseract OCR fallback. OCR depends on the service host having the required OCR packages and language data.
- The standalone Qwen baseline scored 0.143 micro-F1 on the two demo PDFs. The local pattern parser scored 1.00 on those same two PDFs, but that tiny, familiar smoke set is not evidence of production accuracy. No custom model has been trained; add many independently reviewed PDFs before making accuracy claims or using an 80/20 train/test split.
- Paper-trading evaluation is user-triggered, and Twelve Data quotes may be delayed by the user's plan.
