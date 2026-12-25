from typing import List, Dict, Any
import numpy as np
import pandas as pd

from models import (
    SavedStrategy,
    BacktestRequest,
    BacktestResponse,
    BacktestMetrics,
    TradeRecord,
    IndicatorSpec,
    RuleCondition,
)


def compute_rsi(series: pd.Series, period: int = 14) -> pd.Series:
    delta = series.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    avg_gain = gain.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / period, min_periods=period, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    return 100 - (100 / (1 + rs))


def apply_indicators(df: pd.DataFrame, indicators: List[IndicatorSpec]) -> pd.DataFrame:
    df = df.copy()
    for ind in indicators:
        if ind.type == "sma":
            df[ind.name] = df["close"].rolling(window=ind.period).mean()
        elif ind.type == "ema":
            df[ind.name] = df["close"].ewm(span=ind.period, adjust=False).mean()
        elif ind.type == "rsi":
            df[ind.name] = compute_rsi(df["close"], period=ind.period)
        elif ind.type == "bollinger":
            mid = df["close"].rolling(window=ind.period).mean()
            std = df["close"].rolling(window=ind.period).std(ddof=0)
            df[f"{ind.name}_mid"] = mid
            df[f"{ind.name}_upper"] = mid + (ind.std_dev * std)
            df[f"{ind.name}_lower"] = mid - (ind.std_dev * std)
    return df


def evaluate_condition(row: pd.Series, cond: RuleCondition) -> bool:
    left_val = row.get(cond.left)
    right_val = row.get(cond.right) if isinstance(cond.right, str) else cond.right

    if pd.isna(left_val) or pd.isna(right_val):
        return False

    if cond.operator == "<":
        return bool(left_val < right_val)
    if cond.operator == "<=":
        return bool(left_val <= right_val)
    if cond.operator == ">":
        return bool(left_val > right_val)
    if cond.operator == ">=":
        return bool(left_val >= right_val)
    if cond.operator == "==":
        return bool(left_val == right_val)
    return False


