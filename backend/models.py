"""Request models and the pre-defined rule schema shared by the extractor, the API and the backtest engine."""
from __future__ import annotations

import re
from datetime import date
from typing import Annotated, Any, Literal, Optional

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

from services.risk import TradingStyle, style_for

RuleType = Literal["entry", "exit", "filter", "target", "stop_loss"]
Operator = Literal["<", "<=", ">", ">=", "=="]
Category = Literal["Value", "Growth", "Quality", "Technical", "Hybrid", "Momentum", "Mean Reversion"]

#: Computed from daily OHLCV, usable on either side of a condition.
TECHNICAL_METRICS = (
    "close", "open", "high", "low", "volume", "sma", "ema", "rsi", "macd", "macd_signal", "macd_hist",
    "bb_upper", "bb_middle", "bb_lower", "atr", "roc", "highest_high", "lowest_low", "volume_sma",
    "adx", "plus_di", "minus_di", "williams_r", "stoch_k", "stoch_d", "keltner_upper", "keltner_lower", "highest_close", "lowest_close",
)
#: Only a latest snapshot exists for these, so using them on past dates would be look-ahead. Never backtested.
FUNDAMENTAL_METRICS = ("pe_ratio", "pb_ratio", "roe", "debt_to_equity", "revenue_growth", "dividend_yield")
#: Rules that set a trade parameter instead of a condition. conflict_resolution: 0 = stop first, 1 = target first.
PARAMETER_METRICS = ("target_pct", "stop_loss_pct", "max_holding_days", "conflict_resolution")
METRICS = (*TECHNICAL_METRICS, *FUNDAMENTAL_METRICS, *PARAMETER_METRICS, "unsupported")

Metric = Literal[
    "close", "open", "high", "low", "volume", "sma", "ema", "rsi", "macd", "macd_signal", "macd_hist",
    "bb_upper", "bb_middle", "bb_lower", "atr", "roc", "highest_high", "lowest_low", "volume_sma",
    "adx", "plus_di", "minus_di", "williams_r", "stoch_k", "stoch_d", "keltner_upper", "keltner_lower", "highest_close", "lowest_close",
    "pe_ratio", "pb_ratio", "roe", "debt_to_equity", "revenue_growth", "dividend_yield",
    "target_pct", "stop_loss_pct", "max_holding_days", "conflict_resolution", "unsupported",
]
CompareMetric = Literal[
    "close", "open", "high", "low", "volume", "sma", "ema", "rsi", "macd", "macd_signal", "macd_hist",
    "bb_upper", "bb_middle", "bb_lower", "atr", "roc", "highest_high", "lowest_low", "volume_sma",
    "adx", "plus_di", "minus_di", "williams_r", "stoch_k", "stoch_d", "keltner_upper", "keltner_lower", "highest_close", "lowest_close",
]


def clean_text(value: Any) -> Any:
    """Drops control characters: Postgres refuses NUL, and the rest only serve to disguise text. Markup is kept as plain text; React escapes it."""
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", value) if isinstance(value, str) else value


Clean = BeforeValidator(clean_text)


class Rule(BaseModel):
    """One rule: `metric(period) operator value` or `metric(period) operator [value x] compare_metric(compare_period)`.

    `value_unit` carries optional modifiers as `key=value;key=value`:
      stddev=2.5   Bollinger Band width, or the ATR multiple of a Keltner Channel
      atr=10       ATR period of a Keltner Channel
      macd=12/26/9 MACD periods
      lag=1        the left side is read that many sessions before the signal day
      ago=3        the compared indicator is read that many sessions before the signal day
      cross=1      true only on the bar where the condition becomes true ("crosses above/below")
      basis=close  target/stop is checked on the closing price instead of the day's high/low
      fill=close   exit rule is filled at the close of the signal bar instead of the next open
    """

    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None
    rule_type: RuleType
    metric: Metric
    period: Optional[int] = Field(default=None, ge=1, le=1000)
    operator: Operator = ">="
    value: Optional[float] = Field(default=None, allow_inf_nan=False)
    value_unit: Optional[str] = Field(default=None, max_length=80)
    compare_metric: Optional[CompareMetric] = None
    compare_period: Optional[int] = Field(default=None, ge=1, le=1000)
    original_text: Annotated[str, Clean] = Field(min_length=1, max_length=1500)
    source_page: Optional[int] = Field(default=None, ge=1)
    confidence: float = Field(default=0.5, ge=0, le=1)
    ambiguous: bool = False
    ambiguity_note: Annotated[Optional[str], Clean] = Field(default=None, max_length=1000)
    user_acknowledged: bool = False

    def option(self, key: str) -> Optional[str]:
        for part in (self.value_unit or "").split(";"):
            name, _, value = part.partition("=")
            if name.strip() == key and value.strip():
                return value.strip()
        return None


