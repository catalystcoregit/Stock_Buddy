import hashlib
import hmac
import io
import json
from datetime import date

import httpx
import pandas as pd
import pytest
from docx import Document
from yfinance.exceptions import YFPricesMissingError, YFRateLimitError

from config import ApiError, load_settings
from conftest import DEMO, rule
from services.delta_exchange import DeltaExchangeClient, sign
from services.documents import parse_document, validation_report
from services.groq_extractor import _chunks, _halves, extract_strategies
from services.rules import confirmation_problems, normalize_all, normalize_rule, strategy_params
from services import symbols
from services.yahoo_client import YahooFinanceClient, yahoo_ticker


def http(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


# ---- documents
def test_pdf_report():
    r = validation_report(parse_document("a.pdf", (DEMO / "demo_rsi_bollinger_pullback.pdf").read_bytes()))
    assert r["ok"] and r["pageCount"] == 1 and r["textChars"] > 500 and all(c["status"] == "pass" for c in r["checks"])


@pytest.mark.parametrize("name,data,code", [("a.pdf", b"", "EMPTY_FILE"), ("a.exe", b"MZ", "UNSUPPORTED_TYPE"), ("a.pdf", b"hello", "NOT_A_PDF"),
                                            ("a.pdf", b"%PDF-1.4 broken", None), ("a.txt", b"x" * (10 * 1024 * 1024 + 1), "FILE_TOO_LARGE"), ("a.docx", b"PKbroken", "DOCX_UNREADABLE")])
def test_bad_files_are_reported(name, data, code):
    doc = parse_document(name, data)
    assert doc.problem and (code is None or doc.problem.code == code) and not validation_report(doc)["ok"]


def test_scanned_pdf_and_locked_pdf():
    import pymupdf
    pdf = pymupdf.open()
    pdf.new_page()
    assert parse_document("a.pdf", pdf.tobytes()).problem.code == "NO_TEXT_LAYER"
    pdf[0].insert_text((50, 50), "Buy when RSI is below 30 and sell above 70")
    assert parse_document("a.pdf", pdf.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="o", user_pw="u")).problem.code == "PDF_LOCKED"


def test_docx_and_txt():
    buf, word = io.BytesIO(), Document()
    word.add_paragraph("Buy when the 14-day RSI is below 30.")
    word.add_table(1, 1).cell(0, 0).text = "Stop loss 4 percent"
    word.save(buf)
    doc = parse_document("s.docx", buf.getvalue())
    assert doc.problem is None and "Stop loss 4 percent" in doc.pages[0]
    assert parse_document("s.txt", "Buy when RSI is below 30 – always".encode("cp1252")).problem is None


# ---- rules
def test_defaults_and_flags():
    assert normalize_rule(rule(metric="rsi", operator="<", value=30)).period == 14
    assert not normalize_rule(rule(compare_metric="bb_lower", operator="<")).ambiguous
    assert normalize_rule(rule(metric="sma", value=5)).ambiguous
    assert normalize_rule(rule(metric="rsi", value=130)).ambiguous
    assert normalize_rule(rule(metric="unsupported")).ambiguous
    assert normalize_rule(rule(metric="stop_loss_pct", value=4)).rule_type == "stop_loss"
    assert normalize_rule(rule(metric="williams_r", value=-80)).ambiguous is False and normalize_rule(rule(metric="williams_r", value=80)).ambiguous
    for bad in ("lag=-1", "lag=x", "lag=999", "ago=2"):
        fixed = normalize_rule(rule(value=5, value_unit=bad + ";cross=1"))
        assert fixed.ambiguous and fixed.value_unit == "cross=1"
    once = normalize_rule(rule(metric="sma", value=5))
    assert normalize_rule(once).ambiguity_note == once.ambiguity_note


def test_rules_that_can_never_be_true_together_are_flagged():
    inside_bar = lambda bar, mother: [  # noqa: E731
        rule(operator=">", compare_metric="high", value_unit=f"ago={mother}"), rule(metric="high", operator="<", compare_metric="high", value_unit=f"{bar}ago={mother}"),
        rule(metric="low", operator=">", compare_metric="low", value_unit=f"{bar}ago={mother}")]
    assert [r.ambiguous for r in normalize_all(inside_bar("", 1))] == [True, True, False]
    assert not any(r.ambiguous for r in normalize_all(inside_bar("lag=1;", 2)))
    touch = [rule(metric="low", operator="<=", compare_metric="ema", compare_period=20), rule(operator=">", compare_metric="ema", compare_period=20)]
    assert not any(r.ambiguous for r in normalize_all(touch))


