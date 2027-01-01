"""Deterministic validation of rules against the pre-defined schema (nothing here trusts the language model)."""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional

from models import FUNDAMENTAL_METRICS, PARAMETER_METRICS, TECHNICAL_METRICS, Rule

DEFAULT_PERIOD = {"rsi": 14, "atr": 14, "bb_upper": 20, "bb_middle": 20, "bb_lower": 20,
                  "adx": 14, "plus_di": 14, "minus_di": 14, "williams_r": 14, "stoch_k": 14, "stoch_d": 14, "keltner_upper": 20, "keltner_lower": 20}
NEEDS_PERIOD = {"sma", "ema", "highest_high", "lowest_low", "volume_sma", "roc", "highest_close", "lowest_close"}
NO_PERIOD = {"close", "open", "high", "low", "volume", "macd", "macd_signal", "macd_hist"}
FORCED_TYPE = {"target_pct": "target", "stop_loss_pct": "stop_loss", "max_holding_days": "exit", "conflict_resolution": "exit"}
_BOUNDED = {"rsi": (0, 100), "adx": (0, 100), "plus_di": (0, 100), "minus_di": (0, 100), "stoch_k": (0, 100), "stoch_d": (0, 100), "williams_r": (-100, 0)}


_NAMES = {
    "close": "Close", "open": "Open", "high": "High", "low": "Low", "volume": "Volume", "sma": "SMA", "ema": "EMA", "rsi": "RSI", "macd": "MACD",
    "macd_signal": "MACD signal", "macd_hist": "MACD histogram", "bb_upper": "Upper Bollinger", "bb_middle": "Middle Bollinger", "bb_lower": "Lower Bollinger",
    "atr": "ATR", "roc": "Price change %", "highest_high": "Highest high", "lowest_low": "Lowest low", "volume_sma": "Average volume",
    "adx": "ADX", "plus_di": "+DI", "minus_di": "-DI", "williams_r": "Williams %R", "stoch_k": "Stochastic %K", "stoch_d": "Stochastic %D",
    "keltner_upper": "Upper Keltner", "keltner_lower": "Lower Keltner", "highest_close": "Highest close", "lowest_close": "Lowest close",
}


def describe(rule: Rule) -> str:
    """The condition the engine really applies, which can differ from the document once the user edits a rule."""
    def side(metric: str, period: Optional[int], shift: str) -> str:
        earlier = rule.option(shift)
        return _NAMES.get(metric, metric) + (f"({period})" if period else "") + (f" {earlier} session(s) earlier" if earlier else "")

    operator = ("crosses above" if rule.operator[0] == ">" else "crosses below") if rule.option("cross") else rule.operator
    if rule.compare_metric:
        factor = f"{rule.value:g} × " if rule.value not in (None, 1) else ""
        right = factor + side(rule.compare_metric, rule.compare_period, "ago")
    else:
        right = f"{rule.value:g}" if rule.value is not None else "?"
    return f"{rule.rule_type.capitalize()}: {side(rule.metric, rule.period, 'lag')} {operator} {right}"


def share_stochastic_lookback(r: Rule) -> Rule:
    """%D is the 3-day average of %K, so both lines have %K's lookback. Documents write %D as "3-day", which is its smoothing, not a lookback."""
    if r.metric == "stoch_k" and r.compare_metric == "stoch_d":
        r.compare_period = r.period
    elif r.metric == "stoch_d" and r.compare_metric == "stoch_k":
        r.period = r.compare_period
    return r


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
    share_stochastic_lookback(r)

    for key, shown in (("lag", r.metric), ("ago", r.compare_metric)):
        earlier = r.option(key)
        if earlier and not (shown in TECHNICAL_METRICS and earlier.isdecimal() and 1 <= int(earlier) <= 250):
            r.value_unit = ";".join(p for p in (r.value_unit or "").split(";") if p.partition("=")[0].strip() != key) or None
            flag("The number of sessions earlier must be a whole number from 1 to 250.")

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


_IMPOSSIBLE = "It can never be true together with another entry rule, so there would be no trades. Compare both with your document."


def _never_together(a: Rule, b: Rule) -> bool:
    """True for "high < X" with "close > X" (or "low > X" with "close < X") on the same day: a close is never outside the day's range."""
    same_right = (a.compare_metric, a.compare_period, a.value or 1, a.option("ago")) == (b.compare_metric, b.compare_period, b.value or 1, b.option("ago"))
    if not a.compare_metric or not same_right or a.option("lag") != b.option("lag") or a.option("cross") or b.option("cross"):
        return False
    inside = {"open", "high", "low", "close"}
    return b.metric in inside and (a.metric == "high" and a.operator == "<" and b.operator in (">", ">=") or a.metric == "low" and a.operator == ">" and b.operator in ("<", "<="))


def normalize_all(rules: Iterable[Rule]) -> list[Rule]:
    out = [normalize_rule(r) for r in rules]
    for metric in PARAMETER_METRICS:
        same = [r for r in out if r.metric == metric]
        if len({r.value for r in same}) > 1:
            for r in same[1:]:
                r.ambiguous = True
                r.ambiguity_note = f"{r.ambiguity_note or ''} More than one value was found; only the first is used.".strip()
    entry = [r for r in out if r.rule_type in ("entry", "filter")]
    for a in entry:
        for b in entry:
            if _never_together(a, b):
                for r in (a, b):
                    r.ambiguous = True
                    if _IMPOSSIBLE not in (r.ambiguity_note or ""):
                        r.ambiguity_note = f"{r.ambiguity_note or ''} {_IMPOSSIBLE}".strip()
    return out


def confirmation_problems(rules: list[Rule]) -> list[str]:
    problems = []
    for i, r in enumerate(rules, 1):
        if r.metric == "unsupported":
            if not r.user_acknowledged:  # acknowledged: it stays with the strategy and every backtest reports it as left out
                problems.append(f'Rule {i} ("{r.original_text[:60]}") cannot be tested. Edit it, delete it, or choose to leave it out of backtests.')
        elif r.ambiguous and not r.user_acknowledged:
            problems.append(f"Rule {i} needs review: {r.ambiguity_note}")
        elif r.metric not in PARAMETER_METRICS and r.value is None and not r.compare_metric:
            problems.append(f"Rule {i} has no threshold.")
        elif r.metric in PARAMETER_METRICS and r.value is None:
            problems.append(f"Rule {i} has no value.")
    entries = [r for r in rules if r.rule_type in ("entry", "filter")]
    if not entries:
        problems.append("At least one entry or filter rule is required.")
    elif all(r.metric == "unsupported" for r in entries):
        problems.append("None of the entry rules can be tested. Edit at least one of them.")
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
