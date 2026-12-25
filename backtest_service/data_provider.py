from datetime import datetime, timedelta
import pandas as pd
import yfinance as yf


def normalize_nse_ticker(ticker: str) -> str:
    clean = ticker.strip().upper()
    if not clean.endswith(".NS") and not clean.endswith(".BO"):
        return f"{clean}.NS"
    return clean


def fetch_daily_candles(
    ticker: str,
    start_date: str,
    end_date: str,
    warmup_calendar_days: int = 320,
) -> pd.DataFrame:
    """
    Temporary data provider using yfinance.
    Swap this function body with your Broker API call when ready.
    Must return a DataFrame with columns: ['date', 'open', 'high', 'low', 'close', 'volume'].
    """
    symbol = normalize_nse_ticker(ticker)
    start_dt = datetime.strptime(start_date, "%Y-%m-%d")
    fetch_start = (start_dt - timedelta(days=warmup_calendar_days)).strftime("%Y-%m-%d")
    fetch_end = (datetime.strptime(end_date, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")

    df = yf.download(symbol, start=fetch_start, end=fetch_end, interval="1d", progress=False)
    if df.empty:
        raise ValueError(f"No historical data found for ticker '{symbol}'.")

    # Flatten MultiIndex columns if yfinance returns them
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.get_level_values(0)

    df = df.reset_index()
    df.columns = [str(c).lower() for c in df.columns]
    df["date"] = pd.to_datetime(df["date"]).dt.tz_localize(None)
    df = df[["date", "open", "high", "low", "close", "volume"]].dropna().reset_index(drop=True)
    return df