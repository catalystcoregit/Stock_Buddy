"""Yahoo Finance (yfinance) client for Indian stocks: symbol search, latest price and daily candles, with a short in-memory cache.

NSE symbols map to "<SYMBOL>.NS" and BSE symbols to "<SYMBOL>.BO". No API key is needed. Yahoo's data is unofficial and can be delayed.
"""
from __future__ import annotations

import logging
import tempfile
import threading
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional
from zoneinfo import ZoneInfo

import pandas as pd
import yfinance as yf
from yfinance.exceptions import YFPricesMissingError, YFRateLimitError, YFTickerMissingError, YFTzMissingError

from config import ApiError
from services import symbols

log = logging.getLogger("quantora")
PROVIDER = "Yahoo Finance (NSE/BSE)"
SUFFIX = {"NSE": ".NS", "BSE": ".BO"}
EXCHANGE = {suffix: exchange for exchange, suffix in SUFFIX.items()}
IST = ZoneInfo("Asia/Kolkata")
SEARCH_TTL, QUOTE_TTL, CANDLE_TTL = 3600, 30, 6 * 3600

yf.config.debug.hide_exceptions = False  # raise, so that "no such symbol" and "rate limited" can be told apart
yf.set_tz_cache_location(str(Path(tempfile.gettempdir()) / "quantora-yfinance"))  # the default folder is read-only on Vercel

History = Callable[..., tuple[pd.DataFrame, dict[str, Any]]]
Lookup = Callable[[str], list[dict[str, Any]]]


def _history(ticker: str, **kwargs: Any) -> tuple[pd.DataFrame, dict[str, Any]]:
    t = yf.Ticker(ticker)
    # auto_adjust=False: prices are adjusted for splits but not for dividends, so they match what traded
    frame = t.history(interval="1d", auto_adjust=False, actions=False, timeout=20, **kwargs)
    meta = t.history_metadata or {}
    # only these keys: reading all of them makes yfinance send a second, intraday request
    return frame, {k: meta.get(k) for k in ("regularMarketPrice", "regularMarketTime", "currentTradingPeriod", "currency", "longName", "shortName")}


def _lookup(query: str) -> list[dict[str, Any]]:
    return yf.Search(query, max_results=20, news_count=0, lists_count=0, timeout=10).quotes


def _epoch(value: Any) -> Optional[float]:
    """yfinance gives times as pandas Timestamps, Yahoo itself as seconds."""
    return value.timestamp() if isinstance(value, datetime) else _num(value)


def _num(value: Any) -> Optional[float]:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if n == n and abs(n) != float("inf") else None


def yahoo_ticker(symbol: str, exchange: Optional[str]) -> tuple[str, str, str]:
    """("TCS", "NSE") -> ("TCS.NS", "TCS", "NSE"). A symbol that already ends in .NS or .BO keeps its exchange."""
    symbol, exchange = symbol.strip().upper(), (exchange or "NSE").strip().upper()
    for suffix, name in EXCHANGE.items():
        if symbol.endswith(suffix):
            symbol, exchange = symbol[: -len(suffix)], name
    if exchange not in SUFFIX:
        raise ApiError(400, "UNSUPPORTED_EXCHANGE", f"Only NSE and BSE stocks are supported, not {exchange}. Pick the stock again from the search.")
    return symbol + SUFFIX[exchange], symbol, exchange


