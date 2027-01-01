import json
import re

import httpx
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import database
import main
from config import load_settings
from conftest import DEMO, random_walk
from models import Rule
from services.groq_extractor import Strategy
from services.rules import normalize_all
from services.yahoo_client import YahooFinanceClient
from test_services import groq, llm

PDF = (DEMO / "demo_rsi_bollinger_pullback.pdf").read_bytes()
QUOTE = "The signal-day close must be above the 200-day simple moving average."
EXTRACTED = [
    llm(original_text="14-day RSI is below 30", value=45),
    llm(rule_type="filter", metric="close", period=None, value=None, operator=">", compare_metric="sma", compare_period=50, original_text=QUOTE),
    llm(rule_type="stop_loss", metric="stop_loss_pct", period=None, value=4, price_basis="close", original_text="closing price reaches 4 percent below"),
    llm(rule_type="target", metric="target_pct", period=None, value=6, price_basis="close", original_text="closing price reaches 6 percent above"),
    llm(rule_type="exit", metric="max_holding_days", period=None, value=10, original_text="10th trading session"),
    llm(rule_type="exit", metric="conflict_resolution", period=None, value=0, original_text="use the stop-loss rule first"),
]


def history(ticker, period=None, start=None, end=None):
    assert ticker == "TCS.NS"
    if period:
        frame = pd.DataFrame({"Close": [4000.0, 4100.5]}, index=pd.DatetimeIndex(["2024-01-04", "2024-01-05"]).tz_localize("Asia/Kolkata"))
        return frame, {"regularMarketPrice": 4100.5, "currency": "INR"}
    df = random_walk()
    df = df[(df["date"] >= start) & (df["date"] < end)]
    frame = df[["open", "high", "low", "close", "volume"]].rename(columns=str.capitalize)
    return frame.set_index(pd.DatetimeIndex(df["date"]).tz_localize("Asia/Kolkata")), {"currency": "INR"}


@pytest.fixture
def client(settings, monkeypatch):
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    market = YahooFinanceClient(history, lambda q: [])
    main.app.dependency_overrides[main.get_market] = lambda: market
    monkeypatch.setattr(main, "extract_strategies", lambda pages, s: main_extract(pages, s))
    yield TestClient(main.app)
    main.app.dependency_overrides.clear()


from services.groq_extractor import Strategy, extract_strategies as main_extract_real  # noqa: E402


def main_extract(pages, s):
    return main_extract_real(pages, s, groq(*EXTRACTED)[0])


def upload(client, **data):
    return client.post("/api/strategies", files={"file": ("demo.pdf", PDF)}, data={"name": "Pullback", "category": "Mean Reversion", **data})


def confirmed(client):
    sid = upload(client).json()["strategy"]["id"]
    rules = client.post(f"/api/strategies/{sid}/extract").json()["rules"]
    assert client.put(f"/api/strategies/{sid}/rules", json={"rules": rules, "confirm": True}).status_code == 200
    return sid


def body(sid, **kw):
    return {"strategyId": sid, "symbol": "TCS", "exchange": "NSE", "start": "2024-01-01", "end": "2025-05-01", **kw}


