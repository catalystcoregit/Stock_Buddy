"""Turns the text of a saved PDF into trading logic without asking the user to review it.

The AI reads the text once, services/rules.py checks every rule, and the result is stored on the saved PDF, so later backtests start at once.
Nobody has reviewed these rules, so `warnings` says everything a reviewer would have been asked about.
"""
from __future__ import annotations

from typing import Any, Optional

from config import ApiError, Settings
from models import FUNDAMENTAL_METRICS, PARAMETER_METRICS, TECHNICAL_METRICS, Rule
from services.groq_extractor import Strategy
from services.rules import NEEDS_PERIOD

#: Raise this when the extractor or the rule checks change what a document compiles to. Every PDF is then read again on its next use.
VERSION = 1


def _usable(r: Rule) -> bool:
    """Whether the engine can calculate the rule as it was read."""
    if r.metric in PARAMETER_METRICS:
        return r.value is not None
    complete = (r.metric not in NEEDS_PERIOD or r.period) and (r.compare_metric not in NEEDS_PERIOD or r.compare_period) and (r.value is not None or r.compare_metric)
    return r.metric in TECHNICAL_METRICS and r.rule_type in ("entry", "filter", "exit") and bool(complete)


def _prepare(rule: Rule) -> Rule:
    r = rule.model_copy()
    limit = {"target_pct": 1000, "stop_loss_pct": 100}.get(r.metric)
    if r.value is not None and (limit and not 0 < r.value < limit or r.metric == "max_holding_days" and not 1 <= r.value <= 2000):
        r.value = None  # an impossible figure counts as "not stated", so the value of the form is used
    # An unclear rule that can be calculated is used as it was read, and named in the warnings. The rest stays out.
    r.user_acknowledged = r.ambiguous and _usable(r)
    return r


def compile_strategies(found: list[Strategy], warnings: list[str], settings: Settings, title: str) -> dict[str, Any]:
    strategies = [{"name": s.name or title, "rules": [_prepare(r).model_dump() for r in s.rules]} for s in found if s.rules]
    if not strategies:
        raise ApiError(422, "NO_RULES", "No trading rules were found in this PDF. Write each condition as its own sentence, such as “14-day RSI is below 30”, and upload it again.")
    return {"version": VERSION, "model": settings.groq_model, "strategies": strategies, "warnings": warnings}


def is_current(compiled: Any) -> bool:
    return isinstance(compiled, dict) and compiled.get("version") == VERSION and bool(compiled.get("strategies"))


def has_testable_entry(rules: list[Rule]) -> bool:
    return any(r.rule_type in ("entry", "filter") and _usable(r) for r in rules)


def custom_exits(saved: dict[str, Any], target: float, stop: float, conflict: Optional[str]) -> list[str]:
    """Each exit the document states that a run replaced, in words."""
    out = [f"{name} {used:g}% instead of {own:g}%" for name, own, used in (("target", saved["targetPct"], target), ("stop-loss", saved["stopLossPct"], stop)) if own is not None and own != used]
    if conflict and saved["conflictResolution"] and saved["conflictResolution"] != f"{conflict}_first":
        out.append(f"{conflict} first instead of {saved['conflictResolution'].replace('_', ' ')} when one candle hits both")
    return out


def reading_notes(rules: list[Rule], saved: dict[str, Any], target: float, stop: float, hold: Optional[int]) -> list[str]:
    """What the user should know about logic that was read automatically."""
    unclear = [r for r in rules if r.ambiguous and r.user_acknowledged]
    notes = []
    if unclear:
        notes.append(f"{len(unclear)} rule(s) in this PDF were unclear and were used as the AI read them: "
                     + "; ".join(f"“{r.original_text[:90]}”" + (f" ({r.ambiguity_note.strip()[:160]})" if r.ambiguity_note else "") for r in unclear[:4]))
    if any(r.metric in FUNDAMENTAL_METRICS for r in rules):
        notes.append("Fundamental rules are not used in backtests, because only today's value is available.")
    missing = [text for key, text in (("targetPct", f"target ({target:g}%)"), ("stopLossPct", f"stop-loss ({stop:g}%)")) if saved[key] is None]
    if missing:
        notes.append(f"This PDF does not state a percentage for the {' or the '.join(missing)}, so the value from the form was used.")
    if saved["maxHoldingDays"] is None and hold:
        notes.append(f"This PDF does not state a holding limit, so the {hold} trading day(s) chosen on the page were used.")
    return notes