def test_confirmation_gate():
    flagged = normalize_rule(rule(metric="pe_ratio", value=20))
    assert confirmation_problems([flagged])
    assert not confirmation_problems([flagged.model_copy(update={"user_acknowledged": True})])
    assert confirmation_problems([rule(metric="unsupported", user_acknowledged=True)])
    assert confirmation_problems([rule(rule_type="target", metric="target_pct", value=5)]) == ["At least one entry or filter rule is required."]


# ---- groq
def llm(**kw):
    return {"rule_type": "entry", "metric": "rsi", "period": 14, "stddev": None, "operator": "<", "crosses": False, "value": 30, "compare_metric": None, "compare_period": None,
            "price_basis": None, "exit_fill": None, "original_text": "Buy when RSI is below 30", "source_page": 1, "confidence": 0.95, "ambiguous": False, "ambiguity_note": None, **kw}


def extract_rules(pages, settings, client=None):
    [only], warnings = extract_strategies(pages, settings, client)
    return only.rules, warnings


def answer(*strategies, **choice):
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"strategies": [{"name": n, "rules": r} for n, r in strategies]})}, **choice}]})


def groq(*rules, status=200):
    seen = []

    def handler(req):
        seen.append(json.loads(req.content))
        assert req.headers["authorization"] == "Bearer test"
        return httpx.Response(status, json={"choices": [{"message": {"content": json.dumps({"strategies": [{"name": "Demo", "rules": rules}]})}}]} if status == 200 else {"error": {"message": "bad"}})
    return http(handler), seen


def test_extraction_maps_options_and_checks_quotes(settings):
    text = "[Page 1]\nBuy when RSI is below 30. Stop loss 4 percent on the close. Exit at the close above the 20-day average."
    client, seen = groq(
        llm(), llm(),
        llm(rule_type="stop_loss", metric="stop_loss_pct", period=None, value=-4, price_basis="close", original_text="Stop loss 4 percent on the close"),
        llm(rule_type="exit", metric="close", period=None, value=None, compare_metric="sma", compare_period=20, operator=">", original_text="Exit at the close above the 20-day average"),
        llm(value=25, original_text="A sentence that is not there"),
    )
    rules, _ = extract_rules([text], settings, client)
    assert len(rules) == 4  # the duplicate is dropped
    assert (rules[1].value, rules[1].option("basis"), rules[2].option("fill")) == (4, "close", "close")
    assert [r.ambiguous for r in rules] == [False, False, False, True]
    assert strategy_params(rules) == {"targetPct": None, "stopLossPct": 4, "maxHoldingDays": None, "conflictResolution": None, "exitBasis": "close"}
    assert seen[0]["response_format"] == {"type": "json_object"}


def test_unknown_indicators_and_missing_fields_do_not_fail_the_document(settings):
    text = "[Page 1]\nBuy when RSI is below 30. Vortex above 1. Stop loss 4 percent. +DI crosses above -DI. ADX higher than 3 sessions earlier."
    rules, warnings = extract_rules([text], settings, groq(
        {"rule_type": "entry", "metric": "rsi", "operator": "<", "value": 30, "original_text": "Buy when RSI is below 30", "confidence": 1},
        llm(metric="vortex", original_text="Vortex above 1"), llm(operator="between", original_text="Buy when RSI is below 30"),
        {"rule_type": "stop_loss", "value": 4, "original_text": "Stop loss 4 percent", "confidence": 1},
        llm(metric="plus_di", operator=">", value=None, crosses=True, compare_metric="minus_di", original_text="+DI crosses above -DI"),
        llm(metric="adx", operator=">", value=None, compare_metric="adx", compare_period=14, compare_sessions_ago=3, original_text="ADX higher than 3 sessions earlier"),
        {"rule_type": "nonsense", "original_text": "x"},
    )[0])
    assert [r.metric for r in rules] == ["rsi", "unsupported", "unsupported", "stop_loss_pct", "plus_di", "adx"] and len(warnings) == 1
    assert "vortex" in rules[1].ambiguity_note and "between" in rules[2].ambiguity_note and rules[3].value == 4
    assert (rules[4].compare_period, rules[5].option("ago"), rules[5].ambiguous) == (14, "3", False)


