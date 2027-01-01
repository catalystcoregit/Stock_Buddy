"""Quantora Strategy Lab API.   python -m uvicorn main:app --reload --port 8000"""
from __future__ import annotations

import logging
import os
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from functools import lru_cache
from typing import Annotated, Any, Literal, Optional

from fastapi import Depends, FastAPI, File, Form, Header, Path, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from config import ApiError, get_settings
from database import Repository, SqliteRepository, SupabaseRepository, safe_name, source_name, verify_user
from models import BacktestRequest, Category, ConfirmBatch, ConfirmItem, PdfPatch, Rule, SaveRules, StrategyPatch, clean_text
from services.backtest_engine import Params, build_signals, run_backtest, to_bars
from services.direct_pdf import compile_strategies, custom_exits, has_testable_entry, is_current, reading_notes
from services.documents import MAX_BYTES, MIME, parse_document, tagged_pages, validation_report
from services.groq_extractor import Strategy, extract_strategies
from services.ml_model import score_trades
from services.risk import STYLES, holding_notes, position_size
from services.rules import confirmation_problems, normalize_all, share_stochastic_lookback, strategy_params
from services.yahoo_client import PROVIDER, YahooFinanceClient

log = logging.getLogger("quantora")
app = FastAPI(title="Quantora Strategy Lab API", version="1.0.0")

WARMUP_DAYS = 380        # calendar days, a little over 250 trading days: enough for a 200-day average on day one
ML_HISTORY_DAYS = 1100   # about three more years, used only to train the ML model


# ---------------------------------------------------------------- errors and CORS
def _error(status: int, code: str, message: str, details: Any = None) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message, "details": details}}, status_code=status)


@app.exception_handler(ApiError)
def _api_error(_: Request, exc: ApiError) -> JSONResponse:
    return _error(exc.status, exc.code, exc.message, exc.details)


@app.exception_handler(HTTPException)
def _http_error(_: Request, exc: HTTPException) -> JSONResponse:
    return _error(exc.status_code, "HTTP_ERROR", str(exc.detail))


@app.exception_handler(RequestValidationError)
def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    first = exc.errors()[0]
    field = ".".join(str(p) for p in first["loc"] if p not in ("body", "query", "path"))
    message = first["msg"].removeprefix("Value error, ")
    return _error(400, "VALIDATION", f"{field}: {message}" if field else message)


@app.middleware("http")
async def _catch_all(request: Request, call_next: Any) -> Any:
    try:  # inside the CORS layer, so the browser can read the error
        response = await call_next(request)
    except Exception:
        log.exception("Unhandled error on %s %s", request.method, request.url.path)
        response = _error(500, "INTERNAL", "Something went wrong on the server. Please try again.")
    response.headers["Cache-Control"] = "no-store"  # answers hold one user's data
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


app.add_middleware(CORSMiddleware, allow_origins=list(get_settings().cors_origins), allow_methods=["*"], allow_headers=["Authorization", "Content-Type"])


# ---------------------------------------------------------------- dependencies
def get_repo(authorization: Annotated[Optional[str], Header()] = None) -> Repository:
    settings = get_settings()
    if not settings.use_supabase:
        if os.environ.get("VERCEL"):  # local storage has no accounts, so it must never serve the public site
            raise ApiError(503, "NOT_CONFIGURED", "The site is not set up correctly. Please try again later.")
        return SqliteRepository(settings.data_dir)
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise ApiError(401, "UNAUTHENTICATED", "Sign in to continue.")
    return SupabaseRepository(settings, verify_user(settings, token.strip()), token.strip())


@lru_cache(maxsize=1)
def get_market() -> YahooFinanceClient:
    return YahooFinanceClient()


Repo = Annotated[Repository, Depends(get_repo)]
Market = Annotated[YahooFinanceClient, Depends(get_market)]


def _strategy(repo: Repository, sid: str) -> dict[str, Any]:
    try:
        uuid.UUID(sid)
    except ValueError as exc:
        raise ApiError(400, "BAD_ID", "Invalid strategy id.") from exc
    found = repo.get_strategy(sid)
    if not found:
        raise ApiError(404, "NOT_FOUND", "Strategy not found.")
    return found


