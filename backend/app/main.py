import hashlib
import json
import os
import re
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import database, live, market


@asynccontextmanager
async def lifespan(app):
    database.initialize()
    yield


app = FastAPI(title="Market Workbench", version="1.0.0", lifespan=lifespan)
origins = [s.strip() for s in os.environ.get("ALLOWED_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173").split(",")]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=True,
                   allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Content-Type", "Idempotency-Key"])


def fail(code, message, status=400):
    raise HTTPException(status, detail={"code": code, "message": message})


@app.exception_handler(HTTPException)
async def http_error(request, exception):
    detail = exception.detail
    if not isinstance(detail, dict):
        detail = {"code": "HTTP_ERROR", "message": str(detail)}
    return JSONResponse({"error": detail}, status_code=exception.status_code)


@app.exception_handler(RequestValidationError)
async def validation_error(request, exception):
    return JSONResponse({"error": {"code": "INVALID_INPUT", "message": "输入格式有误，请检查参数。"}}, status_code=400)


@app.middleware("http")
async def response_headers(request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def current_account(request: Request, workbench_session: str | None = Cookie(default=None)):
    if request.method != "GET":
        origin = request.headers.get("origin")
        allowed = [str(request.base_url).rstrip("/"), *origins]
        if origin and origin.rstrip("/") not in allowed:
            fail("ORIGIN_REJECTED", "当前来源未获允许。", 403)
    account_id = database.account_for_token(workbench_session)
    if not account_id:
        fail("SESSION_REQUIRED", "请刷新页面以初始化体验账户。", 401)
    return account_id


def instrument(symbol):
    if not re.fullmatch(r"[A-Za-z0-9:.]{1,32}", symbol.strip()):
        fail("INVALID_SYMBOL", "代码仅支持字母、数字、点号与交易所前缀。")
    item = market.find_symbol(symbol)
    if not item:
        fail("SYMBOL_NOT_FOUND", "尚未收录该标的，可选择搜索列表中的样例。", 404)
    return item


def public_data(load, *args):
    try:
        return load(*args)
    except live.UnknownSymbol:
        fail("SYMBOL_NOT_FOUND", "公开报价源尚未收录该代码，请按市场重新搜索。", 404)
    except live.Unavailable as error:
        fail("SOURCE_UNAVAILABLE", str(error), 502)


def listed_instrument(symbol):
    return market.find_symbol(symbol) or public_data(live.resolve, symbol)


def now():
    return datetime.now(timezone.utc).isoformat()


@app.get("/api/v1/health")
def health():
    return {"status": "ok", "data_source": "public-market", "compatibility_default": "mock",
            "timestamp": now(), "storage": "sqlite", "version": "1.1.0"}


@app.post("/api/v1/session")
def session(response: Response, workbench_session: str | None = Cookie(default=None)):
    account_id = database.account_for_token(workbench_session)
    if not account_id:
        account_id, token = database.create_account()
        response.set_cookie("workbench_session", token, httponly=True, samesite="lax",
                            secure=os.environ.get("COOKIE_SECURE") == "1", max_age=30 * 86400)
    return {"account_id": account_id[:8], "mode": "paper", "currency": "USD"}


@app.get("/api/v1/symbols")
@app.get("/api/v1/stocks/search")
def symbols(q: str = Query(default="", max_length=80), market_filter: Literal["ALL", "US", "CN", "HK"] = Query(default="ALL", alias="market"),
            source: Literal["mock", "market"] = "mock"):
    if source == "market":
        return public_data(live.search, q, market_filter)
    return {"items": market.search_symbols(q, market_filter)}


@app.get("/api/v1/market-overview")
def market_overview():
    instruments = [live.from_key(key) for key in live.QUICK_IDS]
    result = public_data(live.quotes, instruments)
    return {"items": [result["items"].get(item["id"], item) for item in instruments], "stale": result.get("stale", False)}


@app.get("/api/v1/quotes/{symbol}")
@app.get("/api/v1/stocks/{symbol}/quote")
def quote(symbol: str, offset: int = Query(default=0, ge=-500, le=500),
          source: Literal["mock", "market"] = "mock"):
    if source == "market":
        return public_data(live.quote, public_data(live.resolve, symbol))
    return market.mock_quote(instrument(symbol), offset)


@app.get("/api/v1/history/{symbol}")
@app.get("/api/v1/stocks/{symbol}/history")
def history(symbol: str, range: Literal["1D", "5D", "1M", "3M", "1Y"] = "1M",
            interval: Literal["5m", "1d", "1w"] = "1d",
            source: Literal["mock", "stooq", "market"] = "mock", offset: int = Query(default=0, ge=-500, le=500)):
    if source == "market":
        return public_data(live.history, public_data(live.resolve, symbol), range, interval)
    item = instrument(symbol)
    if source == "stooq":
        try:
            return {"symbol": item["id"], **market.external_history(item)}
        except Exception:
            fail("SOURCE_UNAVAILABLE", "公开历史源当前不可用或未覆盖该市场，请切回模拟数据。", 502)
    if range == "1D":
        interval = "5m"
    return {"symbol": item["id"], "points": market.history(item, interval, range, offset),
            "data_mode": "mock", "is_mock": True, "source": "确定性教学样例", "as_of": market.SAMPLE_TIME}


@app.get("/api/v1/news")
def news(symbol: str):
    return {"items": market.news(instrument(symbol))}


@app.get("/api/v1/insights")
def insights(symbol: str):
    return market.insight(instrument(symbol))


@app.get("/api/v1/research")
def research(symbol: str):
    return public_data(live.research, public_data(live.resolve, symbol))


@app.get("/api/v1/coverage")
def coverage(source: Literal["mock", "market"] = "mock"):
    if source == "market":
        return {"as_of": now(), "scope": "按代码检索 · 逐标的验证",
                "items": [{"market": region, "searchable": None, "quote": "腾讯行情", "history": "东方财富",
                           "realtime": "定时刷新 · 可能延迟",
                           "trading": "独立模拟模式" if region == "US" else "行情与自选",
                           "external": "巨潮公告 · Yahoo Finance RSS" if region == "CN" else "Yahoo Finance RSS"}
                          for region in ("US", "CN", "HK")]}
    return {"as_of": now(), "scope": "本地预置样例集",
            "items": [{"market": value, "searchable": len(market.search_symbols("", value)),
                       "quote": "模拟", "history": "模拟", "realtime": "模拟回放",
                       "trading": "USD 模拟账户" if value == "US" else "待接入",
                       "external": "Stooq 历史日线，按次验证" if value == "US" else "待接入"}
                      for value in ("US", "CN", "HK")]}


@app.get("/api/v1/watchlist")
def watchlist(source: Literal["mock", "market"] = "mock", account_id=Depends(current_account)):
    with database.connection() as db:
        ids = [row["symbol"] for row in db.execute("SELECT symbol FROM watchlist WHERE account_id=? ORDER BY rowid", (account_id,))]
    if source == "mock":
        fixtures = [item for symbol in ids if (item := market.find_symbol(symbol))]
        return {"items": [market.mock_quote(item) for item in fixtures]}
    instruments = [live.from_key(symbol) for symbol in ids]
    try:
        result = live.quotes(instruments)
        items = result["items"]
        return {"items": [items.get(item["id"], item) for item in instruments], "stale": result.get("stale", False)}
    except live.Unavailable:
        return {"items": instruments, "unavailable": True}


@app.put("/api/v1/watchlist/{symbol}")
def add_watch(symbol: str, account_id=Depends(current_account)):
    item = listed_instrument(symbol)
    if not market.find_symbol(symbol):
        public_data(live.quote, item)
    with database.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        count = db.execute("SELECT COUNT(*) FROM watchlist WHERE account_id=?", (account_id,)).fetchone()[0]
        exists = db.execute("SELECT 1 FROM watchlist WHERE account_id=? AND symbol=?", (account_id, item["id"])).fetchone()
        if count >= 60 and not exists:
            fail("WATCHLIST_LIMIT", "自选列表已达到 60 个标的。", 409)
        db.execute("INSERT OR IGNORE INTO watchlist(account_id,symbol) VALUES (?,?)", (account_id, item["id"]))
    return {"ok": True}


@app.delete("/api/v1/watchlist/{symbol}")
def remove_watch(symbol: str, account_id=Depends(current_account)):
    item = listed_instrument(symbol)
    with database.connection() as db:
        db.execute("DELETE FROM watchlist WHERE account_id=? AND symbol=?", (account_id, item["id"]))
    return {"ok": True}


class OrderPreview(BaseModel):
    symbol: str
    side: Literal["buy", "sell"]
    quantity: int = Field(strict=True, ge=1, le=100000)
    offset: int = Field(default=0, ge=-500, le=500)


class OrderSubmission(BaseModel):
    preview_id: str = Field(min_length=20, max_length=1024)


def make_preview(payload, account_id):
    import base64
    import hmac
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    signature = hmac.new(account_id.encode(), raw, hashlib.sha256).hexdigest()
    return base64.urlsafe_b64encode(raw).decode() + "." + signature


def unpack_preview(token, account_id):
    import base64
    import hmac
    try:
        encoded, signature = token.rsplit(".", 1)
        data = json.loads(base64.urlsafe_b64decode(encoded))
        expected = make_preview(data, account_id).rsplit(".", 1)[1]
        if not hmac.compare_digest(signature, expected):
            raise ValueError()
        return data
    except Exception:
        fail("INVALID_PREVIEW", "订单预览无效，请重新预览。")


@app.post("/api/v1/orders/preview")
def preview(body: OrderPreview, account_id=Depends(current_account)):
    item = instrument(body.symbol)
    if item["currency"] != "USD" or item.get("index"):
        fail("MARKET_NOT_TRADABLE", "该模拟账户仅支持 USD 股票，其他市场可查询与加入自选。", 409)
    price = market.cents(market.mock_quote(item, body.offset)["price"])
    payload = {"symbol": item["id"], "side": body.side, "quantity": body.quantity,
               "price_cents": price, "expires_at": int(time.time()) + 120}
    return {**payload, "preview_id": make_preview(payload, account_id),
            "total": price * body.quantity / 100, "price": price / 100, "currency": "USD", "mode": "paper"}


def serialize_order(row):
    return {"id": row["id"], "symbol": row["symbol"], "side": row["side"], "quantity": row["quantity"],
            "price": row["price_cents"] / 100, "total": row["price_cents"] * row["quantity"] / 100,
            "created_at": row["created_at"], "status": "filled", "mode": "paper"}


@app.post("/api/v1/orders")
def submit_order(body: OrderSubmission, idempotency_key: str = Header(alias="Idempotency-Key"),
                 account_id=Depends(current_account)):
    import secrets
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", idempotency_key):
        fail("INVALID_IDEMPOTENCY_KEY", "请使用有效的请求标识。")
    payload = unpack_preview(body.preview_id, account_id)
    digest = hashlib.sha256(body.preview_id.encode()).hexdigest()
    with database.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT * FROM orders WHERE account_id=? AND idem_key=?", (account_id, idempotency_key)).fetchone()
        if existing:
            if existing["request_hash"] != digest:
                fail("IDEMPOTENCY_CONFLICT", "该请求标识已用于另一笔订单。", 409)
            return serialize_order(existing)
        if payload["expires_at"] < time.time():
            fail("PREVIEW_EXPIRED", "报价快照已过期，请重新预览。", 409)
        symbol, side = payload["symbol"], payload["side"]
        quantity, price = payload["quantity"], payload["price_cents"]
        account = db.execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
        position = db.execute("SELECT * FROM positions WHERE account_id=? AND symbol=?", (account_id, symbol)).fetchone()
        held = position["quantity"] if position else 0
        cost = position["cost_cents"] if position else 0
        amount = quantity * price
        realized = 0
        if side == "buy":
            if amount > account["cash_cents"]:
                fail("INSUFFICIENT_CASH", "模拟现金不足，请减少股数。", 409)
            held += quantity
            cost += amount
            cash_change = -amount
        else:
            if quantity > held:
                fail("INSUFFICIENT_SHARES", "可卖股数不足。", 409)
            removed_cost = cost if held == quantity else int((market.Decimal(cost) * quantity / held).quantize(market.Decimal("1"), rounding=market.ROUND_HALF_UP))
            cost -= removed_cost
            held -= quantity
            realized = amount - removed_cost
            cash_change = amount
        db.execute("UPDATE accounts SET cash_cents=cash_cents+?,realized_cents=realized_cents+? WHERE id=?",
                   (cash_change, realized, account_id))
        db.execute("INSERT INTO positions(account_id,symbol,quantity,cost_cents) VALUES (?,?,?,?) ON CONFLICT(account_id,symbol) DO UPDATE SET quantity=excluded.quantity,cost_cents=excluded.cost_cents",
                   (account_id, symbol, held, cost))
        order_id = secrets.token_hex(12)
        db.execute("INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?)",
                   (order_id, account_id, idempotency_key, digest, symbol, side, quantity, price, now()))
        row = db.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
    return serialize_order(row)


@app.get("/api/v1/orders")
def orders(account_id=Depends(current_account)):
    with database.connection() as db:
        rows = db.execute("SELECT * FROM orders WHERE account_id=? ORDER BY rowid DESC LIMIT 100", (account_id,)).fetchall()
    return {"items": [serialize_order(row) for row in rows]}


@app.get("/api/v1/portfolio")
def portfolio(account_id=Depends(current_account)):
    with database.connection() as db:
        account = db.execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
        rows = db.execute("SELECT * FROM positions WHERE account_id=? AND quantity>0", (account_id,)).fetchall()
    positions = []
    value = 0
    cost = 0
    for row in rows:
        item = instrument(row["symbol"])
        price = market.cents(item["price"])
        total = price * row["quantity"]
        value += total
        cost += row["cost_cents"]
        positions.append({"symbol": item["id"], "name": item["name"], "quantity": row["quantity"],
                          "average_cost": row["cost_cents"] / row["quantity"] / 100,
                          "price": price / 100, "market_value": total / 100,
                          "unrealized": (total - row["cost_cents"]) / 100})
    return {"cash": account["cash_cents"] / 100, "realized": account["realized_cents"] / 100,
            "unrealized": (value - cost) / 100, "equity": (account["cash_cents"] + value) / 100,
            "currency": "USD", "mode": "paper", "positions": positions,
            "valuation": "基准模拟报价"}


class ThreadBody(BaseModel):
    symbol: str
    body: str = Field(min_length=1, max_length=1000)


class CommentBody(BaseModel):
    body: str = Field(min_length=1, max_length=500)


def text_body(value):
    value = value.strip()
    if not value:
        fail("EMPTY_CONTENT", "请输入内容。")
    return value


@app.get("/api/v1/threads")
def threads(symbol: str, account_id=Depends(current_account)):
    item = listed_instrument(symbol)
    with database.connection() as db:
        rows = db.execute("SELECT * FROM threads WHERE symbol=? ORDER BY id DESC LIMIT 30", (item["id"],)).fetchall()
        result = []
        for row in rows:
            comments = db.execute("SELECT * FROM comments WHERE thread_id=? ORDER BY id", (row["id"],)).fetchall()
            result.append({"id": row["id"], "author": "同学 " + row["account_id"][:6], "body": row["body"],
                           "created_at": row["created_at"], "mine": row["account_id"] == account_id,
                           "comments": [{"body": r["body"], "author": "同学 " + r["account_id"][:6], "created_at": r["created_at"]} for r in comments]})
    return {"items": result}


@app.post("/api/v1/threads")
def create_thread(body: ThreadBody, account_id=Depends(current_account)):
    item = listed_instrument(body.symbol)
    if not market.find_symbol(body.symbol):
        public_data(live.quote, item)
    with database.connection() as db:
        count = db.execute("SELECT COUNT(*) FROM threads WHERE account_id=? AND created_at>?",
                           (account_id, datetime.fromtimestamp(time.time() - 60, timezone.utc).isoformat())).fetchone()[0]
        if count >= 5:
            fail("RATE_LIMIT", "发帖较频繁，请稍后再试。", 429)
        cursor = db.execute("INSERT INTO threads(account_id,symbol,body,created_at) VALUES (?,?,?,?)",
                            (account_id, item["id"], text_body(body.body), now()))
    return {"id": cursor.lastrowid}


@app.post("/api/v1/threads/{thread_id}/comments")
def create_comment(thread_id: int, body: CommentBody, account_id=Depends(current_account)):
    with database.connection() as db:
        if not db.execute("SELECT 1 FROM threads WHERE id=?", (thread_id,)).fetchone():
            fail("THREAD_NOT_FOUND", "讨论不存在。", 404)
        db.execute("INSERT INTO comments(thread_id,account_id,body,created_at) VALUES (?,?,?,?)",
                   (thread_id, account_id, text_body(body.body), now()))
    return {"ok": True}


@app.post("/api/v1/threads/{thread_id}/report")
def report_thread(thread_id: int, account_id=Depends(current_account)):
    with database.connection() as db:
        if not db.execute("SELECT 1 FROM threads WHERE id=?", (thread_id,)).fetchone():
            fail("THREAD_NOT_FOUND", "讨论不存在。", 404)
        db.execute("INSERT OR IGNORE INTO reports VALUES (?,?,?)", (thread_id, account_id, now()))
    return {"ok": True, "message": "举报已记录，待维护者处理。"}


static_dir = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parents[2] / "frontend" / "dist")).resolve()
if static_dir.is_dir():
    app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")

    @app.get("/")
    def frontend():
        return FileResponse(static_dir / "index.html")

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon():
        return Response(status_code=204)

    @app.get("/report.pdf", include_in_schema=False)
    def course_report():
        report = Path(__file__).resolve().parents[2] / "docs" / "report.pdf"
        if not report.is_file():
            fail("REPORT_PENDING", "报告正在生成。", 404)
        return FileResponse(report, media_type="application/pdf")
