"""Public market data adapters. Failures never substitute synthetic prices."""

import hashlib
import math
import re
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from urllib.parse import urlsplit
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

import httpx

from . import market


class Unavailable(Exception):
    pass


class UnknownSymbol(Exception):
    pass


EXCHANGES = {
    "105": ("NASDAQ", "US", "USD"), "106": ("NYSE", "US", "USD"),
    "107": ("NYSEARCA", "US", "USD"), "1": ("SSE", "CN", "CNY"),
    "0": ("SZSE", "CN", "CNY"), "116": ("HKEX", "HK", "HKD"),
}
MARKET_CODES = {exchange: code for code, (exchange, _, _) in EXCHANGES.items()}
HISTORY_URL = "https://push2his.eastmoney.com/api/qt/stock/"
SEARCH_URL = "https://searchapi.eastmoney.com/api/suggest/get"
QUOTE_URL = "https://qt.gtimg.cn/q="
CNINFO = "https://www.cninfo.com.cn/"
QUICK_IDS = ("NASDAQ:AAPL", "NYSE:TSM", "SSE:600519", "HKEX:00700")
A_SHARE_IDS = ("SSE:600519", "SSE:600036", "SZSE:300750", "SZSE:000001")
CN_INDEXES = {("1", "000001"), ("0", "399001")}

client = httpx.Client(timeout=4.0, limits=httpx.Limits(max_connections=24, keepalive_expiry=2),
                      headers={"User-Agent": "Mozilla/5.0 MarketWorkbench"})
cache = OrderedDict()
cache_lock = threading.Lock()


def request(url, **kwargs):
    method = "POST" if "data" in kwargs else "GET"
    for attempt in range(2):
        try:
            response = client.request(method, url, **kwargs)
            break
        except httpx.TransportError as error:
            if attempt == 1:
                raise Unavailable("外部数据源暂时不可达，请稍后重试。") from error
            time.sleep(.15)
    try:
        response.raise_for_status()
        if len(response.content) > 5_000_000:
            raise Unavailable("上游返回的数据超出大小限制。")
        return response
    except httpx.HTTPStatusError as error:
        raise Unavailable("外部数据源暂时不可达，请稍后重试。") from error


def read_json(url, **kwargs):
    try:
        return request(url, **kwargs).json()
    except ValueError as error:
        raise Unavailable("外部数据源返回了无法读取的内容。") from error


def cached(key, ttl, load, stale_for=0):
    with cache_lock:
        previous = cache.get(key)
        if previous and time.monotonic() - previous[0] < ttl:
            cache.move_to_end(key)
            return previous[1]
    try:
        value = load()
    except Unavailable:
        if previous and time.monotonic() - previous[0] < stale_for:
            return {**previous[1], "stale": True}
        raise
    with cache_lock:
        cache[key] = (time.monotonic(), value)
        cache.move_to_end(key)
        while len(cache) > 512:
            cache.popitem(last=False)
    return value


def instrument(code, symbol, name="", is_index=False):
    exchange, region, currency = EXCHANGES[code]
    if code in {"0", "1"}:
        display = ("SH" if code == "1" else "SZ") + symbol
    elif code == "116":
        display = symbol + ".HK"
        if symbol.startswith("8"):
            currency = "CNY"
    else:
        display = symbol
    return {"id": exchange + ":" + symbol, "symbol": display, "ticker": symbol,
            "name": name or display, "english": "", "market": region, "exchange": exchange,
            "currency": currency, "index": is_index or (code, symbol) in CN_INDEXES,
            "secid": code + "." + symbol}


def valid_symbol(code, symbol):
    if code in {"0", "1"}:
        return bool(re.fullmatch(r"[0-9]{6}", symbol))
    if code == "116":
        return bool(re.fullmatch(r"[0-9]{5}", symbol))
    return bool(re.fullmatch(r"[A-Z][A-Z0-9]{0,8}(?:[.-][A-Z0-9]{1,3})?", symbol))


def from_key(value):
    fixture = market.find_symbol(value)
    key = fixture["id"] if fixture else value.strip().upper()
    exchange, _, symbol = key.partition(":")
    code = MARKET_CODES.get(exchange)
    if code and valid_symbol(code, symbol):
        return instrument(code, symbol, fixture["name"] if fixture else "", bool(fixture and fixture.get("index")))
    match = re.fullmatch(r"(SH|SZ)([0-9]{6})", key)
    if match:
        return instrument("1" if match[1] == "SH" else "0", match[2])
    match = re.fullmatch(r"([0-9]{4,5})\.HK", key)
    if match:
        return instrument("116", match[1].zfill(5))
    raise UnknownSymbol()


