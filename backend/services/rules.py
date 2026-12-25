"""Deterministic validation of rules against the pre-defined schema (nothing here trusts the language model)."""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional

from models import FUNDAMENTAL_METRICS, PARAMETER_METRICS, Rule

DEFAULT_PERIOD = {"rsi": 14, "atr": 14, "bb_upper": 20, "bb_middle": 20, "bb_lower": 20}
NEEDS_PERIOD = {"sma", "ema", "highest_high", "lowest_low", "volume_sma", "roc"}
NO_PERIOD = {"close", "open", "high", "low", "volume", "macd", "macd_signal", "macd_hist"}
FORCED_TYPE = {"target_pct": "target", "stop_loss_pct": "stop_loss", "max_holding_days": "exit", "conflict_resolution": "exit"}
_BOUNDED = {"rsi": (0, 100)}


_NAMES = {
    "close": "Close", "open": "Open", "high": "High", "low": "Low", "volume": "Volume", "sma": "SMA", "ema": "EMA", "rsi": "RSI", "macd": "MACD",
    "macd_signal": "MACD signal", "macd_hist": "MACD histogram", "bb_upper": "Upper Bollinger", "bb_middle": "Middle Bollinger", "bb_lower": "Lower Bollinger",
    "atr": "ATR", "roc": "Price change %", "highest_high": "Highest high", "lowest_low": "Lowest low", "volume_sma": "Average volume",
}


def describe(rule: Rule) -> str:
    """The condition the engine really applies, which can differ from the document once the user edits a rule."""
    def side(metric: str, period: Optional[int]) -> str:
        return _NAMES.get(metric, metric) + (f"({period})" if period else "")

    operator = ("crosses above" if rule.operator[0] == ">" else "crosses below") if rule.option("cross") else rule.operator
    if rule.compare_metric:
        factor = f"{rule.value:g} × " if rule.value not in (None, 1) else ""
        right = factor + side(rule.compare_metric, rule.compare_period)
    else:
        right = f"{rule.value:g}" if rule.value is not None else "?"
    return f"{rule.rule_type.capitalize()}: {side(rule.metric, rule.period)} {operator} {right}"


def normalize_rule(rule: Rule) -> Rule:
    """Fixes rule types, fills industry-standard defaults and flags whatever cannot be evaluated with certainty."""
    r = rule.model_copy()
    notes: list[str] = [r.ambiguity_note] if r.ambiguous and r.ambiguity_note else []
    flagged = r.ambiguous

    def flag(note: str) -> None:
        nonlocal flagged
        flagged = True
        notes.append(note)

    r.rule_type = FORCED_TYPE.get(r.metric, r.rule_type)  # type: ignore[assignment]
    if r.metric in NO_PERIOD:
        r.period = None
    if r.compare_metric is None or r.compare_metric in NO_PERIOD:
        r.compare_period = None
    r.period = r.period or DEFAULT_PERIOD.get(r.metric)
    if r.compare_metric:
        r.compare_period = r.compare_period or DEFAULT_PERIOD.get(r.compare_metric)

    if r.metric == "unsupported":
        flag("This condition is outside the supported rule set. Change it to a supported metric or delete it.")
    elif r.metric in PARAMETER_METRICS:
        r.compare_metric = r.compare_period = r.period = None
        r.operator = "==" if r.metric == "conflict_resolution" else ">="
        if r.metric == "conflict_resolution":
            if r.value not in (0, 1):
                flag("Choose 0 (stop first) or 1 (target first).")
        elif r.value is None:
            flag("No numeric value was found.")
        elif r.metric == "max_holding_days":
            if r.value < 1 or r.value != int(r.value):
                flag("Holding period must be a whole number of trading days.")
        elif not 0 < r.value < (1000 if r.metric == "target_pct" else 100):
            flag("Percentage is out of range.")
    else:
        if r.rule_type in ("target", "stop_loss"):
            flag("Targets and stop-losses must be a percentage from the entry price.")
        if r.metric in NEEDS_PERIOD and not r.period:
            flag("The indicator period is not specified.")
        if r.compare_metric in NEEDS_PERIOD and not r.compare_period:
            flag("The comparison indicator's period is not specified.")
        if r.value is None and not r.compare_metric:
            flag("No numeric threshold was found.")
        low, high = _BOUNDED.get(r.metric, (None, None))
        if low is not None and high is not None and r.value is not None and not r.compare_metric and not low <= r.value <= high:
            flag(f"{r.metric.upper()} must be between {low} and {high}.")
        if r.metric in FUNDAMENTAL_METRICS:
            notes.append("Fundamental rules are not used in backtests, because only today's value is available.")
            flagged = True
    if r.confidence < 0.6:
        flag("Low extraction confidence.")

    r.confidence = round(r.confidence, 2)
    r.ambiguous = flagged
    r.ambiguity_note = " ".join(dict.fromkeys(notes))[:1000] or None if flagged else None
    return r


def normalize_all(rules: Iterable[Rule]) -> list[Rule]:
    out = [normalize_rule(r) for r in rules]
    for metric in PARAMETER_METRICS:
        same = [r for r in out if r.metric == metric]
        if len({r.value for r in same}) > 1:
            for r in same[1:]:
                r.ambiguous = True
                r.ambiguity_note = f"{r.ambiguity_note or ''} More than one value was found; only the first is used.".strip()
    return out


def confirmation_problems(rules: list[Rule]) -> list[str]:
    problems = []
    for i, r in enumerate(rules, 1):
        if r.metric == "unsupported":
            problems.append(f'Rule {i} ("{r.original_text[:60]}") is not supported. Edit or delete it.')
        elif r.ambiguous and not r.user_acknowledged:
            problems.append(f"Rule {i} needs review: {r.ambiguity_note}")
        elif r.metric not in PARAMETER_METRICS and r.value is None and not r.compare_metric:
            problems.append(f"Rule {i} has no threshold.")
        elif r.metric in PARAMETER_METRICS and r.value is None:
            problems.append(f"Rule {i} has no value.")
    if not any(r.rule_type in ("entry", "filter") for r in rules):
        problems.append("At least one entry or filter rule is required.")
    return problems


def _squash(text: str) -> str:
    return re.sub(r"[^\w%<>=.]+", "", text.lower())


def quote_in_source(quote: str, source: str) -> bool:
    return bool(_squash(quote)) and _squash(quote) in _squash(source)


def strategy_params(rules: Iterable[Rule]) -> dict[str, Any]:
    """The trade parameters a strategy was saved with. None = the document does not define it."""
    rules = list(rules)

    def value(metric: str) -> Optional[float]:
        return next((r.value for r in rules if r.metric == metric and r.value is not None), None)

    hold, conflict = value("max_holding_days"), value("conflict_resolution")
    on_close = any(r.metric in ("target_pct", "stop_loss_pct") and r.option("basis") == "close" for r in rules)
    return {
        "targetPct": value("target_pct"),
        "stopLossPct": value("stop_loss_pct"),
        "maxHoldingDays": int(hold) if hold else None,
        "conflictResolution": None if conflict is None else ("target_first" if conflict == 1 else "stop_first"),
        "exitBasis": "close" if on_close else "intraday",
    }
