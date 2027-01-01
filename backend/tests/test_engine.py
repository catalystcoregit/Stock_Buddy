import numpy as np
import pandas as pd
import pytest

from conftest import frame, random_walk, rule
from services.backtest_engine import Params, build_signals, run_backtest, to_bars
from services.indicators import compute
from services.ml_model import score_trades
from services.rules import normalize_all

BASE = dict(start="2024-01-01", end="2024-12-31", initial_capital=100_000, position_pct=50, target_pct=10, stop_pct=5, max_hold=None, commission_pct=0, slippage_pct=0)
P = lambda **kw: Params(**{**BASE, **kw})  # noqa: E731
ENTER = [rule(metric="close", operator="==", value=100)]  # signal only on bars closing at exactly 100


def go(rows, rules=ENTER, **kw):
    df, p = frame(rows), P(**kw)
    return run_backtest(df, build_signals(df, rules), p)


def test_fills_at_next_open_with_costs_worked_by_hand():
    r = go([(99, 101, 98, 100), (102, 103, 101, 102.5), (104, 120, 103, 118)], commission_pct=0.1, slippage_pct=0.05)
    t = r["trades"][0]
    fill = 102 * 1.0005
    qty = int(50_000 // (fill * 1.001))
    out = fill * 1.10 * 0.9995
    fees = qty * fill * 0.001 + qty * out * 0.001
    assert (t["entryDate"], t["exitDate"], t["outcome"], t["quantity"], t["holdDays"]) == ("2024-01-02", "2024-01-03", "Target Hit", qty, 1)
    assert t["entryPrice"] == round(fill, 2) and t["exitPrice"] == round(out, 2)
    assert t["fees"] == pytest.approx(fees, abs=0.01)
    assert t["pnl"] == pytest.approx((out - fill) * qty - fees, abs=0.01)
    assert r["metrics"]["finalEquity"] == pytest.approx(100_000 + t["pnl"], abs=0.01) == r["equity"][-1]["equity"]


@pytest.mark.parametrize("choice,outcome,price", [("stop", "Stop Loss", 95), ("target", "Target Hit", 110)])
def test_candle_touching_both(choice, outcome, price):
    t = go([(100, 100, 100, 100), (100, 112, 94, 101)], ambiguous_bar=choice)["trades"][0]
    assert (t["outcome"], t["exitPrice"], t["bothHitSameBar"]) == (outcome, price, True)


def test_gap_through_stop_fills_at_open():
    t = go([(100, 100, 100, 100), (100, 101, 99, 101), (90, 91, 89, 90)])["trades"][0]
    assert (t["outcome"], t["exitPrice"]) == ("Stop Loss", 90)


def test_close_basis_ignores_intraday_touch():
    rows = [(100, 100, 100, 100), (100, 112, 90, 101), (101, 102, 93, 94)]
    t = go(rows, exit_basis="close")["trades"][0]
    assert (t["exitDate"], t["outcome"], t["exitPrice"]) == ("2024-01-03", "Stop Loss", 94)


def test_time_exit_counts_sessions_after_entry():
    t = go([(100, 100, 100, 100)] + [(101, 102, 100.5, 101)] * 6, max_hold=3)["trades"][0]
    assert (t["outcome"], t["holdDays"], t["entryDate"], t["exitDate"]) == ("Time Exit", 3, "2024-01-02", "2024-01-05")


def test_signal_exit_at_close_or_next_open_and_any_rule_exits():
    rows = [(100, 100, 100, 100), (101, 102, 100, 101), (102, 104, 101, 103), (102.5, 103, 102, 102.5)]
    never = rule(rule_type="exit", metric="close", operator=">", value=500)
    hit = dict(rule_type="exit", metric="close", operator=">=", value=103)
    assert go(rows, ENTER + [never, rule(**hit, value_unit="fill=close")])["trades"][0]["exitPrice"] == 103
    later = go(rows, ENTER + [never, rule(**hit)])["trades"][0]
    assert (later["exitDate"], later["exitPrice"], later["outcome"]) == ("2024-01-04", 102.5, "Signal Exit")


def test_metrics_and_series():
    rows = [(100, 100, 100, 100), (100, 111, 100, 105), (100, 100, 100, 100), (100, 101, 94, 96), (96, 97, 95, 96)]
    r = go(rows)
    m = r["metrics"]
    assert [t["outcome"] for t in r["trades"]] == ["Target Hit", "Stop Loss"]
    assert (m["winRate"], m["lossRate"], m["targetHitRate"], m["stopHitRate"]) == (50, 50, 50, 50)
    assert (m["avgProfit"], m["avgLoss"]) == (5000, 2625)  # 500 shares x 10, then floor(52,500 / 100) = 525 shares x 5
    assert m["netPnl"] == m["avgProfit"] - m["avgLoss"]


def test_no_trades_gives_zeroes_not_errors():
    m = go([(1, 1, 1, 1)] * 5)["metrics"]
    assert m["totalTrades"] == 0 and m["netPnl"] == 0 and m["riskReward"] is None and m["profitFactor"] is None


def test_unusable_rules_are_reported():
    df = frame([(100, 100, 100, 100)] * 3)
    s = build_signals(df, [*ENTER, rule(metric="pe_ratio", operator="<", value=20, original_text="cheap")])
    assert s.skipped == ["cheap"] and s.skipped_entry == 1 and s.entry.all()


def test_cross_fires_once():
    df = frame([(c, c, c, c) for c in (9, 9, 11, 12, 9, 11)])
    assert build_signals(df, [rule(value=10, value_unit="cross=1")]).entry.tolist() == [False, False, True, False, False, True]


@pytest.mark.parametrize("metric,period", [("sma", 20), ("ema", 20), ("rsi", 14), ("atr", 14), ("macd", None), ("macd_signal", None), ("macd_hist", None), ("bb_upper", 20),
                                           ("bb_lower", 20), ("roc", 10), ("highest_high", 20), ("lowest_low", 20), ("volume_sma", 20)])
def test_indicators_never_use_the_future(metric, period):
    df = random_walk(300)
    full, cut = compute(df, metric, period), compute(df.iloc[:200], metric, period)
    pd.testing.assert_series_equal(full.iloc[:200], cut)
    assert full.iloc[-1] == full.iloc[-1]


def test_previous_n_day_metrics_exclude_today():
    df = frame([(1, h, 1, 1) for h in (5, 7, 6, 99)])
    assert compute(df, "highest_high", 3).iloc[3] == 7


def test_rsi_reference_values():
    # a widely published 14-day example whose first RSI is about 70.5
    close = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28]
    rising = compute(frame([(c, c, c, c) for c in range(1, 40)]), "rsi", 14)
    assert rising.iloc[-1] == 100
    assert compute(frame([(c, c, c, c) for c in close]), "rsi", 14).iloc[-1] == pytest.approx(70.5, abs=0.2)