def provider_search(query):
    def load():
        payload = read_json(SEARCH_URL, params={"input": query, "type": 14, "count": 18})
        if not isinstance(payload, dict) or "QuotationCodeTable" not in payload:
            raise Unavailable("证券搜索暂时不可用。")
        results = []
        for row in (payload.get("QuotationCodeTable") or {}).get("Data") or []:
            code, _, ticker = str(row.get("QuoteID", "")).partition(".")
            if code in EXCHANGES and valid_symbol(code, ticker) and row.get("Classify") in {
                "AStock", "UsStock", "HK", "Index", "Fund",
            }:
                results.append(instrument(code, ticker, row.get("Name"), row.get("Classify") == "Index"))
        return results
    return cached(("search", query.casefold()), 300, load)


def search(query, region):
    query = query.strip()
    if not query:
        items = [from_key(key) for key in QUICK_IDS] if region == "ALL" else [
            from_key(item["id"]) for item in market.search_symbols("", region)
        ]
        return {"items": items, "partial": False}
    try:
        exact = from_key(query)
    except UnknownSymbol:
        exact = None
    search_term = exact["ticker"] if exact else query
    candidates = []
    partial = False
    try:
        candidates = provider_search(search_term)
    except Unavailable:
        partial = True
    fixtures = [from_key(row["id"]) for row in market.search_symbols(query)]
    items = {row["id"]: row for row in fixtures + candidates if region in {"ALL", row["market"]}}
    if exact and region in {"ALL", exact["market"]}:
        items = {exact["id"]: items.get(exact["id"], exact), **items}
    if partial and not items:
        raise Unavailable("证券搜索源暂时不可用，请重试。")
    return {"items": list(items.values())[:12], "partial": partial}


def resolve(value):
    try:
        return from_key(value)
    except UnknownSymbol:
        query = value.strip().upper()
    exact = [item for item in provider_search(query) if query in {item["ticker"], item["symbol"]}]
    if len(exact) != 1:
        raise UnknownSymbol()
    return exact[0]


def tencent_key(item):
    code, ticker = item["secid"].split(".", 1)
    return {"0": "sz", "1": "sh", "116": "hk"}.get(code, "us") + ticker


def quote_url(item):
    code, ticker = item["secid"].split(".", 1)
    if item["market"] == "US":
        return "https://quote.eastmoney.com/us/" + item["secid"] + ".html"
    if item["market"] == "HK":
        return "https://quote.eastmoney.com/hk/" + ticker + ".html"
    return "https://quote.eastmoney.com/" + tencent_key(item) + ".html"


def numeric(value, minimum=None):
    try:
        number = float(value)
    except (ValueError, TypeError):
        return None
    return number if math.isfinite(number) and (minimum is None or number >= minimum) else None


def parse_quote(item, fields):
    if len(fields) < 46 or not fields[1].strip():
        raise UnknownSymbol()
    price, previous = numeric(fields[3], 0.000001), numeric(fields[4], 0.000001)
    if price is None:
        raise UnknownSymbol()
    region = item["market"]
    stamp_format, zone = {
        "US": ("%Y-%m-%d %H:%M:%S", "America/New_York"),
        "HK": ("%Y/%m/%d %H:%M:%S", "Asia/Hong_Kong"),
        "CN": ("%Y%m%d%H%M%S", "Asia/Shanghai"),
    }[region]
    try:
        stamp = datetime.strptime(fields[30], stamp_format).replace(tzinfo=ZoneInfo(zone))
    except ValueError as error:
        raise Unavailable("报价源暂未提供可核对的行情时间。") from error
    volume = numeric(fields[6], 0)
    turnover = numeric(fields[35].split("/")[-1] if region == "CN" and "/" in fields[35] else fields[37], 0)
    cap = numeric(fields[45], 0)
    is_index = item["index"] or "ZS" in fields or (
        item["exchange"] == "SSE" and item["ticker"].startswith("000")
        or item["exchange"] == "SZSE" and item["ticker"].startswith("399"))
    return {**item, "name": fields[1].strip(), "price": price, "prev_close": previous, "index": is_index,
            "change": numeric(fields[31]), "change_pct": numeric(fields[32]),
            "open": numeric(fields[5], 0.000001), "high": numeric(fields[33], 0.000001),
            "low": numeric(fields[34], 0.000001), "volume": volume, "turnover": turnover,
            "volume_unit": "手" if region == "CN" else "股",
            "pe": numeric(fields[39]) if not is_index else None,
            "market_cap": cap * 100_000_000 if cap and not is_index else None,
            "as_of": stamp.isoformat(), "timezone": zone, "is_mock": False, "data_mode": "market",
            "source": "腾讯行情", "source_url": QUOTE_URL + tencent_key(item),
            "notice": "公开报价 · 可能延迟", "stale": False}