def _rules(row: dict[str, Any]) -> list[Rule]:
    """Saved rules. A rule written by an older version with an unknown metric is treated as unsupported."""
    out = []
    for r in row.get("extracted_rules") or []:
        try:
            out.append(share_stochastic_lookback(Rule.model_validate(r)))
        except ValueError:
            out.append(Rule(rule_type=r["rule_type"], metric="unsupported", original_text=r.get("original_text") or "(unknown rule)", ambiguous=True))
    return out


def _summary(row: dict[str, Any]) -> dict[str, Any]:
    rules = _rules(row)
    return {**{k: v for k, v in row.items() if k != "extracted_rules"}, "rule_count": len(rules), "params": strategy_params(rules)}


def _incoming(repo: Repository, file: Optional[UploadFile], storage_path: Optional[str]) -> tuple[str, bytes]:
    """The uploaded file as (name, content): sent in the request, or, when it is too large for the host's request limit,
    already placed by the browser in the user's own storage folder as <user_id>/incoming/<uuid>/<file>. That copy is removed after reading."""
    if file is not None:
        return file.filename or "", file.file.read(MAX_BYTES + 1)
    if not storage_path:
        raise ApiError(400, "VALIDATION", "Choose a file to upload.")
    if not re.fullmatch(re.escape(repo.user_id) + r"/incoming/[0-9a-f-]{36}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}", storage_path):
        raise ApiError(400, "BAD_PATH", "Invalid file path.")
    data = repo.get_file(storage_path)
    try:
        repo.delete_file(storage_path)
    except ApiError as exc:
        log.warning("Could not remove a temporary upload: %s", exc.message)
    return storage_path.rsplit("/", 1)[-1], data


# ---------------------------------------------------------------- health
@app.get("/api/health")
def health() -> dict[str, Any]:
    s = get_settings()
    return {"ok": True, "database": "supabase" if s.use_supabase else "sqlite", "services": {
        "groq": {"configured": bool(s.groq_key), "model": s.groq_model},
        "marketData": {"configured": True, "provider": PROVIDER},
        "deltaExchange": {"configured": bool(s.delta_key and s.delta_secret)},
        "backtestHistory": {"configured": not s.use_supabase or bool(s.supabase_service_key)},
    }}


@app.get("/api/health/market")
def market_health(market: Market) -> dict[str, Any]:
    """Whether this server can reach Yahoo Finance: one fixed stock, no input, answers cached by the client."""
    today = date.today()
    checks: dict[str, Any] = {
        "quote": lambda: market.live("TCS", "NSE")["asOf"],
        "history": lambda: len(market.daily("TCS", "NSE", today - timedelta(days=365), today)[0]),
        "search": lambda: len(market.search("ceat")),
    }
    result = {}
    for name, check in checks.items():
        try:
            result[name] = {"ok": True, "detail": check()}
        except ApiError as exc:
            result[name] = {"ok": False, "detail": exc.code}
    return {"ok": all(r["ok"] for r in result.values()), "provider": PROVIDER, "checks": result}


# ---------------------------------------------------------------- module 1: upload and extract
@app.post("/api/strategies/validate")
def validate_file(repo: Repo, file: Annotated[Optional[UploadFile], File()] = None, storage_path: Annotated[Optional[str], Form(max_length=300)] = None) -> dict[str, Any]:
    """Real checks for the "PDF validation" card. Stores nothing."""
    return validation_report(parse_document(*_incoming(repo, file, storage_path)))