def test_upload_review_confirm_backtest(client):
    assert client.post("/api/strategies/validate", files={"file": ("demo.pdf", PDF)}).json()["pageCount"] == 1
    r = upload(client)
    assert r.status_code == 201 and r.json()["strategy"]["status"] == "uploaded"
    sid = r.json()["strategy"]["id"]
    assert client.post("/api/backtests", json=body(sid)).json()["error"]["code"] == "NOT_CONFIRMED"
    got = client.post(f"/api/strategies/{sid}/extract").json()
    assert len(got["rules"]) == 6 and got["pageCount"] == 1
    assert client.get("/api/strategies/confirmed").json()["strategies"] == []
    rules = got["rules"]
    rules[1]["original_text"] = "tampered"
    saved = client.put(f"/api/strategies/{sid}/rules", json={"rules": rules, "confirm": True}).json()
    assert saved["confirmed"] and saved["rules"][1]["original_text"] == QUOTE
    [c] = client.get("/api/strategies/confirmed").json()["strategies"]
    assert c["params"] == {"targetPct": 6, "stopLossPct": 4, "maxHoldingDays": 10, "conflictResolution": "stop_first", "exitBasis": "close"} and c["rule_count"] == 6

    bt = client.post("/api/backtests", json=body(sid)).json()
    assert (bt["params"]["targetPct"], bt["params"]["stopPct"], bt["params"]["maxHoldDays"], bt["params"]["exitBasis"]) == (6, 4, 10, "close")
    assert bt["trades"] and bt["ml"]["available"] and bt["metrics"]["accuracy"] == bt["ml"]["accuracy"] and bt["jobId"]
    assert bt["data"]["firstBar"] >= "2024-01-01" and bt["data"]["warmupBars"] > 250
    assert len(bt["equity"]) == len(bt["drawdown"]) == len(bt["prices"]) == bt["data"]["bars"]
    assert sum(t["pnl"] for t in bt["trades"]) == pytest.approx(bt["metrics"]["netPnl"], abs=0.5)
    [h] = client.get("/api/backtests").json()["backtests"]
    assert h["strategyName"] == "Pullback" and client.get(f"/api/backtests/{h['id']}").json()["backtest"]["trades"] == bt["trades"]
    assert client.post("/api/backtests", json=body(sid, targetPct=9)).json()["params"]["targetPct"] == 9


def test_a_document_with_several_strategies_becomes_several_strategies(client, monkeypatch):
    def several(pages, s):
        [one], warnings = main_extract(pages, s)
        return [Strategy("Alpha", one.rules), Strategy("Beta", one.rules[:4])], warnings
    monkeypatch.setattr(main, "extract_strategies", several)
    sid = upload(client).json()["strategy"]["id"]
    got = client.post(f"/api/strategies/{sid}/extract").json()
    assert [(s["name"], len(s["rules"])) for s in got["strategies"]] == [("Alpha", 6), ("Beta", 4)] and got["strategies"][0]["id"] == sid and got["rules"] == got["strategies"][0]["rules"]
    beta = got["strategies"][1]["id"]
    rows = lambda: {s["name"]: (s["status"], s["rule_count"], s["category"]) for s in client.get("/api/strategies").json()["strategies"]}  # noqa: E731
    assert rows() == {"Alpha": ("needs_review", 6, "Mean Reversion"), "Beta": ("needs_review", 4, "Mean Reversion")}
    # reading one of them again does not add the others twice, and deleting one keeps the shared file
    assert len(client.post(f"/api/strategies/{beta}/extract").json()["strategies"]) == 1 and len(rows()) == 2
    assert client.delete(f"/api/strategies/{sid}").json() == {"ok": True}
    assert client.post(f"/api/strategies/{beta}/extract").status_code == 200
    # a failure half-way leaves no extra strategies behind
    monkeypatch.setattr(database.SqliteRepository, "replace_rules", lambda *a, **k: 1 / 0)
    other = upload(client).json()["strategy"]["id"]
    assert client.post(f"/api/strategies/{other}/extract").status_code == 500
    assert rows() == {"Beta": ("needs_review", 4, "Mean Reversion"), "Pullback": ("failed", 0, "Mean Reversion")}


