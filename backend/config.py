"""Settings, read once at start-up.

Precedence: process environment > backend/.env > ../.env.local > ../.env
Empty slots are ignored, so a half-filled backend/.env still falls back to the frontend's .env.local.
"""
from __future__ import annotations

import base64
import json
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Mapping, Optional

from dotenv import dotenv_values

BASE_DIR = Path(__file__).resolve().parent
ENV_FILES = (BASE_DIR / ".env", BASE_DIR.parent / ".env.local", BASE_DIR.parent / ".env")


class ApiError(Exception):
    """An error that is safe to show to the user. Rendered as {"error": {code, message, details}}."""

    def __init__(self, status: int, code: str, message: str, details: object = None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


def not_configured(service: str, variable: str) -> ApiError:
    return ApiError(503, "NOT_CONFIGURED", f"{service} is not configured. Add {variable} to backend/.env and restart the server.")


@dataclass(frozen=True)
class Settings:
    twelvedata_key: Optional[str]
    twelvedata_url: str
    twelvedata_rate_per_min: int
    groq_key: Optional[str]
    groq_model: str
    groq_url: str
    delta_key: Optional[str]
    delta_secret: Optional[str]
    delta_url: str
    supabase_url: Optional[str]
    supabase_key: Optional[str]          # used as the "apikey" on user-scoped calls
    supabase_service_key: Optional[str]  # only for the shared `stocks` reference table
    cors_origins: tuple[str, ...]
    data_dir: Path

    @property
    def use_supabase(self) -> bool:
        return bool(self.supabase_url and self.supabase_key)


def _is_service_key(key: Optional[str]) -> bool:
    if not key:
        return False
    if key.startswith("sb_secret_"):
        return True
    try:
        payload = key.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        return claims.get("role") == "service_role"
    except (IndexError, ValueError):
        return False


def load_settings(env: Optional[Mapping[str, Optional[str]]] = None) -> Settings:
    if env is None:
        merged: dict[str, Optional[str]] = {}
        for path in reversed(ENV_FILES):
            if path.exists():
                merged.update({k: v for k, v in dotenv_values(path, encoding="utf-8-sig").items() if v and v.strip()})
        merged.update(os.environ)
        env = merged

    def first(*names: str, default: Optional[str] = None) -> Optional[str]:
        for name in names:
            value = (env.get(name) or "").strip()
            if value:
                return value
        return default

    key = first("SUPABASE_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY")
    anon = first("NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
    service = next((k for k in (key, first("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY")) if _is_service_key(k)), None)
    origins = first("CORS_ORIGINS", default="http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173")
    return Settings(
        twelvedata_key=first("TWELVEDATA_API_KEY", "STOCK_API_KEY"),
        twelvedata_url=(first("TWELVEDATA_BASE_URL", "STOCK_API_BASE_URL", default="https://api.twelvedata.com") or "").rstrip("/"),
        twelvedata_rate_per_min=int(first("TWELVEDATA_RATE_PER_MIN", "STOCK_API_RATE_PER_MIN", default="8") or 8),
        groq_key=first("GROQ_API_KEY"),
        groq_model=first("GROQ_MODEL", default="openai/gpt-oss-120b") or "",
        groq_url=(first("GROQ_BASE_URL", default="https://api.groq.com/openai/v1") or "").rstrip("/"),
        delta_key=first("DELTA_EXCHANGE_API_KEY"),
        delta_secret=first("DELTA_EXCHANGE_API_SECRET"),
        delta_url=(first("DELTA_EXCHANGE_BASE_URL", default="https://api.india.delta.exchange") or "").rstrip("/"),
        supabase_url=(first("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/") or None,
        supabase_key=anon or key,
        supabase_service_key=service,
        cors_origins=tuple(o.strip() for o in (origins or "").split(",") if o.strip()),
        data_dir=Path(first("QUANTORA_DATA_DIR", default=str(BASE_DIR / "data")) or "data"),
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return load_settings()