@app.post("/api/strategies", status_code=201)
def upload_strategy(repo: Repo, name: Annotated[str, Form(max_length=160)], file: Annotated[Optional[UploadFile], File()] = None,
                    storage_path: Annotated[Optional[str], Form(max_length=300)] = None,
                    category: Annotated[Category, Form()] = "Hybrid", description: Annotated[str, Form(max_length=2000)] = "") -> dict[str, Any]:
    name, description = clean_text(name), clean_text(description)
    if not name.strip():
        raise ApiError(400, "VALIDATION", "Give the strategy a name.")
    filename, data = _incoming(repo, file, storage_path)
    doc = parse_document(filename, data)
    if doc.problem:
        raise doc.problem
    row = repo.create_strategy({"name": name.strip(), "description": description.strip(), "category": category, "pdf_filename": filename[-200:],
                                "pdf_size_bytes": len(data), "page_count": doc.page_count, "status": "uploaded"})
    path = f"{repo.user_id}/{row['id']}/{safe_name(filename)}"
    try:
        repo.put_file(path, data, MIME[doc.kind])
        row = repo.update_strategy(row["id"], {"pdf_path": path}) or row
    except ApiError:
        repo.delete_strategy(row["id"])
        raise
    return {"strategy": _summary(row), "validation": validation_report(doc)}


def _save_found(repo: Repository, row: dict[str, Any], found: list[Strategy], meta: dict[str, Any]) -> list[dict[str, Any]]:
    """The first strategy goes on the uploaded row. Any further strategies in the same document become rows of their own that share the file."""
    if len(found) > 1:
        found = [s for s in found if s.name == row["name"]] or found  # re-reading one of them must not add the others again
    several = len(found) > 1
    added: list[str] = []
    out = []
    try:
        for s in found[1:]:
            shared = {k: row.get(k) for k in ("description", "category", "pdf_path", "pdf_filename", "pdf_size_bytes")}
            new = repo.create_strategy({**shared, **meta, "name": s.name})
            added.append(new["id"])
            out.append({"id": new["id"], "name": s.name, "rules": repo.replace_rules(new["id"], s.rules, confirmed=False)})
        name = found[0].name if several else row["name"]
        first = {"id": row["id"], "name": name, "rules": repo.replace_rules(row["id"], found[0].rules, confirmed=False)}
        repo.update_strategy(row["id"], {**meta, "name": name})
    except Exception:
        for sid in added:
            repo.delete_strategy(sid)
        raise
    return [first, *out]


@app.post("/api/strategies/{sid}/extract")
def extract(repo: Repo, sid: str) -> dict[str, Any]:
    row = _strategy(repo, sid)
    if not row.get("pdf_path"):
        raise ApiError(400, "NO_FILE", "This strategy has no stored file.")
    settings = get_settings()
    repo.update_strategy(sid, {"status": "extracting", "extraction_error": None})
    try:
        doc = parse_document(row["pdf_path"].rsplit("/", 1)[-1], repo.get_file(row["pdf_path"]))
        if doc.problem:
            raise doc.problem
        found, warnings = extract_strategies(tagged_pages(doc), settings)
        meta = {"status": "needs_review", "page_count": doc.page_count, "extraction_model": settings.groq_model}
        strategies = _save_found(repo, row, found, meta)
    except Exception as exc:
        message = exc.message if isinstance(exc, ApiError) else "Extraction failed."
        repo.update_strategy(sid, {"status": "failed", "extraction_error": message})
        raise
    return {"rules": strategies[0]["rules"], "strategies": strategies, "pageCount": doc.page_count, "warnings": doc.warnings + warnings, "model": settings.groq_model, "validation": validation_report(doc)}


