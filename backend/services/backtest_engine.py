"""Deterministic long-only daily backtest.

No look-ahead: a signal uses data up to the close of bar i and is filled at the open of bar i+1. One position at a time.
`simulate_trade` is also what labels the ML training data, so the model learns exactly the outcome the backtest measures.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Optional

import numpy as np
import pandas as pd

from models import PARAMETER_METRICS, TECHNICAL_METRICS, Rule
from services.indicators import compute
from services.rules import describe


@dataclass(frozen=True)
class Params:
    start: str
    end: str
    initial_capital: float
    position_pct: float
    target_pct: float
    stop_pct: float
    max_hold: Optional[int]       # trading days after the entry day; None = no limit
    commission_pct: float
    slippage_pct: float
    ambiguous_bar: str = "stop"   # which level counts when one candle touches both
    exit_basis: str = "intraday"  # "intraday" = high/low touch, "close" = closing price only
    same_day: bool = False        # close every trade by the close of its entry day


@dataclass(frozen=True)
class Bars:
    date: list[str]
    open: list[float]
    high: list[float]
    low: list[float]
    close: list[float]
    exit_at_close: list[bool]
    exit_next_open: list[bool]


@dataclass(frozen=True)
class Exit:
    index: int
    raw_price: float
    outcome: str
    both_hit: bool = False


@dataclass
class Signals:
    entry: np.ndarray
    exit_at_close: np.ndarray
    exit_next_open: np.ndarray
    conditions: list[np.ndarray]
    used: list[str]
    skipped: list[str]
    skipped_entry: int


# ---------- rules -> signals ----------
def _series(df: pd.DataFrame, rule: Rule, metric: str, period: Optional[int], shift: str) -> np.ndarray:
    periods = tuple(int(x) for x in (rule.option("macd") or "12/26/9").split("/"))
    series = compute(df, metric, period, float(rule.option("stddev") or 2), periods, int(rule.option("atr") or 10))  # type: ignore[arg-type]
    # only ever looks back: a negative shift would read the future
    return series.shift(max(0, int(rule.option(shift) or 0))).to_numpy(dtype=float)


def evaluate_rule(df: pd.DataFrame, rule: Rule) -> np.ndarray:
    left = _series(df, rule, rule.metric, rule.period, "lag")
    if rule.compare_metric:
        right = _series(df, rule, rule.compare_metric, rule.compare_period, "ago") * (rule.value if rule.value is not None else 1.0)
    else:
        right = np.full(len(df), rule.value, dtype=float)
    known = ~(np.isnan(left) | np.isnan(right))
    with np.errstate(invalid="ignore"):
        result = {"<": left < right, "<=": left <= right, ">": left > right, ">=": left >= right, "==": np.isclose(left, right)}[rule.operator] & known
    if rule.option("cross"):
        previous, was_known = np.roll(result, 1), np.roll(known, 1)
        previous[0] = was_known[0] = False
        result = result & was_known & ~previous
    return result


def build_signals(df: pd.DataFrame, rules: list[Rule]) -> Signals:
    n = len(df)
    conditions, used, skipped, skipped_entry = [], [], [], 0
    at_close, next_open = np.zeros(n, bool), np.zeros(n, bool)
    for r in rules:
        if r.metric in PARAMETER_METRICS:
            continue
        usable = r.metric in TECHNICAL_METRICS and r.rule_type in ("entry", "filter", "exit") and (not r.ambiguous or r.user_acknowledged)
        if usable:
            try:
                hits = evaluate_rule(df, r)
            except (ValueError, ZeroDivisionError, OverflowError):  # an impossible indicator setting: the rule is reported as left out
                usable = False
        if not usable:
            skipped.append(r.original_text)
            skipped_entry += r.rule_type in ("entry", "filter")
            continue
        used.append(describe(r))
        if r.rule_type == "exit":  # any exit rule closes the trade
            if r.option("fill") == "close":
                at_close |= hits
            else:
                next_open |= hits
        else:                      # every entry and filter rule must hold
            conditions.append(hits)
    entry = np.logical_and.reduce(conditions) if conditions else np.zeros(n, bool)
    return Signals(entry, at_close, next_open, conditions, list(dict.fromkeys(used)), list(dict.fromkeys(skipped)), skipped_entry)


def to_bars(df: pd.DataFrame, sig: Signals) -> Bars:
    return Bars(df["date"].tolist(), *(df[c].tolist() for c in ("open", "high", "low", "close")), sig.exit_at_close.tolist(), sig.exit_next_open.tolist())


# ---------- one trade ----------
def simulate_trade(b: Bars, e: int, p: Params) -> tuple[float, float, float, Exit]:
    """Opens at the open of bar `e`. Returns (entry fill, target price, stop price, exit)."""
    fill = b.open[e] * (1 + p.slippage_pct / 100)
    target, stop = fill * (1 + p.target_pct / 100), fill * (1 - p.stop_pct / 100)
    last = len(b.close) - 1
    for j in range(e, last + 1):
        o, h, l, c = b.open[j], b.high[j], b.low[j], b.close[j]
        if j > e and b.exit_next_open[j - 1]:
            return fill, target, stop, Exit(j, o, "Signal Exit")
        if p.exit_basis == "close":
            if c <= stop:
                return fill, target, stop, Exit(j, c, "Stop Loss")
            if c >= target:
                return fill, target, stop, Exit(j, c, "Target Hit")
        else:
            if j > e and o <= stop:  # gapped through the level: filled at the open, not at the level
                return fill, target, stop, Exit(j, o, "Stop Loss")
            if j > e and o >= target:
                return fill, target, stop, Exit(j, o, "Target Hit")
            hit_stop, hit_target = l <= stop, h >= target
            if hit_stop and (not hit_target or p.ambiguous_bar == "stop"):
                return fill, target, stop, Exit(j, stop, "Stop Loss", hit_target)
            if hit_target:
                return fill, target, stop, Exit(j, target, "Target Hit", hit_stop)
        if b.exit_at_close[j]:
            return fill, target, stop, Exit(j, c, "Signal Exit")
        if p.same_day or (p.max_hold and j - e >= p.max_hold):
            return fill, target, stop, Exit(j, c, "Time Exit")
    return fill, target, stop, Exit(last, b.close[last], "End of Data")


def net_return(fill: float, x: Exit, p: Params) -> float:
    out, com = x.raw_price * (1 - p.slippage_pct / 100), p.commission_pct / 100
    return (out * (1 - com) - fill * (1 + com)) / fill


# ---------- whole backtest ----------
def run_backtest(df: pd.DataFrame, sig: Signals, p: Params) -> dict[str, Any]:
    """`df` must hold warm-up history before p.start and nothing after p.end."""
    b, n = to_bars(df, sig), len(df)
    first = next((i for i, d in enumerate(b.date) if d >= p.start), n)
    slip, com = p.slippage_pct / 100, p.commission_pct / 100
    cash, trades = p.initial_capital, []
    value = np.full(n, np.nan)  # end-of-day account value
    too_small = 0
    i = first
    while i < n:
        value[i] = cash
        if i + 1 >= n or not sig.entry[i]:
            i += 1
            continue
        e = i + 1
        fill, target, stop, x = simulate_trade(b, e, p)
        qty = math.floor(cash * p.position_pct / 100 / (fill * (1 + com)))
        if qty < 1:
            too_small += 1
            i += 1
            continue
        entry_fee = qty * fill * com
        held_cash = cash - qty * fill - entry_fee
        for j in range(e, x.index):
            value[j] = held_cash + qty * b.close[j]
        out = x.raw_price * (1 - slip)
        exit_fee = qty * out * com
        cash = held_cash + qty * out - exit_fee
        pnl = (out - fill) * qty - entry_fee - exit_fee
        trades.append({
            "tradeNo": len(trades) + 1, "signalDate": b.date[i], "signalIndex": i, "entryDate": b.date[e], "exitDate": b.date[x.index],
            "entryPrice": round(fill, 2), "exitPrice": round(out, 2), "targetPrice": round(target, 2), "stopPrice": round(stop, 2),
            "quantity": qty, "fees": round(entry_fee + exit_fee, 2), "pnl": round(pnl, 2), "returnPct": round(pnl / (qty * fill) * 100, 2),
            "outcome": x.outcome, "holdDays": x.index - e, "bothHitSameBar": x.both_hit, "winProbability": None,
        })
        i = x.index  # the exit bar's own close may trigger the next entry
    equity = [{"date": b.date[k], "equity": round(float(value[k]), 2)} for k in range(first, n)]
    return {
        "trades": trades, "equity": equity, "metrics": metrics(trades, equity, p.initial_capital, cash),
        "drawdown": drawdown_series(equity, p.initial_capital), "monthlyReturns": monthly_returns(equity, p.initial_capital),
        "prices": [{"date": b.date[k], "close": round(b.close[k], 2)} for k in range(first, n)], "tooSmall": too_small,
    }


def drawdown_series(equity: list[dict[str, Any]], capital: float) -> list[dict[str, Any]]:
    peak, out = capital, []
    for row in equity:
        peak = max(peak, row["equity"])
        out.append({"date": row["date"], "drawdown": round(row["equity"] - peak, 2), "drawdownPct": round((row["equity"] / peak - 1) * 100, 2)})
    return out


def monthly_returns(equity: list[dict[str, Any]], capital: float) -> list[dict[str, Any]]:
    """Change in account value over each calendar month, open positions included."""
    ends: dict[str, float] = {}
    for row in equity:
        ends[row["date"][:7]] = row["equity"]
    out, previous = [], capital
    for month, end in ends.items():
        out.append({"month": month, "ret": round((end / previous - 1) * 100, 2), "pnl": round(end - previous, 2)})
        previous = end
    return out


def metrics(trades: list[dict[str, Any]], equity: list[dict[str, Any]], capital: float, final: float) -> dict[str, Any]:
    n = len(trades)
    wins, losses = [t["pnl"] for t in trades if t["pnl"] > 0], [-t["pnl"] for t in trades if t["pnl"] < 0]
    avg_win, avg_loss = sum(wins) / len(wins) if wins else 0.0, sum(losses) / len(losses) if losses else 0.0
    dd = drawdown_series(equity, capital)

    def pct(count: int) -> float:
        return round(count / n * 100, 2) if n else 0.0

    return {
        "totalTrades": n, "winningTrades": len(wins), "losingTrades": len(losses), "breakevenTrades": n - len(wins) - len(losses),
        "winRate": pct(len(wins)), "lossRate": pct(len(losses)),
        "targetHitRate": pct(sum(t["outcome"] == "Target Hit" for t in trades)), "stopHitRate": pct(sum(t["outcome"] == "Stop Loss" for t in trades)),
        "netPnl": round(final - capital, 2), "returnPct": round((final / capital - 1) * 100, 2), "finalEquity": round(final, 2),
        "avgProfit": round(avg_win, 2), "avgLoss": round(avg_loss, 2),
        "maxDrawdown": round(-min((d["drawdown"] for d in dd), default=0.0), 2), "maxDrawdownPct": round(-min((d["drawdownPct"] for d in dd), default=0.0), 2),
        # undefined (not zero) when there are no wins or no losses to compare
        "riskReward": round(avg_win / avg_loss, 2) if wins and losses else None,
        "profitFactor": round(sum(wins) / sum(losses), 2) if losses else None,
        "totalFees": round(sum(t["fees"] for t in trades), 2), "avgHoldDays": round(sum(t["holdDays"] for t in trades) / n, 1) if n else 0.0,
    }