def test_list_controls_duplicate_edit_delete(client):
    sid = confirmed(client)
    copy = client.post(f"/api/strategies/{sid}/duplicate").json()["strategy"]
    assert copy["status"] == "confirmed" and copy["rule_count"] == 6
    upload(client, name="Another", category="Momentum")
    names = lambda q: [s["name"] for s in client.get(f"/api/strategies?{q}").json()["strategies"]]  # noqa: E731
    assert len(names("")) == 3 and names("search=another") == ["Another"] and names("search=DEMO.pdf&status=draft") == ["Another"]
    assert names("status=confirmed&sort=name") == ["Pullback", "Pullback (copy)"] and names("category=Momentum") == ["Another"]
    client.patch(f"/api/strategies/{sid}", json={"name": "Renamed", "category": "Hybrid"})
    assert names("")[0] == "Renamed"
    assert client.delete(f"/api/strategies/{sid}").json() == {"ok": True}
    # the copy still has its file
    assert client.post(f"/api/strategies/{copy['id']}/extract").status_code == 200
    assert client.get(f"/api/strategies/{sid}").status_code == 404


def test_draft_and_review_gate(client):
    sid = upload(client).json()["strategy"]["id"]
    rules = client.post(f"/api/strategies/{sid}/extract").json()["rules"]
    assert client.put(f"/api/strategies/{sid}/rules", json={"rules": rules, "confirm": False}).json()["status"] == "uploaded"
    rules[0]["value"] = None
    assert client.put(f"/api/strategies/{sid}/rules", json={"rules": rules, "confirm": True}).json()["error"]["code"] == "NEEDS_REVIEW"
    assert client.put(f"/api/strategies/{sid}/rules", json={"rules": rules, "confirm": False}).json()["status"] == "needs_review"


def test_market_health(client):
    r = client.get("/api/health/market").json()
    assert r["ok"] and set(r["checks"]) == {"quote", "history", "search"}


def test_stocks_and_errors(client):
    assert client.get("/api/stocks/search?q=tcs").json()["results"][0]["symbol"] == "TCS"
    assert client.get("/api/stocks/live/TCS?exchange=NSE").json()["price"] == 4100.5
    bad = client.post("/api/backtests", json=body("x", start="2025-01-01", end="2024-01-01"))
    assert bad.status_code == 400 and "before" in bad.json()["error"]["message"]
    assert client.post("/api/strategies", files={"file": ("a.exe", b"MZ")}, data={"name": "x"}).json()["error"]["code"] == "UNSUPPORTED_TYPE"


def test_cors_covers_errors(client):
    ok = {"Origin": "http://localhost:3000"}
    assert client.get("/api/strategies/nope", headers=ok).headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "access-control-allow-origin" not in client.get("/api/health", headers={"Origin": "https://evil.example"}).headers


# ---- Supabase, against a small in-memory imitation of PostgREST, Auth and Storage
class FakeSupabase:
    def __init__(self):
        self.tables, self.files, self.log, self.n = {}, {}, [], 0

    def __call__(self, req):
        path, service = req.url.path, req.headers["authorization"] == "Bearer sb_secret_1"
        self.log.append((req.method, path, service))
        if path == "/auth/v1/user":
            good = req.headers["authorization"] == "Bearer user-token"
            return httpx.Response(200 if good else 401, json={"id": "u1"} if good else {})
        if path.startswith("/storage"):
            if req.method == "POST":
                self.files[path.split("strategy-pdfs/")[1]] = req.content
            elif req.method == "GET":
                return httpx.Response(200, content=self.files[path.split("strategy-pdfs/")[1]])
            else:
                for p in json.loads(req.content)["prefixes"]:
                    self.files.pop(p)
            return httpx.Response(200, json={})
        name = path.rsplit("/", 1)[1]
        rows, q = self.tables.setdefault(name, []), dict(req.url.params)

        def match(r):
            for k, v in q.items():
                if k in ("select", "order", "limit"):
                    continue
                op, _, value = v.partition(".")
                if not (str(r.get(k)) == value if op == "eq" else str(r.get(k)) in value.strip("()").split(",")):
                    return False
            return True
        if req.method == "POST":
            assert name != "stocks" or service
            data = json.loads(req.content)
            out = []
            for d in data if isinstance(data, list) else [data]:
                self.n += 1
                out.append({"id": f"00000000-0000-0000-0000-{self.n:012d}", "created_at": "2026-01-01", "updated_at": f"2026-01-01T{self.n:06d}", **d})
            rows.extend(out)
            return httpx.Response(201, json=out)
        found = [r for r in rows if match(r)]
        if req.method == "PATCH":
            for r in found:
                r.update(json.loads(req.content))
        if req.method == "DELETE":
            self.tables[name] = [r for r in rows if r not in found]
        if "extracted_rules(" in q.get("select", ""):
            found = [{**r, "extracted_rules": [x for x in self.tables.get("extracted_rules", []) if x["strategy_id"] == r["id"]]} for r in found]
        return httpx.Response(200, json=found)