def prices(items, strict=False):
    by_key = {tencent_key(item): item for item in items}
    if not by_key:
        return {}
    response = request(QUOTE_URL + ",".join(by_key), headers={"Referer": "https://gu.qq.com/"})
    payload = response.content.decode("gb18030", errors="replace")
    if not payload.lstrip().startswith("v_"):
        raise Unavailable("报价源返回了无法读取的内容。")
    result = {}
    for key, fields in re.findall(r'v_([\w.-]+)="([^"]*)"', payload):
        if key not in by_key:
            continue
        item = by_key[key]
        try:
            result[item["id"]] = parse_quote(item, fields.split("~"))
        except UnknownSymbol:
            continue
        except Unavailable:
            if strict:
                raise
    return result


def quote(item):
    def load():
        found = prices([item], strict=True)
        if not found:
            raise UnknownSymbol()
        return found[item["id"]]
    return cached(("quote", item["id"]), 25, load, stale_for=86400)


def quotes(items):
    ordered = tuple(item["id"] for item in items)
    return cached(("batch", ordered), 25, lambda: {"items": prices(items)}, stale_for=86400)


def candle(row, intraday):
    date, opening, close, high, low, volume, *_ = row.split(",")
    if intraday:
        stamp = datetime.strptime(date, "%Y-%m-%d %H:%M").replace(tzinfo=ZoneInfo("Asia/Shanghai"))
    else:
        stamp = datetime.strptime(date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    prices_ = [numeric(value, 0.000001) for value in (opening, close, high, low)]
    if any(value is None for value in prices_):
        return None
    opening, close, high, low = prices_
    if low > min(opening, close) or high < max(opening, close):
        return None
    return {"time": int(stamp.timestamp()), "open": opening, "close": close,
            "high": high, "low": low, "volume": numeric(volume, 0) or 0}


def history(item, period, interval):
    intraday = period == "1D"
    weekly = interval == "1w" and not intraday
    limit = {"1D": 1, "5D": 5, "1M": 22, "3M": 66, "1Y": 260}[period]
    if weekly:
        limit = math.ceil(limit / 5)

    def load():
        fields = {"secid": item["secid"]}
        if intraday:
            fields.update(ndays=1, iscr=0)
        else:
            fields.update(klt=102 if weekly else 101, fqt=0, lmt=limit, end="20500101")
        fields.update(fields1=",".join(f"f{i}" for i in range(1, 14)),
                      fields2=",".join(f"f{i}" for i in range(51, 59)))
        try:
            payload = read_json(HISTORY_URL + ("trends2/get" if intraday else "kline/get"), params=fields,
                                headers={"Referer": "https://quote.eastmoney.com/", "X-Requested-With": "XMLHttpRequest"})
            rows = (payload.get("data") or {}).get("trends" if intraday else "klines") or []
            parsed = [candle(row, intraday) for row in rows]
        except (ValueError, TypeError, AttributeError) as error:
            raise Unavailable("行情源暂未返回可读取的图表数据。") from error
        points = {point["time"]: point for point in parsed if point}
        if not points:
            raise Unavailable("公开行情源暂未返回此周期的数据。")
        times = sorted(points)
        date_zone = ZoneInfo("Asia/Shanghai") if intraday else timezone.utc
        return {"symbol": item["id"], "points": [points[ts] for ts in times],
                "source": "东方财富", "source_url": quote_url(item), "is_mock": False,
                "data_mode": "market", "timezone": "Asia/Shanghai" if intraday else "UTC",
                "as_of": datetime.fromtimestamp(times[-1], date_zone).isoformat(),
                "notice": "公开分时 · 北京时间" if intraday else "公开历史 K 线 · 不复权", "stale": False}
    return cached(("chart", item["id"], period, interval), 60 if intraday else 180, load, stale_for=86400)


def safe_public_url(value):
    try:
        url = urlsplit(value)
        return value if url.scheme in {"http", "https"} and url.hostname and not url.username else None
    except ValueError:
        return None


def article(title, url, stamp, source, kind):
    title = unescape(re.sub(r"<[^>]*>", "", title)).strip()
    if not title or not safe_public_url(url):
        return None
    return {"id": hashlib.sha256(url.encode()).hexdigest()[:20], "title": title,
            "body": "", "published_at": stamp.isoformat(), "source": source, "kind": kind,
            "source_url": url, "source_label": "查看原始公告" if kind == "filing" else "阅读原文",
            "is_sample": False}


def yahoo_news(item):
    region, ticker = item["market"], item["ticker"]
    if item["index"]:
        ticker = {"SSE:000001": "000001.SS", "SZSE:399001": "399001.SZ"}.get(item["id"], ticker)
    elif region == "CN":
        ticker += ".SS" if item["exchange"] == "SSE" else ".SZ"
    elif region == "HK":
        ticker = ticker[-4:] + ".HK" if ticker.startswith("0") else ticker + ".HK"
    else:
        ticker = ticker.replace(".", "-")
    response = request("https://feeds.finance.yahoo.com/rss/2.0/headline", params={
        "s": ticker, "region": "US", "lang": "en-US",
    })
    try:
        rows = ElementTree.fromstring(response.content).findall("./channel/item")
    except ElementTree.ParseError as error:
        raise Unavailable("资讯源返回的 RSS 无法读取。") from error
    results = []
    for row in rows[:14]:
        try:
            stamp = parsedate_to_datetime(row.findtext("pubDate", ""))
            if not stamp.tzinfo:
                stamp = stamp.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            continue
        if item_ := article(row.findtext("title", ""), row.findtext("link", ""), stamp, "Yahoo Finance RSS", "news"):
            results.append(item_)
    return results


def cninfo_directory():
    def load():
        payload = read_json(CNINFO + "new/data/szse_stock.json")
        if not isinstance(payload, dict) or not payload.get("stockList"):
            raise Unavailable("巨潮资讯证券目录暂不可用。")
        return payload["stockList"]
    return cached(("cninfo-directory",), 3600, load)


def filings(item):
    org = next((row.get("orgId") for row in cninfo_directory() if row["code"] == item["ticker"]), None)
    if not org:
        return []
    payload = read_json(CNINFO + "new/hisAnnouncement/query", data={
        "stock": item["ticker"] + "," + org, "pageNum": "1", "pageSize": "8",
        "column": "sse" if item["exchange"] == "SSE" else "szse", "tabName": "fulltext",
        "plate": "", "searchkey": "", "category": "", "trade": "", "seDate": "",
        "sortName": "time", "sortType": "desc", "isHLtitle": "true",
    }, headers={"Referer": CNINFO, "X-Requested-With": "XMLHttpRequest"})
    results = []
    for row in payload.get("announcements") or []:
        path, stamp = row.get("adjunctUrl") or "", numeric(row.get("announcementTime"), 0)
        if not stamp or not re.fullmatch(r"finalpage/[0-9-]+/[0-9]+\.[a-zA-Z]+", path):
            continue
        date = datetime.fromtimestamp(stamp / 1000, timezone.utc)
        if item_ := article(row.get("announcementTitle", ""), "https://static.cninfo.com.cn/" + path,
                            date, "巨潮资讯 · 公司公告", "filing"):
            results.append(item_)
    return results


def research(item, disclosure=None):
    def load():
        feeds = [("Yahoo Finance RSS", yahoo_news)]
        if item["market"] == "CN" and not item["index"]:
            feeds.append(("巨潮资讯", filings))
        if disclosure and not item["index"]:
            feeds.append(disclosure)
        results, failed = [], []
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=len(feeds)) as pool:
            for (name, _), future in zip(feeds, [pool.submit(fetch, item) for _, fetch in feeds]):
                try:
                    results.extend(future.result())
                except Unavailable:
                    failed.append(name)
        if len(failed) == len(feeds):
            raise Unavailable("资讯来源暂时不可用，请稍后重试。")
        unique = {row["id"]: row for row in results}
        items = sorted(unique.values(), key=lambda row: datetime.fromisoformat(row["published_at"]), reverse=True)
        return {"items": items, "unavailable_sources": failed, "stale": False}
    return cached(("research", item["id"]), 300, load, stale_for=86400)
