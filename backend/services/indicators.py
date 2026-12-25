"""Indicator series on daily candles. Every value at bar i uses bars up to and including i only."""
from __future__ import annotations

from typing import Optional

import numpy as np
import pandas as pd


def _wilder(series: pd.Series, period: int) -> pd.Series:
    """Wilder's smoothing: starts from the plain average of the first `period` values, then decays by 1/period."""
    start = int(series.notna().to_numpy().argmax()) + period - 1
    if start >= len(series):
        return pd.Series(np.nan, index=series.index)
    seeded = series.astype(float).copy()
    seeded.iloc[start] = series.iloc[start - period + 1: start + 1].mean()
    seeded.iloc[:start] = np.nan
    return seeded.ewm(alpha=1 / period, adjust=False).mean()


def rsi(close: pd.Series, period: int) -> pd.Series:
    delta = close.diff()
    gain, loss = _wilder(delta.clip(lower=0), period), _wilder(-delta.clip(upper=0), period)
    out = 100 - 100 / (1 + gain / loss.replace(0, np.nan))
    return out.mask((loss == 0) & (gain > 0), 100.0).mask((loss == 0) & (gain == 0), 50.0)


def atr(df: pd.DataFrame, period: int) -> pd.Series:
    prev = df["close"].shift()
    true_range = pd.concat([df["high"] - df["low"], (df["high"] - prev).abs(), (df["low"] - prev).abs()], axis=1).max(axis=1)
    return _wilder(true_range, period)


def macd(close: pd.Series, fast: int = 12, slow: int = 26, signal: int = 9) -> tuple[pd.Series, pd.Series, pd.Series]:
    line = close.ewm(span=fast, min_periods=fast, adjust=False).mean() - close.ewm(span=slow, min_periods=slow, adjust=False).mean()
    sig = line.ewm(span=signal, min_periods=signal, adjust=False).mean()
    return line, sig, line - sig


def bollinger(close: pd.Series, period: int = 20, width: float = 2.0) -> tuple[pd.Series, pd.Series, pd.Series]:
    mid, sd = close.rolling(period).mean(), close.rolling(period).std(ddof=0)
    return mid + width * sd, mid, mid - width * sd


def compute(df: pd.DataFrame, metric: str, period: Optional[int], stddev: float = 2.0, macd_periods: tuple[int, int, int] = (12, 26, 9)) -> pd.Series:
    close = df["close"]
    if metric in ("open", "high", "low", "close", "volume"):
        return df[metric]
    if metric.startswith("macd"):
        return dict(zip(("macd", "macd_signal", "macd_hist"), macd(close, *macd_periods)))[metric]
    if not period:
        raise ValueError(f"{metric} needs a period")
    if metric == "sma":
        return close.rolling(period).mean()
    if metric == "ema":
        return close.ewm(span=period, min_periods=period, adjust=False).mean()
    if metric == "rsi":
        return rsi(close, period)
    if metric == "atr":
        return atr(df, period)
    if metric == "roc":
        return close.pct_change(period, fill_method=None) * 100
    if metric.startswith("bb_"):
        return dict(zip(("bb_upper", "bb_middle", "bb_lower"), bollinger(close, period, stddev)))[metric]
    if metric == "highest_high":
        return df["high"].rolling(period).max().shift()
    if metric == "lowest_low":
        return df["low"].rolling(period).min().shift()
    if metric == "volume_sma":
        return df["volume"].rolling(period).mean().shift()
    raise ValueError(f"Unknown metric {metric}")