@pytest.mark.parametrize("refusal", [(400, {"code": "json_validate_failed", "message": "max completion tokens reached before generating a valid document"}), (413, {"message": "Request too large"})])
def test_several_strategies_stay_apart_and_long_answers_are_split(settings, monkeypatch, refusal):
    monkeypatch.setattr("services.groq_extractor.time.sleep", lambda s: waits.append(s))
    waits = []
    pages = ["[Page 1]\nAlpha. Buy when RSI is below 30. " + "a" * 900, "[Page 2]\nBeta. Buy when RSI is below 30. " + "b" * 900]
    asked = []

    def handler(req):
        text = json.loads(req.content)["messages"][1]["content"]
        asked.append(text)
        if "Alpha." in text and "Beta." in text:
            return httpx.Response(refusal[0], json={"error": refusal[1]})
        if "Alpha." in text and not waits:
            return httpx.Response(429, headers={"retry-after": "12"}, json={"error": {"message": "slow down"}})
        if "Alpha." in text:
            return answer(("Alpha", [llm()]))
        # the loose exit section belongs to the strategy before it
        return answer(("Beta", [llm(value=25)]), ("Exits", [llm(rule_type="exit", metric="max_holding_days", period=None, value=9)]))
    found, _ = extract_strategies(pages, settings, http(handler))
    assert [(s.name, [(r.metric, r.value) for r in s.rules]) for s in found] == [("Alpha", [("rsi", 30)]), ("Beta", [("rsi", 25), ("max_holding_days", 9)])]
    assert len(asked) == 4 and 'ended in the strategy "Alpha"' in asked[3] and waits == [12]


def test_the_time_limit_is_respected(settings, monkeypatch):
    monkeypatch.setattr("services.groq_extractor.TIME_LIMIT", 40)
    with pytest.raises(ApiError) as e:  # waiting 60 seconds would go past the limit
        extract_rules(["[Page 1]\nx"], settings, http(lambda req: httpx.Response(429, headers={"retry-after": "60"}, json={})))
    assert e.value.code == "GROQ_RATE_LIMIT" and "one strategy per file" in e.value.message


def test_quotes_are_copied_from_the_document_by_line_number(settings):
    pages = ["[Page 1]\nTitle\nBuy when the 14-day RSI\nis below 30.", "[Page 2]\n" + "Filler sentence number one. " * 12 + "Exit at the close when the RSI is above 70."]
    line = {"original_text": "", "source_page": None}
    client, seen = groq(llm(**line, lines=[2, 3]), llm(**line, lines=[99, 99], value=20), llm(**line, rule_type="exit", operator=">", value=70, lines=[16]))
    rules, _ = extract_rules(pages, settings, client)
    assert "2|Buy when the 14-day RSI\n3|is below 30." in seen[0]["messages"][1]["content"]
    assert [(r.original_text, r.source_page, r.ambiguous) for r in rules] == [
        ("Buy when the 14-day RSI is below 30.", 1, False), ("(no quote)", None, True), ("Exit at the close when the RSI is above 70.", 2, False)]
    assert rules[2].option("fill") == "close"


def test_an_answer_that_never_fits_gives_a_plain_message(settings):
    with pytest.raises(ApiError) as e:
        extract_rules(["[Page 1]\n" + "word\n" * 1000], settings, http(lambda req: answer(finish_reason="length")))
    assert e.value.code == "GROQ_TOO_LONG"
    text = "[Page 3]\n" + "\n".join(str(i) for i in range(2000))
    a, b = _halves(text)
    assert b.startswith("[Page 3]") and (a + "\n" + b.replace("[Page 3]\n", "")).split() == text.split()


def test_groq_errors(settings):
    with pytest.raises(ApiError) as e:
        extract_rules(["[Page 1]\nx"], settings, groq(status=401)[0])
    assert e.value.code == "GROQ_AUTH"
    with pytest.raises(ApiError) as e:
        extract_rules(["[Page 1]\nx"], load_settings({}))
    assert e.value.code == "NOT_CONFIGURED" and "GROQ_API_KEY" in e.value.message


