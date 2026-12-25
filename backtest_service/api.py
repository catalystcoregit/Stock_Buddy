from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from models import (
    SavedStrategy,
    StrategyRules,
    IndicatorSpec,
    RuleCondition,
    BacktestRequest,
    BacktestResponse,
)
from data_provider import fetch_daily_candles
from engine import run_backtest

app = FastAPI(title="Quantora Backtesting Engine")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Restrict to http://localhost:3000 in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Seeded with your demo_rsi_bollinger_pullback.pdf rules.
# Replace this dict lookup with your Supabase query once connected.
MOCK_DB: dict[str, SavedStrategy] = {
    "demo_rsi_bollinger_pullback": SavedStrategy(
        id="demo_rsi_bollinger_pullback",
        name="demo_rsi_bollinger_pullback.pdf",
        status="confirmed",
        rules=StrategyRules(
            bar_interval="1d",
            indicators=[
                IndicatorSpec(name="rsi_14", type="rsi", period=14),
                IndicatorSpec(name="bb_20_2", type="bollinger", period=20, std_dev=2.0),
                IndicatorSpec(name="sma_20", type="sma", period=20),
                IndicatorSpec(name="sma_200", type="sma", period=200),
            ],
            entry_conditions=[
                RuleCondition(left="rsi_14", operator="<", right=30),
                RuleCondition(left="close", operator="<", right="bb_20_2_lower"),
            ],
            filter_conditions=[
                RuleCondition(left="close", operator=">", right="sma_200"),
            ],
            signal_exit_conditions=[
                RuleCondition(left="close", operator=">=", right="sma_20"),
            ],
            stop_loss_pct=4.0,
            target_pct=6.0,
            max_holding_days=10,
            exit_price_check="close",
            conflict_resolution="stop_first",
        ),
    )
}


@app.get("/api/strategies/confirmed")
def list_confirmed_strategies():
    """Populates the 'STRATEGY (CONFIRMED ONLY)' dropdown."""
    return [
        {
            "id": s.id,
            "name": s.name,
            "autofill_params": {
                "target_pct": s.rules.target_pct,
                "stop_loss_pct": s.rules.stop_loss_pct,
                "max_holding_days": s.rules.max_holding_days,
                "conflict_resolution": s.rules.conflict_resolution,
                "bar_interval": s.rules.bar_interval,
                "risk_reward": round(s.rules.target_pct / s.rules.stop_loss_pct, 2),
            },
        }
        for s in MOCK_DB.values()
        if s.status == "confirmed"
    ]


@app.post("/api/backtest/run", response_model=BacktestResponse)
def execute_backtest(req: BacktestRequest):
    strategy = MOCK_DB.get(req.strategy_id)
    if not strategy:
        raise HTTPException(status_code=404, detail="Confirmed strategy not found.")

    try:
        df = fetch_daily_candles(req.stock, req.start_date, req.end_date)
        return run_backtest(df, strategy, req)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))