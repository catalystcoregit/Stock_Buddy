"""Risk-based position size and trading styles. src/lib/risk.ts shows the same numbers on the page before the run."""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Literal, Optional

TradingStyle = Literal["intraday", "swing", "positional"]
STYLES: dict[str, tuple[str, int]] = {"intraday": ("Intraday", 1), "swing": ("Swing Trading", 10), "positional": ("Positional Trading", 60)}


def position_size(risk_pct: float, stop_pct: float) -> float:
    """Percent of the account to invest so that a trade closed at its stop-loss loses `risk_pct`. Rounded like toFixed(2) in the browser."""
    return min(100.0, float(Decimal(risk_pct / stop_pct * 100).quantize(Decimal("0.01"), ROUND_HALF_UP)))


def style_for(days: int) -> str:
    return "intraday" if days <= 1 else "swing" if days <= 20 else "positional"


def holding_notes(style: str, days: int, document_days: Optional[int]) -> list[str]:
    """What a trading style changes compared with the document."""
    name = STYLES[style][0]
    if style == "intraday":
        limit = f" The document allows {document_days} trading day(s)." if document_days else ""
        return [f"Intraday was approximated with daily candles: each trade opens at the day's open and closes the same day, at the target, the stop-loss or the closing price.{limit}"]
    if document_days and document_days != days:
        return [f"The document allows {document_days} trading day(s). This backtest used {days}, because {name} was chosen."]
    return []