def test_long_documents_are_split_without_loss():
    pages = [f"[Page {i}]\n" + "\n".join(f"line {i}-{k} " + "x" * 80 for k in range(150)) for i in (1, 2)]
    parts = _chunks(pages)
    assert len(parts) > 2 and all(len(p) <= 9_100 and p.startswith("[Page") for p in parts)
    assert all(f"line 2-{k} " in "".join(parts) for k in range(150))


# ---- yahoo finance
def bars(*rows):
    """rows of (day, open, high, low, close) as yfinance returns them."""
    return pd.DataFrame([{"Open": o, "High": h, "Low": l, "Close": c, "Volume": 100} for _, o, h, l, c in rows],
                        index=pd.DatetimeIndex([d for d, *_ in rows]).tz_localize("Asia/Kolkata"))


def test_symbols_map_to_yahoo():
    assert yahoo_ticker("reliance", "NSE")[0] == "RELIANCE.NS" and yahoo_ticker("TATASTEEL", "BSE")[0] == "TATASTEEL.BO"
    assert yahoo_ticker("TCS.BO", "NSE") == ("TCS.BO", "TCS", "BSE") and yahoo_ticker("M&M", None)[0] == "M&M.NS"
    with pytest.raises(ApiError) as e:
        yahoo_ticker("AAPL", "NASDAQ")
    assert e.value.code == "UNSUPPORTED_EXCHANGE"


def test_daily_parsing_caching_and_exclusive_end():
    calls = []

    def history(ticker, **kw):
        calls.append((ticker, kw))
        return bars(("2024-01-03", 10, 11, 9, 10), ("2024-01-02", 10, 11, 9, 10), ("2024-01-04", 10, 1, 9, 10), ("2024-01-05", 10, 11, 9, 10), ("2024-01-06", 10, 11, 9, 10)), {"currency": "INR"}
    market = YahooFinanceClient(history)
    df, info = market.daily("TCS", "NSE", date(2024, 1, 1), date(2024, 1, 5))
    assert df["date"].tolist() == ["2024-01-02", "2024-01-03", "2024-01-05"] and info["dropped"] == 1 and info["currency"] == "INR"
    assert calls == [("TCS.NS", {"start": "2024-01-01", "end": "2024-01-06"})]
    market.daily("TCS", "NSE", date(2024, 1, 1), date(2024, 1, 5))
    assert len(calls) == 1


def test_todays_unfinished_candle_is_left_out():
    today = pd.Timestamp.now("Asia/Kolkata").date()
    df, _ = YahooFinanceClient(lambda t, **kw: (bars(("2024-01-02", 10, 11, 9, 10), (str(today), 10, 11, 9, 10)), {})).daily("TCS", "NSE", date(2024, 1, 1), today)
    assert df["date"].tolist() == ["2024-01-02"]


def test_live_price_compares_with_the_previous_session():
    def stamp(t):
        return pd.Timestamp(t, tz="Asia/Kolkata")
    meta = {"regularMarketPrice": 110.0, "regularMarketTime": stamp("2024-01-05 15:30"), "currency": "INR", "longName": "Tata Consultancy",
            "currentTradingPeriod": {"regular": {"start": stamp("2024-01-05 09:15"), "end": stamp("2024-01-05 15:30")}}}
    q = YahooFinanceClient(lambda t, **kw: (bars(("2024-01-04", 99, 101, 98, 100), ("2024-01-05", 100, 111, 99, 110)), meta)).live("TCS", "NSE")
    assert (q["price"], q["previousClose"], q["change"], q["percentChange"]) == (110, 100, 10, 10)
    assert q["isMarketOpen"] is False and q["asOf"] == "05 Jan 2024, 15:30 IST" and q["exchange"] == "NSE"


def test_stale_quote_falls_back_to_the_latest_close():
    meta = {"regularMarketPrice": 50.0, "regularMarketTime": pd.Timestamp("2023-10-22 15:30", tz="Asia/Kolkata")}
    q = YahooFinanceClient(lambda t, **kw: (bars(("2024-01-04", 99, 101, 98, 100), ("2024-01-05", 100, 111, 99, 110)), meta)).live("TCS", "NSE")
    assert q["price"] == 110 and q["previousClose"] == 100 and q["asOf"] == "2024-01-05"


