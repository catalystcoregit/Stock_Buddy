import hashlib
import hmac
import io
import json
from datetime import date

import httpx
import pytest
from docx import Document

from config import ApiError, load_settings
from conftest import DEMO, rule
from services.delta_exchange import DeltaExchangeClient, sign
from services.documents import parse_document, validation_report
from services.groq_extractor import _chunks, extract_rules
from services.rules import confirmation_problems, normalize_rule, strategy_params
from services.twelvedata_client import TwelveDataClient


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
    once = normalize_rule(rule(metric="sma", value=5))
    assert normalize_rule(once).ambiguity_note == once.ambiguity_note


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


def groq(*rules, status=200):
    seen = []

    def handler(req):
        seen.append(json.loads(req.content))
        assert req.headers["authorization"] == "Bearer test"
        return httpx.Response(status, json={"choices": [{"message": {"content": json.dumps({"rules": rules})}}]} if status == 200 else {"error": {"message": "bad"}})
    return http(handler), seen


def test_extraction_maps_options_and_checks_quotes(settings):
    text = "[Page 1]\nBuy when RSI is below 30. Stop loss 4 percent on the close. Exit at the close above the 20-day average."
    client, seen = groq(
        llm(), llm(),
        llm(rule_type="stop_loss", metric="stop_loss_pct", period=None, value=-4, price_basis="close", original_text="Stop loss 4 percent on the close"),
        llm(rule_type="exit", metric="close", period=None, value=None, compare_metric="sma", compare_period=20, operator=">", exit_fill="close", original_text="Exit at the close above the 20-day average"),
        llm(value=25, original_text="A sentence that is not there"),
    )
    rules, _ = extract_rules([text], settings, client)
    assert len(rules) == 4  # the duplicate is dropped
    assert (rules[1].value, rules[1].option("basis"), rules[2].option("fill")) == (4, "close", "close")
    assert [r.ambiguous for r in rules] == [False, False, False, True]
    assert strategy_params(rules) == {"targetPct": None, "stopLossPct": 4, "maxHoldingDays": None, "conflictResolution": None, "exitBasis": "close"}
    schema = seen[0]["response_format"]["json_schema"]["schema"]["properties"]["rules"]["items"]
    assert set(schema["required"]) == set(schema["properties"]) and schema["additionalProperties"] is False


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


# ---- twelve data
def bar(day, o=10, h=11, l=9, c=10):
    return {"datetime": day, "open": str(o), "high": str(h), "low": str(l), "close": str(c), "volume": "100"}


def test_daily_parsing_caching_and_exclusive_end(settings):
    calls = []

    def handler(req):
        calls.append(req)
        return httpx.Response(200, json={"meta": {"currency": "INR", "exchange_timezone": "Asia/Kolkata"}, "values": [
            bar("2024-01-03"), bar("2024-01-02"), bar("2024-01-04", h=1), bar("2024-01-05"), bar("2024-01-06")]})
    td = TwelveDataClient(settings, http(handler))
    df, info = td.daily("TCS", "NSE", date(2024, 1, 1), date(2024, 1, 5))
    assert df["date"].tolist() == ["2024-01-02", "2024-01-03", "2024-01-05"] and info["dropped"] == 1 and info["currency"] == "INR"
    assert calls[0].url.params["end_date"] == "2024-01-06" and "test" not in str(calls[0].url) and calls[0].headers["authorization"] == "apikey test"
    td.daily("TCS", "NSE", date(2024, 1, 1), date(2024, 1, 5))
    assert len(calls) == 1


@pytest.mark.parametrize("code,expected", [(401, "MARKET_DATA_AUTH"), (403, "PLAN_LIMIT"), (429, "RATE_LIMITED"), (404, "NO_DATA")])
def test_twelvedata_errors(settings, code, expected):
    td = TwelveDataClient(settings, http(lambda r: httpx.Response(200, json={"status": "error", "code": code, "message": "m"})))
    with pytest.raises(ApiError) as e:
        td.live("TCS", "NSE")
    assert e.value.code == expected


def test_local_rate_limit(settings):
    td = TwelveDataClient(settings, http(lambda r: httpx.Response(200, json={"data": []})))
    for i in range(8):
        td.search(f"q{i}")
    with pytest.raises(ApiError) as e:
        td.search("one more")
    assert e.value.code == "RATE_LIMITED"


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

