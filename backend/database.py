"""Storage. Supabase when it is configured (acting as the signed-in user, so Row Level Security applies), else local SQLite.

Both classes expose the same methods and return rows with the column names of supabase/migrations/0001_init.sql.
"""
from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Optional, Protocol
from urllib.parse import quote

import httpx

from config import ApiError, Settings
from models import Rule

Row = dict[str, Any]
STRATEGY_COLUMNS = ("id", "user_id", "name", "description", "category", "pdf_path", "pdf_filename", "pdf_size_bytes", "page_count",
                    "status", "extraction_error", "extraction_model", "created_at", "updated_at")
RULE_COLUMNS = ("rule_type", "metric", "period", "operator", "value", "value_unit", "compare_metric", "compare_period", "original_text",
                "source_page", "confidence", "ambiguous", "ambiguity_note", "user_acknowledged")
PDF_COLUMNS = ("id", "user_id", "title", "category", "description", "filename", "pdf_path", "pdf_size_bytes", "page_count", "page_texts", "compiled", "created_at", "updated_at")
PDF_LIST = [c for c in PDF_COLUMNS if c != "page_texts"]  # the full text is only read when a PDF is compiled
BUCKET = "strategy-pdfs"


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def safe_name(filename: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", filename)[-100:].lstrip(".") or "strategy.pdf"


def source_name(name: Optional[str], params: Row) -> Optional[str]:
    """What was tested. A PDF with several strategies also names the one that was run."""
    return f"{name}: {params['pdfStrategy']}" if name and params.get("pdfStrategy") else name


def rule_row(rule: Rule, position: int, confirmed: bool) -> Row:
    return {**{c: getattr(rule, c) for c in RULE_COLUMNS}, "position": position, "confirmed": confirmed}


class Repository(Protocol):
    user_id: str

    def list_strategies(self) -> list[Row]: ...
    def get_strategy(self, sid: str) -> Optional[Row]: ...
    def create_strategy(self, row: Row) -> Row: ...
    def update_strategy(self, sid: str, patch: Row) -> Optional[Row]: ...
    def delete_strategy(self, sid: str) -> None: ...
    def replace_rules(self, sid: str, rules: list[Rule], confirmed: bool) -> list[Row]: ...
    def put_file(self, path: str, data: bytes, mime: str) -> None: ...
    def get_file(self, path: str) -> bytes: ...
    def delete_file(self, path: str) -> None: ...
    def list_pdfs(self) -> list[Row]: ...
    def get_pdf(self, pid: str) -> Optional[Row]: ...
    def create_pdf(self, row: Row) -> Row: ...
    def update_pdf(self, pid: str, patch: Row) -> Optional[Row]: ...
    def delete_pdf(self, pid: str) -> None: ...
    def save_backtest(self, source: Row, stock: Row, params: Row, result: Row) -> str: ...
    def list_backtests(self) -> list[Row]: ...
    def get_backtest(self, job_id: str) -> Optional[Row]: ...


# ------------------------------------------------------------------ SQLite
class SqliteRepository:
    """Single local user, no login. Files live next to the database."""

    _ready: set[str] = set()
    _init_lock = threading.Lock()

    def __init__(self, data_dir: Path):
        self.user_id = "local"
        self.files = data_dir / "files"
        self.path = data_dir / "quantora.db"
        with self._init_lock:
            if str(self.path) not in self._ready or not self.path.exists():
                self.files.mkdir(parents=True, exist_ok=True)
                with self._db() as db:
                    db.executescript("""
                        create table if not exists strategies (
                          id text primary key, user_id text not null, name text not null, description text not null default '', category text not null,
                          pdf_path text, pdf_filename text, pdf_size_bytes integer, page_count integer, status text not null,
                          extraction_error text, extraction_model text, created_at text not null, updated_at text not null);
                        create table if not exists extracted_rules (
                          id text primary key, strategy_id text not null references strategies(id) on delete cascade, position integer not null, data text not null);
                        create index if not exists rules_strategy on extracted_rules(strategy_id, position);
                        create table if not exists saved_pdfs (
                          id text primary key, user_id text not null, title text not null, category text not null, description text not null default '', filename text not null,
                          pdf_path text, pdf_size_bytes integer, page_count integer, page_texts text not null default '[]', compiled text, created_at text not null, updated_at text not null);
                    """)
                    table = """create table if not exists backtests (
                          id text primary key, strategy_id text references strategies(id) on delete cascade, symbol text not null, exchange text not null,
                          params text not null, result text not null, created_at text not null, pdf_id text references saved_pdfs(id) on delete cascade)"""
                    db.execute(table)
                    if "pdf_id" not in {c["name"] for c in db.execute("pragma table_info(backtests)")}:  # a database from before Saved PDFs
                        db.execute("begin")
                        db.execute("alter table backtests rename to backtests_old")
                        db.execute(table)
                        db.execute("insert into backtests select *, null from backtests_old")
                        db.execute("drop table backtests_old")
                self._ready.add(str(self.path))

    @contextmanager
    def _db(self) -> Iterator[sqlite3.Connection]:
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute("pragma foreign_keys = on")
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def _rules(db: sqlite3.Connection, sid: str) -> list[Row]:
        return [{"id": r["id"], "strategy_id": sid, **json.loads(r["data"])} for r in db.execute("select * from extracted_rules where strategy_id = ? order by position", (sid,))]

    def list_strategies(self) -> list[Row]:
        with self._db() as db:
            return [{**dict(s), "extracted_rules": self._rules(db, s["id"])} for s in db.execute("select * from strategies order by updated_at desc").fetchall()]

    def get_strategy(self, sid: str) -> Optional[Row]:
        with self._db() as db:
            s = db.execute("select * from strategies where id = ?", (sid,)).fetchone()
            return {**dict(s), "extracted_rules": self._rules(db, sid)} if s else None

    def create_strategy(self, row: Row) -> Row:
        full = {"id": str(uuid.uuid4()), "user_id": self.user_id, "created_at": now(), "updated_at": now(), **row}
        columns = [c for c in STRATEGY_COLUMNS if c in full]
        with self._db() as db:
            db.execute(f"insert into strategies ({','.join(columns)}) values ({','.join('?' * len(columns))})", [full[c] for c in columns])
        return self.get_strategy(full["id"]) or full

    def update_strategy(self, sid: str, patch: Row) -> Optional[Row]:
        patch = {k: v for k, v in patch.items() if k in STRATEGY_COLUMNS and k not in ("id", "user_id", "created_at")} | {"updated_at": now()}
        with self._db() as db:
            db.execute(f"update strategies set {', '.join(f'{k} = ?' for k in patch)} where id = ?", [*patch.values(), sid])
        return self.get_strategy(sid)

    def delete_strategy(self, sid: str) -> None:
        with self._db() as db:
            db.execute("delete from strategies where id = ?", (sid,))

    def replace_rules(self, sid: str, rules: list[Rule], confirmed: bool) -> list[Row]:
        with self._db() as db:
            db.execute("delete from extracted_rules where strategy_id = ?", (sid,))
            for i, rule in enumerate(rules):
                db.execute("insert into extracted_rules (id, strategy_id, position, data) values (?,?,?,?)", (str(uuid.uuid4()), sid, i, json.dumps(rule_row(rule, i, confirmed))))
            return self._rules(db, sid)

    def _file(self, path: str) -> Path:
        target = (self.files / path).resolve()
        if not target.is_relative_to(self.files.resolve()):
            raise ApiError(400, "BAD_PATH", "Invalid file path.")
        return target

    def put_file(self, path: str, data: bytes, mime: str) -> None:
        target = self._file(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    def get_file(self, path: str) -> bytes:
        try:
            return self._file(path).read_bytes()
        except FileNotFoundError as exc:
            raise ApiError(404, "FILE_MISSING", "The uploaded file is no longer stored. Upload it again.") from exc

    def delete_file(self, path: str) -> None:
        with self._db() as db:
            if db.execute("select 1 from strategies where pdf_path = ?", (path,)).fetchone():
                return  # a duplicate still uses it
        self._file(path).unlink(missing_ok=True)

    @staticmethod
    def _pdf(r: sqlite3.Row) -> Row:
        row = dict(r)
        return {**row, **{k: json.loads(row[k]) if row[k] else None for k in ("page_texts", "compiled") if k in row}}

    def list_pdfs(self) -> list[Row]:
        with self._db() as db:
            return [self._pdf(r) for r in db.execute(f"select {','.join(PDF_LIST)} from saved_pdfs order by created_at desc").fetchall()]

    def get_pdf(self, pid: str) -> Optional[Row]:
        with self._db() as db:
            r = db.execute("select * from saved_pdfs where id = ?", (pid,)).fetchone()
        return self._pdf(r) if r else None

    @staticmethod
    def _pdf_values(row: Row) -> Row:
        return {k: json.dumps(v) if k in ("page_texts", "compiled") and v is not None else v for k, v in row.items() if k in PDF_COLUMNS}

    def create_pdf(self, row: Row) -> Row:
        full = self._pdf_values({"id": str(uuid.uuid4()), "user_id": self.user_id, "created_at": now(), "updated_at": now(), **row})
        with self._db() as db:
            db.execute(f"insert into saved_pdfs ({','.join(full)}) values ({','.join('?' * len(full))})", list(full.values()))
        return self.get_pdf(full["id"]) or full

    def update_pdf(self, pid: str, patch: Row) -> Optional[Row]:
        patch = self._pdf_values({**patch, "updated_at": now()})
        with self._db() as db:
            db.execute(f"update saved_pdfs set {', '.join(f'{k} = ?' for k in patch)} where id = ?", [*patch.values(), pid])
        return self.get_pdf(pid)

    def delete_pdf(self, pid: str) -> None:
        with self._db() as db:
            db.execute("delete from saved_pdfs where id = ?", (pid,))

    def save_backtest(self, source: Row, stock: Row, params: Row, result: Row) -> str:
        job = str(uuid.uuid4())
        with self._db() as db:
            db.execute("insert into backtests (id, strategy_id, pdf_id, symbol, exchange, params, result, created_at) values (?,?,?,?,?,?,?,?)",
                       (job, source.get("strategy_id"), source.get("pdf_id"), stock["symbol"], stock["exchange"], json.dumps(params), json.dumps(result), now()))
        return job

    _HISTORY = """select b.*, coalesce(s.name, p.title) as source_name from backtests b
                  left join strategies s on s.id = b.strategy_id left join saved_pdfs p on p.id = b.pdf_id"""

    def list_backtests(self) -> list[Row]:
        with self._db() as db:
            rows = db.execute(f"{self._HISTORY} order by b.created_at desc limit 50").fetchall()
        return [self._backtest(r, full=False) for r in rows]

    def get_backtest(self, job_id: str) -> Optional[Row]:
        with self._db() as db:
            r = db.execute(f"{self._HISTORY} where b.id = ?", (job_id,)).fetchone()
        return self._backtest(r, full=True) if r else None

    @staticmethod
    def _backtest(r: sqlite3.Row, full: bool) -> Row:
        result = json.loads(r["result"])
        head = {"id": r["id"], "strategyId": r["strategy_id"], "pdfId": r["pdf_id"], "strategyName": source_name(r["source_name"], json.loads(r["params"])), "symbol": r["symbol"],
                "exchange": r["exchange"], "params": json.loads(r["params"]), "metrics": result["metrics"], "ml": result.get("ml"), "createdAt": r["created_at"]}
        return {**head, **({"trades": result["trades"], "equity": result["equity"]} if full else {})}


# ---------------------------------------------------------------- Supabase
_http = httpx.Client(timeout=30)
_users: dict[str, tuple[float, str]] = {}


def verify_user(settings: Settings, token: str, client: Optional[httpx.Client] = None) -> str:
    """Asks Supabase Auth who the token belongs to. Good answers are remembered for a minute."""
    hit = _users.get(token)
    if hit and time.monotonic() - hit[0] < 60:
        return hit[1]
    try:
        res = (client or _http).get(f"{settings.supabase_url}/auth/v1/user", headers={"apikey": settings.supabase_key or "", "Authorization": f"Bearer {token}"})
    except httpx.HTTPError as exc:
        raise ApiError(502, "SUPABASE_UNREACHABLE", "Could not reach Supabase. Check your internet connection and try again.") from exc
    if res.status_code != 200 or not res.json().get("id"):
        raise ApiError(401, "UNAUTHENTICATED", "Your session has expired. Please sign in again.")
    if len(_users) > 500:
        _users.clear()
    _users[token] = (time.monotonic(), res.json()["id"])
    return _users[token][1]


class SupabaseRepository:
    def __init__(self, settings: Settings, user_id: str, token: str, client: Optional[httpx.Client] = None):
        self.s, self.user_id, self.token = settings, user_id, token
        self.http = client or _http

    def _call(self, method: str, path: str, *, params: Optional[dict[str, str]] = None, body: Any = None, content: Optional[bytes] = None,
              headers: Optional[dict[str, str]] = None, service: bool = False) -> httpx.Response:
        key = self.s.supabase_service_key if service else self.s.supabase_key
        auth = {"apikey": key or "", "Authorization": f"Bearer {key if service else self.token}"}
        try:
            res = self.http.request(method, f"{self.s.supabase_url}{path}", params=params, headers={**auth, **(headers or {})}, **({"json": body} if body is not None else {"content": content}))
        except httpx.HTTPError as exc:
            raise ApiError(502, "SUPABASE_UNREACHABLE", "Could not reach Supabase. Check your internet connection and try again.") from exc
        if res.is_success:
            return res
        try:
            error = res.json()
        except ValueError:
            error = {}
        code, message = str(error.get("code") or error.get("error") or ""), str(error.get("message") or f"HTTP {res.status_code}")
        if res.status_code == 401:
            raise ApiError(401, "UNAUTHENTICATED", "Your session has expired. Please sign in again.")
        if code in ("PGRST205", "42P01"):
            raise ApiError(500, "SCHEMA_MISSING", "The Supabase tables do not exist yet. Run the files in supabase/migrations in the Supabase SQL editor.")
        if (code == "23514" and "category" in message) or "mime type" in message.lower():
            raise ApiError(409, "MIGRATION_NEEDED", "Supabase does not accept this category or file type yet. Run supabase/migrations/20261226000000_quantora_backend.sql in the Supabase SQL editor.")
        raise ApiError(502, "DB_ERROR", f"Supabase error: {message[:300]}")

    def _rest(self, method: str, table: str, params: Optional[dict[str, str]] = None, body: Any = None, service: bool = False) -> list[Row]:
        res = self._call(method, f"/rest/v1/{table}", params=params, body=body, headers={"Prefer": "return=representation"}, service=service)
        return res.json() if res.content else []

    @staticmethod
    def _sorted(s: Row) -> Row:
        s["extracted_rules"] = sorted(s.get("extracted_rules") or [], key=lambda r: r["position"])
        return s

    def list_strategies(self) -> list[Row]:
        return [self._sorted(s) for s in self._rest("GET", "strategies", {"select": "*,extracted_rules(*)", "order": "updated_at.desc"})]

    def get_strategy(self, sid: str) -> Optional[Row]:
        rows = self._rest("GET", "strategies", {"select": "*,extracted_rules(*)", "id": f"eq.{sid}"})
        return self._sorted(rows[0]) if rows else None

    def create_strategy(self, row: Row) -> Row:
        return {**self._rest("POST", "strategies", body={"user_id": self.user_id, **row})[0], "extracted_rules": []}

    def update_strategy(self, sid: str, patch: Row) -> Optional[Row]:
        # updated_at is sent so that a rule edit alone also counts as a modification
        rows = self._rest("PATCH", "strategies", {"id": f"eq.{sid}"}, {**patch, "updated_at": now()})
        return self.get_strategy(sid) if rows else None

    def delete_strategy(self, sid: str) -> None:
        self._rest("DELETE", "strategies", {"id": f"eq.{sid}"})

    def replace_rules(self, sid: str, rules: list[Rule], confirmed: bool) -> list[Row]:
        # new rows go in before the old ones are removed, so a failure half-way never loses rules
        old = [r["id"] for r in self._rest("GET", "extracted_rules", {"select": "id", "strategy_id": f"eq.{sid}"})]
        rows = [{"strategy_id": sid, "user_id": self.user_id, **rule_row(r, i, confirmed)} for i, r in enumerate(rules)]
        saved = self._rest("POST", "extracted_rules", body=rows) if rows else []
        if old:
            self._rest("DELETE", "extracted_rules", {"id": f"in.({','.join(old)})"})
        return sorted(saved, key=lambda r: r["position"])

    def put_file(self, path: str, data: bytes, mime: str) -> None:
        self._call("POST", f"/storage/v1/object/{BUCKET}/{quote(path)}", content=data, headers={"Content-Type": mime})

    def get_file(self, path: str) -> bytes:
        return self._call("GET", f"/storage/v1/object/authenticated/{BUCKET}/{quote(path)}").content

    def delete_file(self, path: str) -> None:
        if not self._rest("GET", "strategies", {"select": "id", "pdf_path": f"eq.{path}", "limit": "1"}):
            self._call("DELETE", f"/storage/v1/object/{BUCKET}", body={"prefixes": [path]})

    def _stock_id(self, stock: Row) -> str:
        params = {"select": "id", "symbol": f"eq.{stock['symbol']}", "exchange": f"eq.{stock['exchange']}"}
        rows = self._rest("GET", "stocks", params)
        if not rows:
            if not self.s.supabase_service_key:
                raise ApiError(500, "SERVICE_KEY_NEEDED", "SUPABASE_KEY must be the service_role (secret) key to save backtest history.")
            rows = self._rest("POST", "stocks", body={k: stock.get(k) for k in ("symbol", "exchange", "name", "currency")}, service=True)
        return rows[0]["id"]

    def list_pdfs(self) -> list[Row]:
        return self._rest("GET", "saved_pdfs", {"select": ",".join(PDF_LIST), "order": "created_at.desc"})

    def get_pdf(self, pid: str) -> Optional[Row]:
        return next(iter(self._rest("GET", "saved_pdfs", {"select": "*", "id": f"eq.{pid}"})), None)

    def create_pdf(self, row: Row) -> Row:
        return self._rest("POST", "saved_pdfs", body={"user_id": self.user_id, **row})[0]

    def update_pdf(self, pid: str, patch: Row) -> Optional[Row]:
        return next(iter(self._rest("PATCH", "saved_pdfs", {"id": f"eq.{pid}"}, patch)), None)

    def delete_pdf(self, pid: str) -> None:
        self._rest("DELETE", "saved_pdfs", {"id": f"eq.{pid}"})

    def save_backtest(self, source: Row, stock: Row, params: Row, result: Row) -> str:
        m, owner = result["metrics"], {"user_id": self.user_id}
        job = self._rest("POST", "backtest_jobs", body={
            **owner, **source, "stock_id": self._stock_id(stock), "start_date": params["start"], "end_date": params["end"], "params": params,
            "status": "RUNNING", "data_source": result["data"]["source"], "data_fetched_at": result["data"]["fetchedAt"],
        })[0]["id"]
        if result["trades"]:
            self._rest("POST", "backtest_trades", body=[{
                **owner, "job_id": job, "trade_no": t["tradeNo"], "entry_date": t["entryDate"], "exit_date": t["exitDate"], "entry_price": t["entryPrice"],
                "exit_price": t["exitPrice"], "target_price": t["targetPrice"], "stop_price": t["stopPrice"], "quantity": t["quantity"], "fees": t["fees"],
                "pnl": t["pnl"], "return_pct": t["returnPct"], "outcome": t["outcome"], "hold_days": t["holdDays"],
            } for t in result["trades"]])
        self._rest("POST", "backtest_results", body={
            **owner, "job_id": job, "total_trades": m["totalTrades"], "winning_trades": m["winningTrades"], "losing_trades": m["losingTrades"], "win_rate": m["winRate"],
            "loss_rate": m["lossRate"], "target_hit_rate": m["targetHitRate"], "stop_hit_rate": m["stopHitRate"], "net_pnl": m["netPnl"], "avg_profit": m["avgProfit"],
            "avg_loss": m["avgLoss"], "max_drawdown": m["maxDrawdown"], "max_drawdown_pct": m["maxDrawdownPct"], "risk_reward": m["riskReward"] or 0,
            "metrics": {**m, "ml": result["ml"], "equity": result["equity"], "warnings": result["warnings"]},
        })
        self._rest("PATCH", "backtest_jobs", {"id": f"eq.{job}"}, {"status": "COMPLETED", "completed_at": now()})
        return job

    def _backtests(self, extra: dict[str, str], full: bool) -> list[Row]:
        select = "id,strategy_id,pdf_id,params,created_at,stocks(symbol,exchange),strategies(name),saved_pdfs(title),backtest_results(metrics)" + (",backtest_trades(*)" if full else "")
        out = []
        for j in self._rest("GET", "backtest_jobs", {"select": select, "status": "eq.COMPLETED", **extra}):
            found = j.get("backtest_results") or {}
            stored = dict((found[0] if isinstance(found, list) else found).get("metrics") or {})
            ml, equity, _ = stored.pop("ml", None), stored.pop("equity", []), stored.pop("warnings", None)
            row = {"id": j["id"], "strategyId": j["strategy_id"], "pdfId": j.get("pdf_id"),
                   "strategyName": source_name((j.get("strategies") or {}).get("name") or (j.get("saved_pdfs") or {}).get("title"), j["params"]), "symbol": (j.get("stocks") or {}).get("symbol"),
                   "exchange": (j.get("stocks") or {}).get("exchange"), "params": j["params"], "metrics": stored, "ml": ml, "createdAt": j["created_at"]}
            if full:
                trades = sorted(j.get("backtest_trades") or [], key=lambda t: t["trade_no"])
                row.update(equity=equity, trades=[{
                    "tradeNo": t["trade_no"], "entryDate": t["entry_date"], "exitDate": t["exit_date"], "entryPrice": t["entry_price"], "exitPrice": t["exit_price"],
                    "targetPrice": t["target_price"], "stopPrice": t["stop_price"], "quantity": t["quantity"], "fees": t["fees"], "pnl": t["pnl"],
                    "returnPct": t["return_pct"], "outcome": t["outcome"], "holdDays": t["hold_days"]} for t in trades])
            out.append(row)
        return out

    def list_backtests(self) -> list[Row]:
        return self._backtests({"order": "created_at.desc", "limit": "50"}, full=False)

    def get_backtest(self, job_id: str) -> Optional[Row]:
        return next(iter(self._backtests({"id": f"eq.{job_id}"}, full=True)), None)