@pytest.fixture
def supa(client, monkeypatch, tmp_path):
    s = load_settings({"SUPABASE_URL": "https://x.supabase.co", "SUPABASE_KEY": "sb_secret_1", "NEXT_PUBLIC_SUPABASE_ANON_KEY": "sb_publishable_1", "GROQ_API_KEY": "test"})
    fake = FakeSupabase()
    monkeypatch.setattr(main, "get_settings", lambda: s)
    monkeypatch.setattr(database, "_http", httpx.Client(transport=httpx.MockTransport(fake)))
    database._users.clear()
    client.headers["Authorization"] = "Bearer user-token"
    return client, fake


def test_supabase_needs_a_valid_login(supa):
    client, _ = supa
    assert client.get("/api/strategies", headers={"Authorization": "Bearer nope"}).status_code == 401
    client.headers.pop("Authorization")
    assert client.get("/api/strategies").json()["error"]["code"] == "UNAUTHENTICATED"


def test_supabase_full_flow_acts_as_the_user(supa):
    client, fake = supa
    sid = confirmed(client)
    assert list(fake.files) == [f"u1/{sid}/demo.pdf"] and all(r["user_id"] == "u1" for r in fake.tables["extracted_rules"])
    bt = client.post("/api/backtests", json=body(sid)).json()
    assert bt["jobId"] and len(fake.tables["backtest_trades"]) == len(bt["trades"]) and fake.tables["backtest_jobs"][0]["status"] == "COMPLETED"
    # the service key is used for one thing only: adding the shared stock row
    assert {(m, p) for m, p, service in fake.log if service} == {("POST", "/rest/v1/stocks")}
    client.delete(f"/api/strategies/{sid}")
    assert fake.files == {} and fake.tables["strategies"] == []


def test_large_file_comes_from_the_users_own_storage_folder(supa):
    client, fake = supa
    path = "u1/incoming/11111111-2222-3333-4444-555555555555/demo.pdf"
    fake.files[path] = PDF
    assert client.post("/api/strategies/validate", data={"storage_path": path}).json()["ok"] and path not in fake.files
    fake.files[path] = PDF
    sid = client.post("/api/strategies", data={"name": "Big", "storage_path": path}).json()["strategy"]["id"]
    assert list(fake.files) == [f"u1/{sid}/demo.pdf"]
    for bad in (path.replace("u1/", "u2/", 1), f"u1/{sid}/demo.pdf", path.replace("demo.pdf", "../demo.pdf")):
        assert client.post("/api/strategies/validate", data={"storage_path": bad}).json()["error"]["code"] == "BAD_PATH"
    assert client.post("/api/strategies/validate").status_code == 400


def test_supabase_rows_match_the_real_schema(supa):
    """Every column that is written exists in the project's migration."""
    client, fake = supa
    client.post("/api/backtests", json=body(confirmed(client)))
    sql = (DEMO.parents[1] / "supabase/migrations/0001_init.sql").read_text("utf-8")
    for table in ("strategies", "extracted_rules", "stocks", "backtest_jobs", "backtest_trades", "backtest_results"):
        ddl = re.search(rf"create table public\.{table} \((.*?)\n\);", sql, re.S).group(1)
        columns = set(re.findall(r"^\s{2}(\w+)\s", ddl, re.M))
        assert fake.tables[table] and set().union(*fake.tables[table]) - columns <= ({"created_at", "updated_at", "id"}), table