RULES = [rule(metric="rsi", period=14, operator="<", value=45), rule(rule_type="filter", metric="close", compare_metric="sma", compare_period=50, operator=">")]


def ml_run(df, **kw):
    p = P(start=df["date"].iloc[900], end=df["date"].iloc[-1], target_pct=5, stop_pct=4, max_hold=15, **kw)
    s = build_signals(df, RULES)
    r = run_backtest(df, s, p)
    return score_trades(df, to_bars(df, s), s, p, r["trades"]), r


def test_ml_reports_out_of_sample_accuracy_and_scores_trades():
    ml, r = ml_run(random_walk())
    assert ml["available"] and 0 <= ml["accuracy"] <= 100 and 0 <= ml["baselineAccuracy"] <= 100
    assert ml["trainPeriod"][1] < ml["testPeriod"][0] and r["trades"] and all(0 <= t["winProbability"] <= 1 for t in r["trades"])


def test_ml_finds_nothing_in_noise():
    """On random prices a leak would show up as accuracy far above chance."""
    aucs = [ml_run(random_walk(seed=s))[0]["rocAuc"] for s in range(8)]
    assert abs(np.mean(aucs) - 0.5) < 0.08, aucs


def test_ml_training_is_blind_to_the_test_period():
    a = random_walk()
    b = a.copy()
    cols = ["open", "high", "low", "close"]
    b.loc[1000:, cols] = b.loc[1000:, cols] * 1.7
    ra, rb = ml_run(a)[1]["trades"], ml_run(b)[1]["trades"]
    cut = a["date"].iloc[980]
    pa, pb = [[(t["signalDate"], t["winProbability"]) for t in r if t["signalDate"] < cut] for r in (ra, rb)]
    assert pa and pa == pb


def test_ml_says_when_history_is_short():
    df = random_walk(260)
    p = P(start=df["date"].iloc[210], end=df["date"].iloc[-1], max_hold=10)
    s = build_signals(df, RULES)
    out = score_trades(df, to_bars(df, s), s, p, [])
    assert out["available"] is False and out["accuracy"] is None and out["reason"]


def test_used_rules_describe_the_edited_condition_not_the_original_text():
    from models import Rule
    from services.rules import describe
    r = Rule(rule_type="filter", metric="close", operator=">", compare_metric="sma", compare_period=150, original_text="above the 200-day average", confidence=1)
    assert describe(r) == "Filter: Close > SMA(150)"
    r = Rule(rule_type="entry", metric="macd", operator=">", compare_metric="macd_signal", value_unit="cross=1", original_text="x", confidence=1)
    assert describe(r) == "Entry: MACD crosses above MACD signal"


