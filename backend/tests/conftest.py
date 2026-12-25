import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from config import load_settings  # noqa: E402
from models import Rule  # noqa: E402

DEMO = Path(__file__).resolve().parents[2] / "catalyst_core" / "data"


@pytest.fixture
def settings(tmp_path):
    return load_settings({"GROQ_API_KEY": "test", "TWELVEDATA_API_KEY": "test", "QUANTORA_DATA_DIR": str(tmp_path)})


def rule(**kw) -> Rule:
    return Rule(**{"rule_type": "entry", "metric": "close", "operator": ">", "original_text": "text", "confidence": 1.0, **kw})


def frame(rows, start="2024-01-01") -> pd.DataFrame:
    """rows of (open, high, low, close) on consecutive days."""
    first = date.fromisoformat(start)
    return pd.DataFrame([{"date": (first + timedelta(days=i)).isoformat(), "open": float(o), "high": float(h), "low": float(l), "close": float(c), "volume": 1000.0}
                         for i, (o, h, l, c) in enumerate(rows)])


def random_walk(n=1400, seed=3, start="2020-01-01") -> pd.DataFrame:
    rng, first = np.random.default_rng(seed), date.fromisoformat(start)
    close = 1000 * np.exp(np.cumsum(rng.normal(0.0004, 0.015, n)))
    open_ = np.concatenate([[1000], close[:-1]]) * (1 + rng.normal(0, 0.003, n))
    high, low = np.maximum(open_, close) * (1 + abs(rng.normal(0, 0.005, n))), np.minimum(open_, close) * (1 - abs(rng.normal(0, 0.005, n)))
    days, d = [], first
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d.isoformat())
        d += timedelta(days=1)
    return pd.DataFrame({"date": days, "open": open_, "high": high, "low": low, "close": close, "volume": rng.integers(1e5, 1e6, n).astype(float)})