class SaveRules(BaseModel):
    rules: list[Rule] = Field(max_length=60)
    confirm: bool = False


class ConfirmItem(BaseModel):
    """One strategy of a batch. Without `rules`, the saved ones are confirmed as they are."""
    model_config = ConfigDict(str_strip_whitespace=True)
    id: str = Field(min_length=1, max_length=64)
    name: Annotated[Optional[str], Clean] = Field(default=None, min_length=1, max_length=160)
    description: Annotated[Optional[str], Clean] = Field(default=None, max_length=2000)
    category: Optional[Category] = None
    rules: Optional[list[Rule]] = Field(default=None, max_length=60)


class ConfirmBatch(BaseModel):
    strategies: list[ConfirmItem] = Field(min_length=1, max_length=30)


class StrategyPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: Annotated[Optional[str], Clean] = Field(default=None, min_length=1, max_length=160)
    description: Annotated[Optional[str], Clean] = Field(default=None, max_length=2000)
    category: Optional[Category] = None


class PdfPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    title: Annotated[Optional[str], Clean] = Field(default=None, min_length=1, max_length=160)
    description: Annotated[Optional[str], Clean] = Field(default=None, max_length=2000)
    category: Optional[Category] = None


class BacktestRequest(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    #: What is tested: a confirmed strategy, or a saved PDF. Exactly one of the two.
    strategy_id: Optional[str] = Field(default=None, max_length=64)
    pdf_id: Optional[str] = Field(default=None, max_length=64)
    #: Which strategy of the saved PDF, counted from 0. None means the first one that can be tested.
    pdf_strategy: Optional[int] = Field(default=None, ge=0, le=50)
    symbol: str = Field(pattern=r"^[A-Za-z0-9.&_-]{1,30}$")
    exchange: str = Field(default="NSE", pattern=r"^[A-Za-z0-9 ._-]{1,30}$")
    start: date
    end: date
    initial_capital: float = Field(default=1_000_000, gt=0, le=1e12)
    #: Used only when risk_per_trade_pct is not given.
    position_pct: float = Field(default=20, gt=0, le=100)
    #: Percent of the account lost when a trade closes at its stop-loss. The position size is then worked out from the stop-loss that is really used.
    risk_per_trade_pct: Optional[float] = Field(default=None, gt=0, le=10)
    #: None means "use the value saved with the strategy".
    target_pct: Optional[float] = Field(default=None, gt=0, le=1000)
    stop_pct: Optional[float] = Field(default=None, gt=0, lt=100)
    #: 0 means "no time limit".
    max_hold_days: Optional[int] = Field(default=None, ge=0, le=2000)
    #: When given, its holding period wins over the document's. Without max_hold_days the style's own number of days is used.
    trading_style: Optional[TradingStyle] = None
    commission_pct: float = Field(default=0.1, ge=0, le=5)
    slippage_pct: float = Field(default=0.05, ge=0, le=5)
    ambiguous_bar: Optional[Literal["stop", "target"]] = None
    #: True when the user edited the document's exits: target_pct, stop_pct and ambiguous_bar then win over what a saved PDF states.
    use_custom_overrides: bool = False

    @model_validator(mode="after")
    def _check(self) -> "BacktestRequest":
        if bool(self.strategy_id) == bool(self.pdf_id):
            raise ValueError("Choose either a strategy or a saved PDF.")
        if self.start >= self.end:
            raise ValueError("Start date must be before the end date.")
        if self.start.year < 1980:
            raise ValueError("Start date is too early.")
        if self.trading_style and self.max_hold_days and style_for(self.max_hold_days) != self.trading_style:
            raise ValueError("The holding period does not match the trading style.")
        return self
