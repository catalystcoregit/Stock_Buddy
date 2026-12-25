"""Meta-labelling: estimates the probability that a trade opened on a given day would end in profit after costs.

A single stock rarely gives more than a handful of real signals, far too few to learn from. So the model is trained on
"what would have happened if we had entered here" for every past day, using the strategy's own target, stop and exits,
with the share of entry rules met that day as one of the features.

Leakage controls: features at bar i use data up to its close; training days all come before the test days; and a training
day is dropped unless its hypothetical trade had already closed before the first test day (purging).
"""
from __future__ import annotations

from typing import Any, Optional

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import roc_auc_score

from services.backtest_engine import Bars, Params, Signals, net_return, simulate_trade
from services.indicators import atr, bollinger, macd, rsi

MIN_TRAIN, MIN_TEST, MIN_CLASS = 150, 20, 15


def build_features(df: pd.DataFrame, sig: Signals) -> pd.DataFrame:
    c = df["close"]
    upper, _, lower = bollinger(c)
    hist = macd(c)[2]
    volume = df["volume"].fillna(0)
    out = pd.DataFrame({
        "rsi_14": rsi(c, 14),
        "volatility_20": c.pct_change(fill_method=None).rolling(20).std() * 100,
        "atr_pct": atr(df, 14) / c * 100,
        "trend_distance_50": (c / c.rolling(50).mean() - 1) * 100,
        "trend_distance_200": (c / c.rolling(200).mean() - 1) * 100,
        "volume_ratio": (volume / volume.rolling(20).mean().replace(0, np.nan)).fillna(1.0),  # neutral when volume is missing
        "band_position": ((c - lower) / (upper - lower).replace(0, np.nan)).fillna(0.5),
        "macd_hist_pct": hist / c * 100,
        "return_5": c.pct_change(5, fill_method=None) * 100,
        "return_20": c.pct_change(20, fill_method=None) * 100,
        "rules_met": np.mean(sig.conditions, axis=0) if sig.conditions else 0.0,
    })
    out.iloc[:200] = np.nan  # not enough history yet
    return out


def _classifier() -> tuple[Any, str]:
    try:
        from xgboost import XGBClassifier
        return XGBClassifier(n_estimators=150, max_depth=3, learning_rate=0.05, subsample=0.8, colsample_bytree=0.8, min_child_weight=5,
                             reg_lambda=2.0, eval_metric="logloss", random_state=42, n_jobs=2), "XGBoost"
    except Exception:  # not installed, or its native library cannot load on this machine
        return RandomForestClassifier(n_estimators=200, max_depth=5, min_samples_leaf=10, random_state=42, n_jobs=2), "RandomForest"


def _unavailable(reason: str) -> dict[str, Any]:
    return {"available": False, "reason": reason, "accuracy": None}


def score_trades(df: pd.DataFrame, bars: Bars, sig: Signals, p: Params, trades: list[dict[str, Any]]) -> dict[str, Any]:
    """Trains, measures out-of-sample accuracy, and writes `winProbability` into each trade the model did not train near."""
    n = len(df)
    first = next((i for i, d in enumerate(bars.date) if d >= p.start), n)
    features = build_features(df, sig)
    ready = features.notna().all(axis=1).to_numpy()

    label, closed_at = np.full(n, -1), np.full(n, n)
    for i in np.flatnonzero(ready[: n - 1]):
        fill, _, _, x = simulate_trade(bars, i + 1, p)
        if x.outcome != "End of Data":  # outcome not known yet
            label[i], closed_at[i] = int(net_return(fill, x, p) > 0), x.index

    index = np.arange(n)
    known = label >= 0

    def split(test_start: int) -> tuple[np.ndarray, np.ndarray]:
        return index[known & (index < test_start) & (closed_at < test_start)], index[known & (index >= test_start)]

    train, test = split(first)
    method = "trained only on days before the backtest period"
    if len(train) < MIN_TRAIN:
        usable = index[known]
        if len(usable) < MIN_TRAIN + MIN_TEST:
            return _unavailable(f"Only {len(usable)} usable days of history; at least {MIN_TRAIN + MIN_TEST} are needed to train the model.")
        train, test = split(int(usable[int(len(usable) * 0.7)]))
        method = "trained on the first 70% of the available days, tested on the rest"
    if len(train) < MIN_TRAIN or len(test) < MIN_TEST:
        return _unavailable("There is not enough history to train and test the model separately.")
    wins = int(label[train].sum())
    if min(wins, len(train) - wins) < MIN_CLASS:
        return _unavailable("Past outcomes with these settings are nearly all the same, so there is nothing for the model to learn.")

    model, name = _classifier()
    x_all = features.to_numpy(dtype=float)
    model.fit(x_all[train], label[train])
    test_start = int(test[0])
    scored = index[(index >= test_start) & ready]
    probability = dict(zip(scored.tolist(), model.predict_proba(x_all[scored])[:, 1].tolist()))

    truth = label[test]
    prob = np.array([probability[i] for i in test.tolist()])
    predicted = (prob >= 0.5).astype(int)
    majority = int(wins * 2 >= len(train))

    judged = correct = 0
    for t in trades:
        value: Optional[float] = probability.get(t["signalIndex"])
        if value is not None:
            t["winProbability"] = round(value, 3)
            if t["outcome"] != "End of Data":
                judged += 1
                correct += (value >= 0.5) == (t["pnl"] > 0)

    importance = sorted(zip(features.columns, (float(v) for v in model.feature_importances_)), key=lambda kv: -kv[1])
    return {
        "available": True, "model": name, "method": method,
        "accuracy": round(float((predicted == truth).mean()) * 100, 2),
        # what you would score by always predicting the more common past outcome: the number accuracy has to beat
        "baselineAccuracy": round(float((truth == majority).mean()) * 100, 2),
        "rocAuc": round(float(roc_auc_score(truth, prob)), 3) if 0 < truth.sum() < len(truth) else None,
        "tradeAccuracy": round(correct / judged * 100, 2) if judged else None, "tradesScored": judged,
        "trainSamples": len(train), "testSamples": len(test),
        "trainPeriod": [bars.date[int(train[0])], bars.date[int(train[-1])]], "testPeriod": [bars.date[test_start], bars.date[int(test[-1])]],
        "topFeatures": [{"name": k, "importance": round(v, 3)} for k, v in importance[:5]],
    }
