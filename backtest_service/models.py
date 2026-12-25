from typing import List, Literal, Optional, Dict, Any
from pydantic import BaseModel, Field


class IndicatorSpec(BaseModel):
    name: str  # e.g., "rsi_14", "sma_20", "sma_200", "bb_20_2"
    type: Literal["rsi", "sma", "ema", "bollinger"]
    period: int
    std_dev: Optional[float] = 2.0  # Used only for bollinger


class RuleCondition(BaseModel):
    left: str  # Column name, e.g., "rsi_14", "close"
    operator: Literal["<", "<=", ">", ">=", "=="]
    right: float | str  # Number (30) or another column ("bb_lower_20_2", "sma_200")


class StrategyRules(BaseModel):
    bar_interval: Literal["1d"] = "1d"
    indicators: List[IndicatorSpec]
    entry_conditions: List[RuleCondition]  # All must be True (AND)
    filter_conditions: List[RuleCondition] = []  # All must be True (AND)
    signal_exit_conditions: List[RuleCondition] = []  # Any True triggers exit (OR)
    stop_loss_pct: float  # e.g., 4.0
    target_pct: float  # e.g., 6.0
    max_holding_days: int  # e.g., 10
    exit_price_check: Literal["close", "intraday"] = "close"
    conflict_resolution: Literal["stop_first", "target_first"] = "stop_first"


class SavedStrategy(BaseModel):
    id: str
    name: str  # Saved with the PDF filename
    status: Literal["confirmed", "draft"] = "confirmed"
    rules: StrategyRules


class BacktestRequest(BaseModel):
    stock: str  # e.g., "RELIANCE" or "RELIANCE.NS"
    strategy_id: str
    initial_capital: float = Field(default=1000000.0, gt=0)
    position_size_pct: float = Field(default=20.0, gt=0, le=100)
    commission_pct: float = Field(default=0.1, ge=0)
    slippage_pct: float = Field(default=0.05, ge=0)
    start_date: str  # YYYY-MM-DD
    end_date: str    # YYYY-MM-DD


class TradeRecord(BaseModel):
    trade_no: int
    entry_date: str
    exit_date: str
    entry_price: float
    exit_price: float
    quantity: int
    holding_days: int
    gross_pnl: float
    costs: float
    net_pnl: float
    return_pct: float
    exit_reason: str


class BacktestMetrics(BaseModel):
    total_trades: int
    winning_trades: int
    losing_trades: int
    win_rate_pct: float
    net_pnl: float
    total_return_pct: float
    max_drawdown_pct: float
    profit_factor: float
    avg_holding_days: float
    final_capital: float


class BacktestResponse(BaseModel):
    stock: str
    strategy_name: str
    applied_pdf_rules: Dict[str, Any]
    metrics: BacktestMetrics
    equity_curve: List[Dict[str, Any]]
    trades: List[TradeRecord]