def test_short_bse_history_uses_the_nse_prices_of_the_same_share():
    long = bars(*[(f"2024-01-{d:02d}", 10, 11, 9, 10) for d in range(1, 31)])

    def market(bse):
        def history(ticker, **kw):
            if ticker.endswith(".NS"):
                return long, {}
            if bse is None:
                raise YFPricesMissingError(ticker, "")
            return bse, {}
        return YahooFinanceClient(history).daily("TCS", "BSE", date(2024, 1, 1), date(2024, 1, 31))
    assert market(None)[1]["exchange"] == "NSE" and market(long.tail(3))[1]["exchange"] == "NSE"
    assert market(long)[1]["exchange"] == "BSE"


@pytest.mark.parametrize("error,expected", [(YFRateLimitError(), "RATE_LIMITED"), (YFPricesMissingError("X.NS", ""), "NO_DATA"), (OSError("down"), "MARKET_DATA_UNREACHABLE")])
def test_yahoo_errors(error, expected):
    def history(ticker, **kw):
        raise error
    with pytest.raises(ApiError) as e:
        YahooFinanceClient(history).live("TCS", "NSE")
    assert e.value.code == expected


@pytest.mark.parametrize("query,first", [("Reliance", "RELIANCE"), ("tcs", "TCS"), ("Tata Steel", "TATASTEEL"), ("m&m", "M&M"), ("infosys", "INFY"), ("zomato", "ETERNAL"), ("state bank", "SBIN")])
def test_builtin_symbol_list(query, first):
    assert symbols.find(query)[0][0] == first


def test_builtin_symbols_are_unique():
    assert len({s[0] for s in symbols.STOCKS}) == len(symbols.STOCKS) and all(len(s) == 3 for s in symbols.STOCKS)


def test_search_adds_yahoo_results_and_survives_an_outage():
    def lookup(q):
        return [{"symbol": "CEATLTD.NS", "longname": "CEAT Limited", "quoteType": "EQUITY"}, {"symbol": "CEAT", "quoteType": "EQUITY"}, {"symbol": "X.BO", "quoteType": "FUTURE"}]

    def down(q):
        raise OSError("down")
    assert [(h["symbol"], h["exchange"]) for h in YahooFinanceClient(lookup=lookup).search("ceat")] == [("CEATLTD", "NSE")]
    assert [(h["symbol"], h["exchange"]) for h in YahooFinanceClient(lookup=down).search("Tata Steel")] == [("TATASTEEL", "NSE"), ("TATASTEEL", "BSE")]
    with pytest.raises(ApiError) as e:
        YahooFinanceClient(lookup=down).search("ceat")
    assert e.value.code == "SEARCH_UNAVAILABLE"


# ---- delta
def test_delta_signature_matches_what_is_sent():
    def handler(req):
        path, query = req.url.path, f"?{req.url.query.decode()}" if req.url.query else ""
        message = req.method + req.headers["timestamp"] + path + query + req.content.decode()
        assert req.headers["signature"] == hmac.new(b"secret", message.encode(), hashlib.sha256).hexdigest()
        return httpx.Response(200, json={"success": True, "result": {"id": 1}})
    d = DeltaExchangeClient("key", "secret", client=http(handler), trading_enabled=True)
    d.open_orders(27)
    assert d.place_order(27, "buy", 1, limit_price=100)["id"] == 1
    assert len(sign("s", "GET", "1", "/x")) == 64


def test_delta_orders_are_off_by_default():
    with pytest.raises(ApiError) as e:
        DeltaExchangeClient("key", "secret", client=http(lambda r: pytest.fail("must not send"))).place_order(27, "buy", 1, limit_price=1)
    assert e.value.code == "TRADING_DISABLED"


# ---- config
def test_empty_slots_fall_back_to_frontend_names():
    s = load_settings({"SUPABASE_URL": "", "NEXT_PUBLIC_SUPABASE_URL": "https://x.supabase.co/", "SUPABASE_KEY": "sb_secret_1", "NEXT_PUBLIC_SUPABASE_ANON_KEY": "sb_publishable_1"})
    assert s.use_supabase and s.supabase_url == "https://x.supabase.co" and s.supabase_key == "sb_publishable_1" and s.supabase_service_key == "sb_secret_1"
    assert load_settings({"SUPABASE_URL": "u", "SUPABASE_KEY": "sb_publishable_1"}).supabase_service_key is None
    assert not load_settings({}).use_supabase