def _save_rules(repo: Repository, row: dict[str, Any], rules: list[Rule], confirm: bool, details: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    quotes = {r["id"]: r for r in row["extracted_rules"]}
    for rule in rules:  # the quote from the document can never be rewritten by the browser
        if rule.id in quotes:
            rule.original_text, rule.source_page = quotes[rule.id]["original_text"], quotes[rule.id]["source_page"]
    rules = normalize_all(rules)
    if confirm and (problems := confirmation_problems(rules)):
        raise ApiError(422, "NEEDS_REVIEW", problems[0], {"problems": problems})
    saved = repo.replace_rules(row["id"], rules, confirm)
    flagged = not rules or any(r.ambiguous and not r.user_acknowledged for r in rules)
    # "uploaded" is shown as "Draft": nothing left to review, but not confirmed either
    status = "confirmed" if confirm else "needs_review" if flagged else "uploaded"
    repo.update_strategy(row["id"], {**(details or {}), "status": status, "extraction_error": None})
    return {"rules": saved, "confirmed": confirm, "status": status}


@app.put("/api/strategies/{sid}/rules")
def save_rules(repo: Repo, sid: str, body: SaveRules) -> dict[str, Any]:
    return _save_rules(repo, _strategy(repo, sid), body.rules, body.confirm)


@app.post("/api/strategies/confirm-batch")
def confirm_batch(repo: Repo, body: ConfirmBatch) -> dict[str, Any]:
    """Confirms every strategy of a document in one call. Each one is checked and saved on its own, so one that
    still needs work is reported in `failed` and never holds back the others."""
    items = list({item.id: item for item in body.strategies}.values())

    def confirm(item: ConfirmItem) -> dict[str, Any]:
        try:
            row = _strategy(repo, item.id)
            rules = item.rules if item.rules is not None else _rules(row)
            details = item.model_dump(include={"name", "description", "category"}, exclude_none=True)
            return {"id": item.id, "name": item.name or row["name"], **_save_rules(repo, row, rules, True, details)}
        except ApiError as exc:
            if exc.status == 401:
                raise
            return {"id": item.id, "name": item.name, "error": exc.message}

    with ThreadPoolExecutor(max_workers=5) as pool:
        done = list(pool.map(confirm, items))
    return {"confirmed": [d for d in done if "error" not in d], "failed": [d for d in done if "error" in d]}


# ---------------------------------------------------------------- module 2: my strategies
SORTS: dict[str, tuple[str, bool]] = {"modified": ("updated_at", True), "newest": ("created_at", True), "oldest": ("created_at", False), "name": ("name", False)}


@app.get("/api/strategies")
def list_strategies(repo: Repo, search: Annotated[str, Query(max_length=160)] = "", status: Literal["all", "confirmed", "needs_review", "draft", "failed"] = "all",
                    category: Optional[Category] = None, sort: Literal["modified", "newest", "oldest", "name"] = "modified") -> dict[str, Any]:
    wanted = {"draft": ("uploaded", "extracting")}.get(status, (status,))
    rows = [r for r in repo.list_strategies()
            if (status == "all" or r["status"] in wanted) and (category is None or r["category"] == category)
            and search.strip().lower() in f"{r['name']} {r.get('pdf_filename') or ''}".lower()]
    key, descending = SORTS[sort]
    rows.sort(key=lambda r: str(r[key]).lower(), reverse=descending)
    return {"strategies": [_summary(r) for r in rows]}


@app.get("/api/strategies/confirmed")
def confirmed_strategies(repo: Repo) -> dict[str, Any]:
    """The only source of the Backtesting dropdown. `params` auto-fills target, stop-loss, holding period and conflict rule."""
    rows = [_summary(r) for r in repo.list_strategies() if r["status"] == "confirmed"]
    return {"strategies": [{k: r[k] for k in ("id", "name", "category", "pdf_filename", "rule_count", "params")} for r in rows]}


@app.get("/api/strategies/{sid}")
def get_strategy(repo: Repo, sid: str) -> dict[str, Any]:
    row = _strategy(repo, sid)
    return {"strategy": {**_summary(row), "extracted_rules": row["extracted_rules"]}}


@app.patch("/api/strategies/{sid}")
def patch_strategy(repo: Repo, sid: str, body: StrategyPatch) -> dict[str, Any]:
    row = _strategy(repo, sid)
    patch = body.model_dump(exclude_none=True)
    return {"strategy": _summary((repo.update_strategy(sid, patch) if patch else row) or row)}


@app.post("/api/strategies/{sid}/duplicate", status_code=201)
def duplicate_strategy(repo: Repo, sid: str) -> dict[str, Any]:
    row = _strategy(repo, sid)
    status = row["status"] if row["status"] in ("confirmed", "needs_review") else "uploaded"
    keep = ("description", "category", "pdf_path", "pdf_filename", "pdf_size_bytes", "page_count", "extraction_model")
    copy = repo.create_strategy({**{k: row.get(k) for k in keep}, "name": f"{row['name'][:153]} (copy)", "status": status})
    try:
        repo.replace_rules(copy["id"], _rules(row), status == "confirmed")
    except Exception:
        repo.delete_strategy(copy["id"])
        raise
    return {"strategy": _summary(_strategy(repo, copy["id"]))}


@app.delete("/api/strategies/{sid}")
def delete_strategy(repo: Repo, sid: str) -> dict[str, bool]:
    row = _strategy(repo, sid)
    repo.delete_strategy(sid)
    if row.get("pdf_path"):
        try:
            repo.delete_file(row["pdf_path"])
        except ApiError as exc:  # the strategy is gone; an orphaned file is not worth failing for
            log.warning("Could not remove the stored file of %s: %s", sid, exc.message)
    return {"ok": True}


# ---------------------------------------------------------------- saved PDFs: stored as they are, backtested directly
def _saved_pdf(repo: Repository, pid: str) -> dict[str, Any]:
    try:
        uuid.UUID(pid)
    except ValueError as exc:
        raise ApiError(400, "BAD_ID", "Invalid PDF id.") from exc
    found = repo.get_pdf(pid)
    if not found:
        raise ApiError(404, "NOT_FOUND", "Saved PDF not found.")
    return found


def _pdf_view(row: dict[str, Any]) -> dict[str, Any]:
    """`strategies` is null until the PDF has been read for its first backtest."""
    compiled = row.get("compiled")
    strategies = None
    if is_current(compiled):
        read = [(s["name"], _rules({"extracted_rules": s["rules"]})) for s in compiled["strategies"]]
        strategies = [{"name": name, "rule_count": len(rules), "params": strategy_params(rules), "testable": has_testable_entry(rules)} for name, rules in read]
    return {**{k: row.get(k) for k in ("id", "title", "filename", "category", "description", "storage_path", "pdf_size_bytes", "page_count", "created_at", "updated_at")}, "strategies": strategies}


def _pdf_file(repo: Repository, row: dict[str, Any]) -> bytes:
    if not row.get("storage_path"):
        raise ApiError(400, "NO_FILE", "This PDF has no stored file.")
    return repo.get_file(row["storage_path"])


def _compiled(repo: Repository, row: dict[str, Any]) -> dict[str, Any]:
    """The trading logic of a saved PDF: the stored copy, or read from the file in storage now and then stored."""
    if is_current(row.get("compiled")):
        return row["compiled"]
    settings = get_settings()
    doc = parse_document(row["filename"], _pdf_file(repo, row))
    if doc.problem:
        raise doc.problem
    found, warnings = extract_strategies(tagged_pages(doc), settings)
    compiled = compile_strategies(found, doc.warnings + warnings, settings, row["title"])
    try:
        repo.update_pdf(row["id"], {"compiled": compiled})
    except ApiError as exc:  # it only has to be read again next time
        log.warning("Compiled PDF not stored: %s", exc.message)
    return compiled


@app.post("/api/pdfs/upload", status_code=201)
def upload_pdf(repo: Repo, file: Annotated[Optional[UploadFile], File()] = None, storage_path: Annotated[Optional[str], Form(max_length=300)] = None,
               title: Annotated[str, Form(max_length=160)] = "", category: Annotated[Category, Form()] = "Hybrid",
               description: Annotated[str, Form(max_length=2000)] = "") -> dict[str, Any]:
    """Checks the document and saves it straight away. Nothing is extracted here."""
    filename, data = _incoming(repo, file, storage_path)
    filename = clean_text(filename)[-200:]
    doc = parse_document(filename, data)
    if doc.problem:
        raise ApiError(doc.problem.status, doc.problem.code, doc.problem.message, {"validation": validation_report(doc)})
    title = clean_text(title).strip() or re.sub(r"[-_\s]+", " ", filename.rsplit(".", 1)[0]).strip()[:160] or "Untitled PDF"
    row = repo.create_pdf({"title": title, "category": category, "description": clean_text(description).strip(), "filename": filename, "pdf_size_bytes": len(data),
                           "page_count": doc.page_count})
    path = f"{repo.user_id}/{row['id']}/{safe_name(filename)}"
    try:
        repo.put_file(path, data, MIME[doc.kind])
        row = repo.update_pdf(row["id"], {"storage_path": path}) or row
    except ApiError:
        repo.delete_pdf(row["id"])
        raise
    return {**_pdf_view(row), "validation": validation_report(doc)}


@app.get("/api/pdfs")
def list_pdfs(repo: Repo) -> dict[str, Any]:
    return {"pdfs": [_pdf_view(r) for r in repo.list_pdfs()]}


@app.patch("/api/pdfs/{pid}")
def patch_pdf(repo: Repo, pid: str, body: PdfPatch) -> dict[str, Any]:
    row, patch = _saved_pdf(repo, pid), body.model_dump(exclude_none=True)
    return _pdf_view((repo.update_pdf(pid, patch) if patch else row) or row)


@app.delete("/api/pdfs/{pid}")
def delete_pdf(repo: Repo, pid: str) -> dict[str, bool]:
    row = _saved_pdf(repo, pid)
    repo.delete_pdf(pid)
    if row.get("storage_path"):
        try:
            repo.delete_file(row["storage_path"])
        except ApiError as exc:
            log.warning("Could not remove the stored file of PDF %s: %s", pid, exc.message)
    return {"ok": True}


@app.post("/api/pdfs/{pid}/prepare")
def prepare_pdf(repo: Repo, pid: str) -> dict[str, Any]:
    """Reads the trading logic ahead of the first backtest. Running a backtest does the same when this was not called."""
    row = _saved_pdf(repo, pid)
    return _pdf_view({**row, "compiled": _compiled(repo, row)})


@app.post("/api/pdfs/{pid}/strategy", status_code=201)
def strategy_from_pdf(repo: Repo, pid: str) -> dict[str, Any]:
    """Starts the optional review: a new strategy with its own copy of the file, ready for /api/strategies/{id}/extract."""
    pdf = _saved_pdf(repo, pid)
    data = _pdf_file(repo, pdf)
    row = repo.create_strategy({"name": pdf["title"], "description": pdf["description"], "category": pdf["category"], "pdf_filename": pdf["filename"],
                                "pdf_size_bytes": pdf["pdf_size_bytes"], "page_count": pdf["page_count"], "status": "uploaded"})
    path = f"{repo.user_id}/{row['id']}/{safe_name(pdf['filename'])}"
    try:
        repo.put_file(path, data, MIME[pdf["filename"].rsplit(".", 1)[-1].lower()])
        row = repo.update_strategy(row["id"], {"pdf_path": path}) or row
    except ApiError:
        repo.delete_strategy(row["id"])
        raise
    return {"strategy": _summary(row)}


# ---------------------------------------------------------------- stocks
Symbol = Annotated[str, Path(pattern=r"^[A-Za-z0-9.&_-]{1,30}$")]


@app.get("/api/stocks/search")
def search_stocks(_: Repo, market: Market, q: Annotated[str, Query(max_length=40)] = "") -> dict[str, Any]:
    return {"results": market.search(q.strip()) if q.strip() else [], "source": PROVIDER}


@app.get("/api/stocks/live/{symbol}")
def live_price(_: Repo, market: Market, symbol: Symbol, exchange: Annotated[Optional[str], Query(pattern=r"^[A-Za-z0-9 ._-]{1,30}$")] = None) -> dict[str, Any]:
    return market.live(symbol.upper(), exchange)


# ---------------------------------------------------------------- module 3: backtesting
@app.post("/api/backtest/run")
@app.post("/api/backtests")
def create_backtest(repo: Repo, market: Market, req: BacktestRequest) -> dict[str, Any]:
    """Tests a confirmed strategy (`strategyId`) or a saved PDF (`pdfId`)."""
    warnings: list[str] = []
    target, stop, hold, conflict = req.target_pct, req.stop_pct, req.max_hold_days, req.ambiguous_bar
    part: Optional[str] = None  # the strategy's name, when a PDF holds several
    if req.pdf_id:
        row = _saved_pdf(repo, req.pdf_id)
        compiled = _compiled(repo, row)
        found = compiled["strategies"]
        index = req.pdf_strategy if req.pdf_strategy is not None else next((i for i, s in enumerate(found) if has_testable_entry(_rules({"extracted_rules": s["rules"]}))), 0)
        if index >= len(found):
            raise ApiError(400, "BAD_STRATEGY", "This PDF does not hold that many strategies. Choose the strategy again.")
        chosen = found[index]
        rules = _rules({"extracted_rules": chosen["rules"]})
        if not has_testable_entry(rules):
            raise ApiError(422, "NOT_TESTABLE", f"None of the entry rules of “{chosen['name']}” can be tested on daily prices. Use Extract Rules to see how the PDF was read and to correct it.")
        saved = strategy_params(rules)
        # The form may not know the document's values yet, so whatever the PDF states wins over the form, unless the user edited it on purpose.
        stated = ("target" if saved["conflictResolution"] == "target_first" else "stop") if saved["conflictResolution"] else None
        pairs = ((saved["targetPct"], target), (saved["stopLossPct"], stop), (stated, conflict))
        target, stop, conflict = ((form, own)[form is None] if req.use_custom_overrides else (own, form)[own is None] for own, form in pairs)
        hold = saved["maxHoldingDays"] or hold
        if len(found) > 1:
            part = chosen["name"]
            warnings.append(f"This PDF holds {len(found)} strategies. This backtest tests only “{part}”.")
        warnings += compiled.get("warnings") or []
    else:
        row = _strategy(repo, req.strategy_id or "")
        if row["status"] != "confirmed":
            raise ApiError(409, "NOT_CONFIRMED", "Confirm this strategy's rules before backtesting it.")
        rules = _rules(row)
        saved = strategy_params(rules)
        target, stop, hold = (form if form is not None else own for own, form in ((saved["targetPct"], target), (saved["stopLossPct"], stop), (saved["maxHoldingDays"], hold)))
    if target is None or stop is None:
        raise ApiError(400, "MISSING_EXITS", "Enter a target and a stop-loss. This strategy does not define them.")
    if req.trading_style:  # picked on the page, where the document's own period is only the starting point
        hold = req.max_hold_days or STYLES[req.trading_style][1]
        warnings += holding_notes(req.trading_style, hold, saved["maxHoldingDays"])
    if req.pdf_id:
        warnings += reading_notes(rules, saved, target, stop, hold)
    changed = custom_exits(saved, target, stop, conflict)
    if changed:
        warnings.insert(0, f"Customized run, not the strategy as the document states it: {', '.join(changed)}. Values tuned on past prices often do worse on new ones, so check them on another period.")
    position = position_size(req.risk_per_trade_pct, stop) if req.risk_per_trade_pct else req.position_pct
    end = min(req.end, date.today())
    p = Params(
        start=req.start.isoformat(), end=end.isoformat(), initial_capital=req.initial_capital, position_pct=position, target_pct=target, stop_pct=stop,
        max_hold=hold or None, commission_pct=req.commission_pct, slippage_pct=req.slippage_pct,
        ambiguous_bar=conflict or ("target" if saved["conflictResolution"] == "target_first" else "stop"), exit_basis=saved["exitBasis"],
        same_day=req.trading_style == "intraday",
    )
    symbol = req.symbol.upper()
    df, info = market.daily(symbol, req.exchange, req.start - timedelta(days=WARMUP_DAYS + ML_HISTORY_DAYS), end)
    inside = df[df["date"] >= p.start]
    if len(inside) < 2:
        raise ApiError(404, "NO_DATA", f"There is not enough price history for {req.exchange}:{symbol} in this period.")

    signals = build_signals(df, rules)
    result = run_backtest(df, signals, p)
    ml = score_trades(df, to_bars(df, signals), signals, p, result["trades"])
    for t in result["trades"]:
        del t["signalIndex"]

    before = len(df) - len(inside)
    longest = max([x or 0 for r in rules for x in ((r.period or 0) + int(r.option("lag") or 0), (r.compare_period or 0) + int(r.option("ago") or 0))], default=0)
    if signals.skipped:
        warnings.append(f"{len(signals.skipped)} rule(s) could not be tested on price history and were left out: " + "; ".join(f"“{s[:90]}”" for s in signals.skipped[:4]))
    if not signals.conditions:
        warnings.append("No entry rule can be tested on daily prices, so there are no trades.")
    elif signals.skipped_entry:
        warnings.append("Because an entry condition was left out, this backtest enters more often than the real strategy would.")
    if before < longest:
        warnings.append(f"Only {before} trading days of history exist before {p.start}, but the longest indicator needs {longest}. No entries are possible until it can be calculated.")
    if inside["date"].iloc[0] > (req.start + timedelta(days=10)).isoformat():
        warnings.append(f"Price history starts on {inside['date'].iloc[0]}, later than the requested start.")
    if info["exchange"] != req.exchange.upper():
        warnings.append(f"Yahoo Finance has too little {req.exchange} history for {symbol}, so this backtest uses the {info['exchange']} prices of the same share.")
    if info["dropped"]:
        warnings.append(f"{info['dropped']} invalid price row(s) were ignored.")
    if result["tooSmall"]:
        warnings.append(f"{result['tooSmall']} signal(s) were missed because the position size could not buy one share.")
    if info["currency"] and info["currency"] != "INR":
        warnings.append(f"Prices are in {info['currency']}. No currency conversion is applied, so read the ₹ amounts as {info['currency']}.")
    if result["trades"] and len(result["trades"]) < 30:
        warnings.append(f"Only {len(result['trades'])} trade(s): too few for the win rate to be reliable.")

    params = {"start": p.start, "end": p.end, "initialCapital": p.initial_capital, "positionPct": p.position_pct, "targetPct": target, "stopPct": stop, "maxHoldDays": p.max_hold,
              "commissionPct": p.commission_pct, "slippagePct": p.slippage_pct, "ambiguousBar": p.ambiguous_bar, "exitBasis": p.exit_basis, "riskPerTradePct": req.risk_per_trade_pct, "tradingStyle": req.trading_style, "customized": bool(changed),
              **({"pdfStrategy": part} if part else {})}
    stock = {"symbol": symbol, "exchange": req.exchange, "name": None, "currency": info["currency"]}
    response = {
        "jobId": None, "strategy": {"id": row["id"], "name": source_name(row["title"] if req.pdf_id else row["name"], params)}, "source": "pdf" if req.pdf_id else "strategy", "stock": stock, "params": params,
        "metrics": {**result["metrics"], "accuracy": ml["accuracy"]}, "ml": ml, "trades": result["trades"], "equity": result["equity"],
        "drawdown": result["drawdown"], "monthlyReturns": result["monthlyReturns"], "prices": result["prices"], "warnings": warnings,
        "usedRules": signals.used, "skippedRules": signals.skipped,
        "data": {"source": "Yahoo Finance (daily, split-adjusted)", "fetchedAt": info["fetchedAt"], "firstBar": inside["date"].iloc[0], "lastBar": inside["date"].iloc[-1],
                 "bars": len(inside), "warmupBars": before},
        "disclaimer": "Historical simulation only. Not live trading and not investment advice.",
    }
    try:
        response["jobId"] = repo.save_backtest({"pdf_id" if req.pdf_id else "strategy_id": row["id"]}, stock, params, response)
    except ApiError as exc:
        log.warning("Backtest not saved: %s", exc.message)
        warnings.append(f"This result was not saved to your history. {exc.message}")
    return response


@app.get("/api/backtests")
def list_backtests(repo: Repo) -> dict[str, Any]:
    return {"backtests": repo.list_backtests()}


@app.get("/api/backtests/{job_id}")
def get_backtest(repo: Repo, job_id: uuid.UUID) -> dict[str, Any]:
    found = repo.get_backtest(str(job_id))
    if not found:
        raise ApiError(404, "NOT_FOUND", "Backtest not found.")
    return {"backtest": found}
