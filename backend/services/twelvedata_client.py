"""Twelve Data client: symbol search, live quote and daily candles, with caching and a per-minute credit limiter."""
from __future__ import annotations

import threading
import time
from collections import deque
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

import httpx
import pandas as pd

from config import ApiError, Settings, not_configured

SEARCH_TTL, QUOTE_TTL, CANDLE_TTL = 3600, 30, 6 * 3600


def _num(value: Any) -> Optional[float]:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if n == n and abs(n) != float("inf") else None


class TwelveDataClient:
    def __init__(self, settings: Settings, client: Optional[httpx.Client] = None):
        self.s = settings
        self.http = client or httpx.Client(timeout=30)
        self._stamps: deque[float] = deque()
        self._cache: dict[tuple, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    # ---- plumbing ----
    def _take_credit(self) -> None:
        with self._lock:
            now = time.monotonic()
            while self._stamps and now - self._stamps[0] > 60:
                self._stamps.popleft()
            if len(self._stamps) >= self.s.twelvedata_rate_per_min:
                wait = int(60 - (now - self._stamps[0])) + 1
                raise ApiError(429, "RATE_LIMITED", f"Twelve Data allows {self.s.twelvedata_rate_per_min} requests a minute on this plan. Try again in {wait}s.")
            self._stamps.append(now)

    def _cached(self, key: tuple, ttl: float) -> Any:
        hit = self._cache.get(key)
        return hit[1] if hit and time.monotonic() - hit[0] < ttl else None

    def _store(self, key: tuple, value: Any) -> None:
        if len(self._cache) > 300:
            self._cache.pop(min(self._cache, key=lambda k: self._cache[k][0]), None)
        self._cache[key] = (time.monotonic(), value)

    def _get(self, path: str, params: dict[str, Any], needs_key: bool = True) -> dict[str, Any]:
        headers = {}
        if self.s.twelvedata_key:
            headers["Authorization"] = f"apikey {self.s.twelvedata_key}"  # a header keeps the key out of URLs and logs
        elif needs_key:
            raise not_configured("Twelve Data", "TWELVEDATA_API_KEY")
        self._take_credit()
        try:
            res = self.http.get(self.s.twelvedata_url + path, params=params, headers=headers)
        except httpx.HTTPError as exc:
            raise ApiError(502, "MARKET_DATA_UNREACHABLE", "Could not reach Twelve Data. Check your internet connection and try again.") from exc
        try:
            body = res.json()
        except ValueError as exc:
            raise ApiError(502, "MARKET_DATA_ERROR", f"Twelve Data sent an unreadable answer (HTTP {res.status_code}).") from exc
        failed = isinstance(body, dict) and body.get("status") == "error"
        if not failed and res.is_success:
            return body
        code = int((body.get("code") if isinstance(body, dict) else 0) or res.status_code)
        message = str((body.get("message") if isinstance(body, dict) else "") or f"HTTP {code}")[:300]
        if code == 401:
            raise ApiError(502, "MARKET_DATA_AUTH", "Twelve Data rejected the API key. Check TWELVEDATA_API_KEY.")
        if code == 429:
            raise ApiError(429, "RATE_LIMITED", "Your Twelve Data credit limit was reached. Wait a minute and try again.")
        if code == 403 or "plan" in message.lower() or "upgrade" in message.lower():
            raise ApiError(403, "PLAN_LIMIT", f"Your Twelve Data plan does not include this symbol. Indian stocks (NSE/BSE) need the Grow plan or higher. Twelve Data said: {message}")
        if code in (400, 404):
            raise ApiError(404, "NO_DATA", f"Twelve Data has no data for this request: {message}")
        raise ApiError(502, "MARKET_DATA_ERROR", f"Twelve Data error: {message}")

    # ---- endpoints ----
    def search(self, query: str) -> list[dict[str, Any]]:
        key = ("search", query.lower())
        hit = self._cached(key, SEARCH_TTL)
        if hit is None:
            data = self._get("/symbol_search", {"symbol": query, "outputsize": 20}, needs_key=False).get("data") or []
            hit = [{
                "symbol": d["symbol"], "name": d.get("instrument_name") or d["symbol"], "exchange": d.get("exchange") or "",
                "country": d.get("country"), "currency": d.get("currency"), "instrument_type": d.get("instrument_type"),
            } for d in data if d.get("symbol")]
            self._store(key, hit)
        return hit

    def live(self, symbol: str, exchange: Optional[str]) -> dict[str, Any]:
        key = ("live", symbol, exchange)
        hit = self._cached(key, QUOTE_TTL)
        if hit is None:
            q = self._get("/quote", {"symbol": symbol, **({"exchange": exchange} if exchange else {})})
            price = _num(q.get("close"))
            if price is None:
                raise ApiError(404, "NO_DATA", f"Twelve Data returned no price for {symbol}.")
            hit = {
                "symbol": q.get("symbol") or symbol, "exchange": q.get("exchange") or exchange, "name": q.get("name"), "currency": q.get("currency"),
                "price": price, "previousClose": _num(q.get("previous_close")), "change": _num(q.get("change")),
                "percentChange": _num(q.get("percent_change")), "isMarketOpen": q.get("is_market_open"), "asOf": q.get("datetime"),
                "source": "Twelve Data (may be delayed on your plan)", "fetchedAt": datetime.now(timezone.utc).isoformat(),
            }
            self._store(key, hit)
        return hit

    def daily(self, symbol: str, exchange: str, start: date, end: date) -> tuple[pd.DataFrame, dict[str, Any]]:
        """Daily OHLCV from start to end inclusive, oldest first, without today's unfinished candle."""
        key = ("daily", symbol, exchange, start, end)
        hit = self._cached(key, CANDLE_TTL)
        if hit is None:
            body = self._get("/time_series", {
                "symbol": symbol, "exchange": exchange, "interval": "1day", "order": "ASC", "outputsize": 5000,
                "start_date": start.isoformat(), "end_date": (end + timedelta(days=1)).isoformat(),  # end_date is exclusive
            })
            hit = (*self._parse(body, end), datetime.now(timezone.utc).isoformat())
            self._store(key, hit)
        frame, meta, dropped, fetched_at = hit
        return frame.copy(), {**meta, "dropped": dropped, "fetchedAt": fetched_at}

    @staticmethod
    def _parse(body: dict[str, Any], end: date) -> tuple[pd.DataFrame, dict[str, Any], int]:
        meta = body.get("meta") or {}
        try:
            today = datetime.now(ZoneInfo(meta.get("exchange_timezone") or "UTC")).date()
        except Exception:
            today = datetime.now(timezone.utc).date()
        rows, dropped = [], 0
        for v in body.get("values") or []:
            o, h, l, c = (_num(v.get(k)) for k in ("open", "high", "low", "close"))
            day = str(v.get("datetime", ""))[:10]
            if day > end.isoformat() or day >= today.isoformat():
                continue
            if not day or o is None or h is None or l is None or c is None or min(o, h, l, c) <= 0 or h < max(o, c, l) * 0.9999 or l > min(o, c) * 1.0001:
                dropped += 1
                continue
            rows.append((day, o, h, l, c, _num(v.get("volume"))))
        frame = pd.DataFrame(rows, columns=["date", "open", "high", "low", "close", "volume"])
        frame = frame.drop_duplicates("date").sort_values("date").reset_index(drop=True)
        frame["volume"] = frame["volume"].astype(float)
        return frame, {"currency": meta.get("currency"), "exchange": meta.get("exchange")}, dropped
