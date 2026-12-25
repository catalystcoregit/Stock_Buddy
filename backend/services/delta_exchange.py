"""Delta Exchange (India) REST client, prepared for future use. Nothing in Quantora calls it yet.

Public data works without keys. Order methods build and sign real requests but refuse to send them unless the client is
created with trading_enabled=True, so no code path can place an order by accident.

    from config import get_settings
    delta = DeltaExchangeClient.from_settings(get_settings())
    delta.ticker("BTCUSD")
"""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any, Literal, Optional
from urllib.parse import quote, urlencode

import httpx

from config import ApiError, Settings, not_configured

RESOLUTIONS = ("1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "1d", "1w")


def sign(secret: str, method: str, timestamp: str, path: str, query: str = "", body: str = "") -> str:
    """HMAC-SHA256 hex digest of method + timestamp + path + query string (with "?") + body."""
    return hmac.new(secret.encode(), f"{method}{timestamp}{path}{query}{body}".encode(), hashlib.sha256).hexdigest()


class DeltaExchangeClient:
    def __init__(self, api_key: Optional[str] = None, api_secret: Optional[str] = None,
                 base_url: str = "https://api.india.delta.exchange", trading_enabled: bool = False,
                 client: Optional[httpx.Client] = None):
        self.api_key, self.api_secret = api_key, api_secret
        self.base_url = base_url.rstrip("/")
        self.trading_enabled = trading_enabled
        self.http = client or httpx.Client(timeout=15)

    @classmethod
    def from_settings(cls, settings: Settings, **kwargs: Any) -> "DeltaExchangeClient":
        return cls(settings.delta_key, settings.delta_secret, settings.delta_url, **kwargs)

    def _request(self, method: str, path: str, params: Optional[dict[str, Any]] = None, body: Optional[dict[str, Any]] = None, auth: bool = False) -> Any:
        params = {k: v for k, v in (params or {}).items() if v is not None}
        query = f"?{urlencode(params)}" if params else ""
        payload = json.dumps(body, separators=(",", ":")) if body is not None else ""
        headers = {"Accept": "application/json", "User-Agent": "quantora-python-client"}
        if payload:
            headers["Content-Type"] = "application/json"
        if auth:
            if not self.api_key or not self.api_secret:
                raise not_configured("Delta Exchange", "DELTA_EXCHANGE_API_KEY and DELTA_EXCHANGE_API_SECRET")
            timestamp = str(int(time.time()))  # signatures expire after about 5 seconds
            headers.update({"api-key": self.api_key, "timestamp": timestamp, "signature": sign(self.api_secret, method, timestamp, path, query, payload)})
        try:
            res = self.http.request(method, f"{self.base_url}{path}{query}", content=payload or None, headers=headers)
            data = res.json()
        except httpx.HTTPError as exc:
            raise ApiError(502, "DELTA_UNREACHABLE", "Could not reach Delta Exchange.") from exc
        except ValueError as exc:
            raise ApiError(502, "DELTA_ERROR", f"Delta Exchange sent an unreadable answer (HTTP {res.status_code}).") from exc
        if not res.is_success or not data.get("success", False):
            error = data.get("error") or {}
            code = error.get("code") if isinstance(error, dict) else error
            raise ApiError(502, "DELTA_ERROR", f"Delta Exchange error: {code or res.status_code}", error)
        return data.get("result")

    # ---- public market data ----
    def products(self) -> list[dict[str, Any]]:
        return self._request("GET", "/v2/products")

    def ticker(self, symbol: str) -> dict[str, Any]:
        return self._request("GET", f"/v2/tickers/{quote(symbol, safe='')}")

    def candles(self, symbol: str, resolution: str, start: int, end: int) -> list[dict[str, Any]]:
        """OHLCV candles between two Unix timestamps in seconds, oldest first."""
        if resolution not in RESOLUTIONS:
            raise ValueError(f"resolution must be one of {', '.join(RESOLUTIONS)}")
        rows = self._request("GET", "/v2/history/candles", {"symbol": symbol, "resolution": resolution, "start": int(start), "end": int(end)})
        return sorted(rows or [], key=lambda r: r["time"])

    # ---- account (read-only, signed) ----
    def balances(self) -> Any:
        return self._request("GET", "/v2/wallet/balances", auth=True)

    def positions(self) -> Any:
        return self._request("GET", "/v2/positions/margined", auth=True)

    def open_orders(self, product_id: Optional[int] = None) -> Any:
        return self._request("GET", "/v2/orders", {"product_ids": product_id, "state": "open"}, auth=True)

    # ---- trading (disabled by default) ----
    def _require_trading(self) -> None:
        if not self.trading_enabled:
            raise ApiError(403, "TRADING_DISABLED", "Live trading is switched off. Create the client with trading_enabled=True to send orders.")

    def place_order(self, product_id: int, side: Literal["buy", "sell"], size: int, order_type: Literal["limit_order", "market_order"] = "limit_order",
                    limit_price: Optional[float] = None, reduce_only: bool = False, client_order_id: Optional[str] = None) -> Any:
        self._require_trading()
        if size <= 0:
            raise ValueError("size must be positive")
        if order_type == "limit_order" and limit_price is None:
            raise ValueError("limit_price is required for a limit order")
        body: dict[str, Any] = {"product_id": product_id, "side": side, "size": size, "order_type": order_type, "reduce_only": reduce_only}
        if order_type == "limit_order":
            body["limit_price"] = str(limit_price)
        if client_order_id:
            body["client_order_id"] = client_order_id
        return self._request("POST", "/v2/orders", body=body, auth=True)

    def cancel_order(self, order_id: int, product_id: int) -> Any:
        self._require_trading()
        return self._request("DELETE", "/v2/orders", body={"id": order_id, "product_id": product_id}, auth=True)