def run_backtest(
    df_raw: pd.DataFrame,
    strategy: SavedStrategy,
    req: BacktestRequest,
) -> BacktestResponse:
    rules = strategy.rules
    df = apply_indicators(df_raw, rules.indicators)

    # Filter to user's selected historical window AFTER indicators are calculated
    start_dt = pd.to_datetime(req.start_date)
    end_dt = pd.to_datetime(req.end_date)
    df = df[(df["date"] >= start_dt) & (df["date"] <= end_dt)].reset_index(drop=True)

    if len(df) < 2:
        raise ValueError("Not enough candles in the selected date range to run backtest.")

    capital = req.initial_capital
    slip = req.slippage_pct / 100.0
    comm = req.commission_pct / 100.0

    position = None
    pending_entry = False
    trades: List[TradeRecord] = []
    equity_curve: List[Dict[str, Any]] = []

    for i in range(len(df)):
        row = df.iloc[i]
        date_str = row["date"].strftime("%Y-%m-%d")

        # 1. Execute pending entry at today's OPEN
        if pending_entry and position is None:
            fill_price = float(row["open"]) * (1 + slip)
            alloc_capital = capital * (req.position_size_pct / 100.0)
            qty = int(alloc_capital // (fill_price * (1 + comm)))

            if qty > 0:
                entry_value = qty * fill_price
                entry_comm = entry_value * comm
                capital -= (entry_value + entry_comm)
                position = {
                    "entry_date": date_str,
                    "entry_price": fill_price,
                    "qty": qty,
                    "entry_comm": entry_comm,
                    "entry_index": i,
                    "stop_price": fill_price * (1 - rules.stop_loss_pct / 100.0),
                    "target_price": fill_price * (1 + rules.target_pct / 100.0),
                }
            pending_entry = False

        # 2. Check exit rules if currently in a position
        if position is not None:
            holding_days = i - position["entry_index"]
            exit_reason = None
            raw_exit_price = float(row["close"])

            if rules.exit_price_check == "intraday":
                hit_stop = float(row["low"]) <= position["stop_price"]
                hit_target = float(row["high"]) >= position["target_price"]
            else:
                # Matches PDF rule: check closing price against stop/target
                hit_stop = float(row["close"]) <= position["stop_price"]
                hit_target = float(row["close"]) >= position["target_price"]

            hit_signal = any(
                evaluate_condition(row, c) for c in rules.signal_exit_conditions
            )
            hit_time = holding_days >= rules.max_holding_days

            # Priority resolution when multiple exits trigger on the same bar
            if hit_stop and hit_target:
                if rules.conflict_resolution == "stop_first":
                    exit_reason = "Stop Loss"
                    raw_exit_price = position["stop_price"] if rules.exit_price_check == "intraday" else float(row["close"])
                else:
                    exit_reason = "Profit Target"
                    raw_exit_price = position["target_price"] if rules.exit_price_check == "intraday" else float(row["close"])
            elif hit_stop:
                exit_reason = "Stop Loss"
                raw_exit_price = position["stop_price"] if rules.exit_price_check == "intraday" else float(row["close"])
            elif hit_target:
                exit_reason = "Profit Target"
                raw_exit_price = position["target_price"] if rules.exit_price_check == "intraday" else float(row["close"])
            elif hit_signal:
                exit_reason = "Signal Exit"
                raw_exit_price = float(row["close"])
            elif hit_time:
                exit_reason = f"Time Exit ({rules.max_holding_days}d)"
                raw_exit_price = float(row["close"])

            if exit_reason:
                exit_fill = raw_exit_price * (1 - slip)
                exit_value = position["qty"] * exit_fill
                exit_comm = exit_value * comm
                capital += (exit_value - exit_comm)

                gross_pnl = (exit_fill - position["entry_price"]) * position["qty"]
                total_costs = position["entry_comm"] + exit_comm
                net_pnl = gross_pnl - total_costs
                cost_basis = position["entry_price"] * position["qty"]
                ret_pct = (net_pnl / cost_basis) * 100.0

                trades.append(
                    TradeRecord(
                        trade_no=len(trades) + 1,
                        entry_date=position["entry_date"],
                        exit_date=date_str,
                        entry_price=round(position["entry_price"], 2),
                        exit_price=round(exit_fill, 2),
                        quantity=position["qty"],
                        holding_days=holding_days,
                        gross_pnl=round(gross_pnl, 2),
                        costs=round(total_costs, 2),
                        net_pnl=round(net_pnl, 2),
                        return_pct=round(ret_pct, 2),
                        exit_reason=exit_reason,
                    )
                )
                position = None

        # 3. If flat, evaluate entry + filter rules on today's CLOSE for next session OPEN
        if position is None and not pending_entry and i < len(df) - 1:
            entry_ok = all(evaluate_condition(row, c) for c in rules.entry_conditions)
            filter_ok = all(evaluate_condition(row, c) for c in rules.filter_conditions)
            if entry_ok and filter_ok:
                pending_entry = True

        # 4. Mark-to-market equity
        open_value = position["qty"] * float(row["close"]) if position else 0.0
        equity_curve.append({
            "date": date_str,
            "equity": round(capital + open_value, 2),
        })

    # Calculate summary metrics
    final_capital = equity_curve[-1]["equity"]
    total_trades = len(trades)
    wins = [t for t in trades if t.net_pnl > 0]
    losses = [t for t in trades if t.net_pnl <= 0]

    gross_profit = sum(t.net_pnl for t in wins)
    gross_loss = abs(sum(t.net_pnl for t in losses))
    profit_factor = round(gross_profit / gross_loss, 2) if gross_loss > 0 else (99.99 if gross_profit > 0 else 0.0)

    equities = pd.Series([e["equity"] for e in equity_curve])
    running_max = equities.cummax()
    drawdowns = ((equities - running_max) / running_max) * 100.0
    max_dd = round(float(drawdowns.min()), 2)

    metrics = BacktestMetrics(
        total_trades=total_trades,
        winning_trades=len(wins),
        losing_trades=len(losses),
        win_rate_pct=round((len(wins) / total_trades) * 100.0, 2) if total_trades > 0 else 0.0,
        net_pnl=round(final_capital - req.initial_capital, 2),
        total_return_pct=round(((final_capital - req.initial_capital) / req.initial_capital) * 100.0, 2),
        max_drawdown_pct=max_dd,
        profit_factor=profit_factor,
        avg_holding_days=round(sum(t.holding_days for t in trades) / total_trades, 1) if total_trades > 0 else 0.0,
        final_capital=round(final_capital, 2),
    )

    return BacktestResponse(
        stock=req.stock.upper(),
        strategy_name=strategy.name,
        applied_pdf_rules={
            "target_pct": rules.target_pct,
            "stop_loss_pct": rules.stop_loss_pct,
            "max_holding_days": rules.max_holding_days,
            "conflict_resolution": rules.conflict_resolution,
            "bar_interval": rules.bar_interval,
        },
        metrics=metrics,
        equity_curve=equity_curve,
        trades=trades,
    )