class YahooFinanceClient:
    def __init__(self, history: History = _history, lookup: Lookup = _lookup):
        self._history, self._lookup = history, lookup
        self._cache: dict[tuple, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    # ---- plumbing ----
    def _cached(self, key: tuple, ttl: float) -> Any:
        with self._lock:
            hit = self._cache.get(key)
        return hit[1] if hit and time.monotonic() - hit[0] < ttl else None

    def _store(self, key: tuple, value: Any) -> None:
        with self._lock:
            if len(self._cache) > 300:
                self._cache.pop(min(self._cache, key=lambda k: self._cache[k][0]), None)
            self._cache[key] = (time.monotonic(), value)

    def _fetch(self, symbol: str, exchange: str, ticker: str, **kwargs: Any) -> tuple[pd.DataFrame, dict[str, Any]]:
        try:
            return self._history(ticker, **kwargs)
        except YFRateLimitError as exc:
            raise ApiError(429, "RATE_LIMITED", "Yahoo Finance is limiting requests right now. Wait a minute and try again.") from exc
        except (YFPricesMissingError, YFTzMissingError, YFTickerMissingError) as exc:
            raise ApiError(404, "NO_DATA", f"Yahoo Finance has no prices for {exchange}:{symbol} in this period.") from exc
        except Exception as exc:  # network errors and unexpected answers
            log.warning("Yahoo Finance failed for %s: %s: %s", ticker, type(exc).__name__, exc)
            raise ApiError(502, "MARKET_DATA_UNREACHABLE", "Could not get prices from Yahoo Finance. Try again in a moment.") from exc

    # ---- endpoints ----
    def search(self, query: str) -> list[dict[str, Any]]:
        key = ("search", query.lower())
        hit = self._cached(key, SEARCH_TTL)
        if hit is not None:
            return hit
        found = {(symbol, exchange): name for symbol, name in symbols.find(query) for exchange in SUFFIX if exchange == "NSE" or symbol not in symbols.NSE_ONLY}
        complete = True
        if len(found) < 10:  # fewer than five companies in the built-in list
            try:
                for q in self._lookup(query):
                    ticker = str(q.get("symbol") or "")
                    exchange = EXCHANGE.get(ticker[-3:])
                    if exchange and q.get("quoteType") in ("EQUITY", "ETF"):
                        found.setdefault((ticker[:-3], exchange), q.get("longname") or q.get("shortname") or ticker[:-3])
            except Exception as exc:
                log.warning("Yahoo Finance search failed: %s: %s", type(exc).__name__, exc)
                complete = False
                if not found:
                    raise ApiError(502, "SEARCH_UNAVAILABLE", "Yahoo Finance search is not answering. Try again, or search by the exact NSE symbol.") from exc
        hit = [{"symbol": s, "name": name, "exchange": e, "country": "India", "currency": "INR", "instrument_type": "Stock"} for (s, e), name in found.items()]
        if complete:
            self._store(key, hit)
        return hit

    def live(self, symbol: str, exchange: Optional[str]) -> dict[str, Any]:
        ticker, symbol, exchange = yahoo_ticker(symbol, exchange)
        key = ("live", ticker)
        hit = self._cached(key, QUOTE_TTL)
        if hit is None:
            frame, meta = self._fetch(symbol, exchange, ticker, period="5d")
            closes = [(i.date(), c) for i, c in ((i, _num(c)) for i, c in frame["Close"].items()) if c] if len(frame) else []
            price = _num(meta.get("regularMarketPrice")) or (closes[-1][1] if closes else None)
            if price is None:
                raise ApiError(404, "NO_DATA", f"Yahoo Finance returned no price for {exchange}:{symbol}.")
            traded = _epoch(meta.get("regularMarketTime"))
            at = datetime.fromtimestamp(traded, IST) if traded else None
            if at and closes and closes[-1][0] > at.date():  # Yahoo's quote is sometimes weeks behind its own daily prices
                price, at, traded = closes[-1][1], None, None
            day = at.date() if at else closes[-1][0] if closes else None
            previous = next((c for d, c in reversed(closes) if day and d < day), None)
            hit = {
                "symbol": symbol, "exchange": exchange, "name": meta.get("longName") or meta.get("shortName"), "currency": meta.get("currency") or "INR",
                "price": round(price, 2), "previousClose": round(previous, 2) if previous else None, "change": round(price - previous, 2) if previous else None,
                "percentChange": round((price / previous - 1) * 100, 2) if previous else None, "isMarketOpen": self._is_open(meta, traded),
                "asOf": at.strftime("%d %b %Y, %H:%M IST") if at else day.isoformat() if day else None,
                "source": "Yahoo Finance (may be delayed)", "fetchedAt": datetime.now(timezone.utc).isoformat(),
            }
            self._store(key, hit)
        return hit

    @staticmethod
    def _is_open(meta: dict[str, Any], traded: Optional[float]) -> Optional[bool]:
        """Inside today's session and a trade was seen in it, so an exchange holiday counts as closed."""
        session = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
        start, end = _epoch(session.get("start")), _epoch(session.get("end"))
        if start is None or end is None or traded is None:
            return None
        return start <= time.time() < end and traded >= start

    def daily(self, symbol: str, exchange: str, start: date, end: date) -> tuple[pd.DataFrame, dict[str, Any]]:
        """Daily OHLCV from start to end inclusive, oldest first, without today's unfinished candle.

        Yahoo keeps only a few weeks of history for many BSE listings. The same share's NSE prices are then used, and info["exchange"] says so.
        """
        ticker, symbol, exchange = yahoo_ticker(symbol, exchange)
        if exchange != "BSE":
            return self._daily(ticker, symbol, exchange, start, end)
        missing: Optional[ApiError] = None
        try:
            own = self._daily(ticker, symbol, exchange, start, end)
            if len(own[0]) and own[0]["date"].iloc[0] <= (start + timedelta(days=15)).isoformat():
                return own
        except ApiError as exc:
            if exc.code != "NO_DATA":
                raise
            own, missing = None, exc
        try:
            nse = self._daily(symbol + SUFFIX["NSE"], symbol, "NSE", start, end)
        except ApiError as exc:
            if exc.code != "NO_DATA":
                raise
            nse = None
        if nse and (own is None or len(nse[0]) > len(own[0]) * 1.1):
            return nse
        if own is None:
            raise missing or ApiError(404, "NO_DATA", f"Yahoo Finance has no prices for BSE:{symbol} in this period.")
        return own

    def _daily(self, ticker: str, symbol: str, exchange: str, start: date, end: date) -> tuple[pd.DataFrame, dict[str, Any]]:
        key = ("daily", ticker, start, end)
        hit = self._cached(key, CANDLE_TTL)
        if hit is None:
            raw, meta = self._fetch(symbol, exchange, ticker, start=start.isoformat(), end=(end + timedelta(days=1)).isoformat())  # end is exclusive
            frame, dropped = self._parse(raw, start, end)
            hit = (frame, {"currency": meta.get("currency") or "INR", "exchange": exchange, "dropped": dropped, "fetchedAt": datetime.now(timezone.utc).isoformat()})
            self._store(key, hit)
        return hit[0].copy(), dict(hit[1])

    @staticmethod
    def _parse(raw: pd.DataFrame, start: date, end: date) -> tuple[pd.DataFrame, int]:
        today, rows, dropped = datetime.now(IST).date(), [], 0
        for index, v in zip(raw.index, raw.to_dict("records")):
            day = index.date()
            if day < start or day > end or day >= today:
                continue
            o, h, l, c = (_num(v.get(k)) for k in ("Open", "High", "Low", "Close"))
            if o is None or h is None or l is None or c is None or min(o, h, l, c) <= 0 or h < max(o, c, l) * 0.9999 or l > min(o, c) * 1.0001:
                dropped += 1
                continue
            rows.append((day.isoformat(), o, h, l, c, _num(v.get("Volume"))))
        frame = pd.DataFrame(rows, columns=["date", "open", "high", "low", "close", "volume"])
        frame = frame.drop_duplicates("date").sort_values("date").reset_index(drop=True)
        frame["volume"] = frame["volume"].astype(float)
        return frame, dropped