# ---------------------------------------------------------------- security
@pytest.mark.parametrize("name, data, status", [
    ("tool.exe", b"MZ\x90\x00 not a document", 415), ("photo.jpg", b"\xff\xd8\xff\xe0 image", 415), ("noextension", b"some text that is long enough", 415),
    ("fake.pdf", b"MZ\x90\x00 renamed program, not a pdf", 400), ("fake.docx", b"plain text renamed to docx, long enough", 400),
    ("fake.txt", b"MZ\x90\x00\x03\x00\x00 renamed program, long enough to look like text", 400), ("zip.docx", b"PK\x03\x04 broken archive, long enough", 422),
    ("empty.pdf", b"", 400), ("big.txt", b"a" * (10 * 1024 * 1024 + 1), 413),
])
def test_bad_files_are_refused_by_the_server(client, name, data, status):
    answer = client.post("/api/strategies", files={"file": (name, data, "application/pdf")}, data={"name": "x"})
    assert answer.status_code == status and answer.json()["error"]["message"]
    report = client.post("/api/strategies/validate", files={"file": (name, data, "application/pdf")})
    assert report.status_code == 200 and report.json()["ok"] is False
    assert client.get("/api/strategies").json()["strategies"] == []


def test_injection_text_is_stored_as_plain_text(client):
    name = "'); drop table strategies;-- <script>alert(1)</script>"
    sid = upload(client, name=name + "\x00\x07", description="<img src=x onerror=alert(1)>\x00").json()["strategy"]["id"]
    row = client.get(f"/api/strategies/{sid}").json()["strategy"]
    assert row["name"] == name and row["description"] == "<img src=x onerror=alert(1)>"
    assert client.get("/api/strategies", params={"search": "' or 1=1 --"}).json()["strategies"] == []
    assert client.get("/api/strategies/' or 1=1").status_code == 400
    assert client.patch(f"/api/strategies/{sid}", json={"name": "a\u0000b"}).json()["strategy"]["name"] == "ab"


@pytest.mark.parametrize("body", [
    {"symbol": "TCS;DROP"}, {"symbol": "../../etc"}, {"start": "2024-06-01", "end": "2024-01-01"}, {"start": "2024-01-01", "end": "2024-01-01"}, {"start": "nonsense"},
    {"initialCapital": -1}, {"positionPct": 101}, {"targetPct": 0}, {"stopPct": 100}, {"commissionPct": -1}, {"ambiguousBar": "both"}, {"maxHoldDays": -1},
])
def test_invalid_backtest_input(client, body):
    good = {"strategyId": "00000000-0000-4000-8000-000000000000", "symbol": "TCS", "start": "2024-01-01", "end": "2024-06-01"}
    answer = client.post("/api/backtests", json={**good, **body})
    assert answer.status_code == 400 and answer.json()["error"]["code"] == "VALIDATION"


@pytest.mark.parametrize("unit", ["atr=0", "atr=-5", "stddev=abc", "stddev=nan", "macd=0/0/0", "macd=1/2", "lag=-3", "lag=1e9", "atr=99999999999999999999"])
def test_impossible_indicator_settings_never_crash(client, unit):
    from conftest import rule
    from services.backtest_engine import build_signals
    for metric in ("keltner_upper", "bb_upper", "macd"):
        build_signals(random_walk(60), [rule(metric=metric, period=20, value=1, value_unit=unit)])