def test_new_indicators_match_their_definitions_and_never_look_ahead():
    df = random_walk(400)
    h, l, c = (df[k].to_numpy() for k in ("high", "low", "close"))
    i = 300
    # ADX written out as Wilder's sums, independent of the vectorised version
    n, tr, plus, minus = 14, [], [], []
    for j in range(1, i + 1):
        up, down = h[j] - h[j - 1], l[j - 1] - l[j]
        tr.append(max(h[j] - l[j], abs(h[j] - c[j - 1]), abs(l[j] - c[j - 1])))
        plus.append(up if up > down and up > 0 else 0)
        minus.append(down if down > up and down > 0 else 0)

    def wilder(x):
        out = [sum(x[:n]) / n]
        for v in x[n:]:
            out.append((out[-1] * (n - 1) + v) / n)
        return np.array(out)
    p, m = 100 * wilder(plus) / wilder(tr), 100 * wilder(minus) / wilder(tr)
    dx = list(100 * abs(p - m) / (p + m))
    value = lambda metric, period, **kw: compute(df, metric, period, **kw).iloc[i]  # noqa: E731
    assert (value("plus_di", 14), value("minus_di", 14), value("adx", 14)) == pytest.approx((p[-1], m[-1], wilder(dx)[-1]))
    hi, lo = h[i - 13:i + 1].max(), l[i - 13:i + 1].min()
    assert value("williams_r", 14) == pytest.approx(-100 * (hi - c[i]) / (hi - lo))
    raw = [100 * (c[j] - l[j - 13:j + 1].min()) / (h[j - 13:j + 1].max() - l[j - 13:j + 1].min()) for j in range(i - 4, i + 1)]
    k = [np.mean(raw[a:a + 3]) for a in range(3)]
    assert (value("stoch_k", 14), value("stoch_d", 14)) == pytest.approx((k[-1], np.mean(k)))
    assert (value("highest_close", 20), value("lowest_close", 20)) == (c[i - 20:i].max(), c[i - 20:i].min())
    assert value("keltner_upper", 20, stddev=2, band_atr=10) - value("ema", 20) == pytest.approx(2 * value("atr", 10)) == value("ema", 20) - value("keltner_lower", 20)
    for metric in ("adx", "plus_di", "minus_di", "williams_r", "stoch_k", "stoch_d", "keltner_upper", "highest_close", "lowest_close"):
        assert compute(df.iloc[:i + 1], metric, 14).iloc[-1] == pytest.approx(value(metric, 14))


def test_sessions_earlier_finds_an_inside_bar_breakout():
    df = frame([(100, 110, 90, 100), (100, 105, 95, 101), (101, 113, 100, 112), (112, 114, 111, 113)])
    inside = [rule(operator=">", compare_metric="high", value_unit="ago=2"), rule(metric="high", operator="<", compare_metric="high", value_unit="lag=1;ago=2"),
              rule(metric="low", operator=">", compare_metric="low", value_unit="lag=1;ago=2")]
    assert build_signals(df, inside).entry.tolist() == [False, False, True, False]
    assert build_signals(df, [rule(operator=">", value=0, value_unit="lag=-1")]).entry.tolist() == [True] * 4  # never reads the future


def test_stochastic_d_uses_the_lookback_of_k_even_in_rules_saved_with_its_smoothing():
    """A document writes "%D (3-day)". Read as a 3-day lookback, %K crossing %D below 20 never happened."""
    from main import _rules
    df = random_walk(900, seed=5)
    k, d = compute(df, "stoch_k", 14), compute(df, "stoch_d", 14)
    expected = ((k > d) & (k.shift() <= d.shift()) & (k < 20) & d.notna() & k.shift().notna() & d.shift().notna()).to_numpy()
    saved = [rule(metric="stoch_k", period=14, operator=">", compare_metric="stoch_d", compare_period=3, value_unit="cross=1"), rule(metric="stoch_k", period=14, operator="<", value=20)]
    rules = _rules({"extracted_rules": [r.model_dump() for r in saved]})
    assert expected.any() and build_signals(df, rules).entry.tolist() == expected.tolist()
    assert normalize_all(saved)[0].compare_period == 14
    flipped = rule(metric="stoch_d", period=3, operator="<", compare_metric="stoch_k", compare_period=14)
    assert normalize_all([flipped])[0].period == 14


def test_same_day_trades_close_on_the_entry_day():
    flat = [(100, 100, 100, 100)] + [(101, 102, 100.5, 101.5)] * 4
    t = go(flat, max_hold=1, same_day=True)["trades"][0]
    assert (t["outcome"], t["entryDate"], t["exitDate"], t["exitPrice"], t["holdDays"]) == ("Time Exit", "2024-01-02", "2024-01-02", 101.5, 0)
    assert go([flat[0], (100, 111, 99, 105)], max_hold=1, same_day=True)["trades"][0]["outcome"] == "Target Hit"
    # a close on the signal level opens the next trade on the following day, and the account value has no gaps
    r = go([(100, 101, 99, 100)] * 5, max_hold=1, same_day=True)
    assert [x["holdDays"] for x in r["trades"]] == [0] * 4 and len(r["equity"]) == 5 and all(e["equity"] == e["equity"] for e in r["equity"])