def test_cors_and_headers(client):
    assert load_settings({"VERCEL": "1"}).cors_origins == ("https://stockbuddy-mocha.vercel.app",)
    assert all("localhost" in o or "127.0.0.1" in o for o in load_settings({}).cors_origins)
    evil = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in evil.headers
    assert evil.headers["cache-control"] == "no-store" and evil.headers["x-content-type-options"] == "nosniff"
    assert client.options("/api/strategies", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"}).status_code == 400


def test_every_data_endpoint_needs_a_sign_in(tmp_path, monkeypatch):
    live = load_settings({"SUPABASE_URL": "https://x.supabase.co", "NEXT_PUBLIC_SUPABASE_ANON_KEY": "anon", "QUANTORA_DATA_DIR": str(tmp_path)})
    monkeypatch.setattr(main, "get_settings", lambda: live)
    c, sid, public = TestClient(main.app), "00000000-0000-4000-8000-000000000000", {"/api/health", "/api/health/market"}
    checked = 0
    for path, methods in main.app.openapi()["paths"].items():
        if path in public:
            continue
        for method in methods:
            url = path.replace("{sid}", sid).replace("{job_id}", sid).replace("{symbol}", "TCS")
            assert c.request(method, url, **({"data": {"name": "x"}} if url == "/api/strategies" and method == "post" else {"json": {"rules": [], "strategyId": sid, "symbol": "TCS", "start": "2024-01-01", "end": "2024-02-01"}} if method in ("put", "patch", "post") else {})).status_code == 401, (method, path)
            checked += 1
    assert checked >= 14


def test_hosted_site_without_supabase_refuses_instead_of_sharing_local_data(client, monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    res = client.get("/api/strategies")
    assert res.status_code == 503 and res.json()["error"]["code"] == "NOT_CONFIGURED"


def five_strategies(client, monkeypatch):
    def rules(i):
        rule = lambda **k: Rule(original_text=f"rule {k}", confidence=0.9, **k)  # noqa: E731
        out = [rule(rule_type="entry", metric="rsi", period=14, operator="<", value=60 + i), rule(rule_type="target", metric="target_pct", value=5 + i), rule(rule_type="stop_loss", metric="stop_loss_pct", value=3)]
        if i == 1:
            out.append(rule(rule_type="filter", metric="unsupported", ambiguous=True, ambiguity_note="Not testable."))
        return normalize_all(out)
    monkeypatch.setattr(main, "extract_strategies", lambda pages, s: ([Strategy(f"S{i}", rules(i)) for i in range(5)], []))
    sid = upload(client).json()["strategy"]["id"]
    return client.post(f"/api/strategies/{sid}/extract").json()["strategies"]


def test_confirm_batch_confirms_every_strategy_and_every_rule(client, monkeypatch):
    found = five_strategies(client, monkeypatch)
    assert len(found) == 5
    accept = [{"id": s["id"], "name": s["name"] + " ok", "category": "Momentum", "rules": [{**r, "user_acknowledged": True} for r in s["rules"]]} for s in found]
    res = client.post("/api/strategies/confirm-batch", json={"strategies": accept}).json()
    assert [s["name"] for s in res["confirmed"]] == [f"S{i} ok" for i in range(5)] and res["failed"] == []
    rows = client.get("/api/strategies").json()["strategies"]
    assert {(r["status"], r["category"]) for r in rows} == {("confirmed", "Momentum")}
    for s in found:
        saved = client.get(f"/api/strategies/{s['id']}").json()["strategy"]["extracted_rules"]
        assert saved and all(r["confirmed"] for r in saved) and len(saved) == len(s["rules"])
    assert len(client.get("/api/strategies/confirmed").json()["strategies"]) == 5
    out = client.post("/api/backtests", json=body(found[1]["id"])).json()  # the untestable rule is kept and reported, never silently used
    assert len(out["skippedRules"]) == 1 and any("left out" in w for w in out["warnings"])


def test_confirm_batch_reports_what_is_still_open_and_keeps_the_rest(client, monkeypatch):
    found = five_strategies(client, monkeypatch)
    items = [{"id": s["id"]} for s in found] + [{"id": "someone-elses"}]  # saved rules, nothing acknowledged
    res = client.post("/api/strategies/confirm-batch", json={"strategies": items}).json()
    assert len(res["confirmed"]) == 4 and [f["id"] for f in res["failed"]] == [found[1]["id"], "someone-elses"] and "cannot be tested" in res["failed"][0]["error"]
    assert client.get(f"/api/strategies/{found[1]['id']}").json()["strategy"]["status"] == "needs_review"
    assert client.post("/api/strategies/confirm-batch", json={"strategies": []}).status_code in (400, 422)


def test_a_strategy_with_only_untestable_entries_cannot_be_confirmed(client):
    sid = upload(client).json()["strategy"]["id"]
    rules = [{"rule_type": "entry", "metric": "unsupported", "original_text": "buy on a good feeling", "ambiguous": True, "user_acknowledged": True}]
    res = client.put(f"/api/strategies/{sid}/rules", json={"rules": rules, "confirm": True})
    assert res.status_code == 422 and "entry rules can be tested" in res.json()["error"]["message"]


def test_confirm_batch_writes_every_strategy_to_supabase(tmp_path, monkeypatch):
    """Same call against a small stand-in for Supabase's REST API: each strategy and each rule must end up confirmed, as the signed-in user."""
    ids = [f"00000000-0000-4000-8000-00000000000{i}" for i in range(5)]
    strategies = {x: {"id": x, "user_id": "u1", "name": "S", "status": "needs_review", "extraction_error": None} for x in ids}
    rules = {f"r{i}": {"id": f"r{i}", "strategy_id": x, "position": 0, "confirmed": False, "rule_type": "entry", "metric": "rsi", "period": 14, "operator": "<", "value": 30,
                       "original_text": "RSI below 30", "source_page": 1, "confidence": 0.9, "ambiguous": False, "user_acknowledged": False} for i, x in enumerate(ids)}

    def rest(req):
        assert req.headers["authorization"] == "Bearer user-token"
        table, q = req.url.path.rsplit("/", 1)[-1], dict(req.url.params)
        if table == "user":
            return httpx.Response(200, json={"id": "u1"})
        if table == "strategies":
            row = strategies.get(q["id"][3:])
            if req.method == "PATCH" and row:
                row.update(json.loads(req.content))
            return httpx.Response(200, json=[{**row, "extracted_rules": [r for r in list(rules.values()) if r["strategy_id"] == row["id"]]}] if row else [])
        if req.method == "GET":
            return httpx.Response(200, json=[{"id": r["id"]} for r in list(rules.values()) if r["strategy_id"] == q["strategy_id"][3:]])
        if req.method == "DELETE":
            for rid in q["id"][4:-1].split(","):
                del rules[rid]
            return httpx.Response(200, json=[])
        new = [{**r, "id": f"n-{r['strategy_id']}-{r['position']}"} for r in json.loads(req.content)]
        rules.update({r["id"]: r for r in new})
        return httpx.Response(201, json=new)
    live = load_settings({"SUPABASE_URL": "https://x.supabase.co", "NEXT_PUBLIC_SUPABASE_ANON_KEY": "anon", "QUANTORA_DATA_DIR": str(tmp_path)})
    monkeypatch.setattr(main, "get_settings", lambda: live)
    monkeypatch.setattr(database, "_http", httpx.Client(transport=httpx.MockTransport(rest)))
    monkeypatch.setattr(database, "_users", {})
    res = TestClient(main.app).post("/api/strategies/confirm-batch", json={"strategies": [{"id": s} for s in strategies]}, headers={"Authorization": "Bearer user-token"})
    assert res.status_code == 200 and len(res.json()["confirmed"]) == 5 and res.json()["failed"] == []
    assert {s["status"] for s in strategies.values()} == {"confirmed"}
    assert len(rules) == 5 and all(r["confirmed"] and r["user_id"] == "u1" for r in rules.values())
