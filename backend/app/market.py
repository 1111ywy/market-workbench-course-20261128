"""Deterministic teaching fixtures and explicitly labelled external market data."""

import csv
import hashlib
import io
import math
import random
import threading
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from urllib.request import Request, urlopen


SYMBOLS = [
    {"id": "NASDAQ:AAPL", "symbol": "AAPL", "name": "苹果", "english": "Apple", "market": "US", "exchange": "NASDAQ", "currency": "USD", "price": "186.24", "previous": "184.10"},
    {"id": "NASDAQ:NVDA", "symbol": "NVDA", "name": "英伟达", "english": "NVIDIA", "market": "US", "exchange": "NASDAQ", "currency": "USD", "price": "138.52", "previous": "139.70"},
    {"id": "NASDAQ:TSLA", "symbol": "TSLA", "name": "特斯拉", "english": "Tesla", "market": "US", "exchange": "NASDAQ", "currency": "USD", "price": "248.50", "previous": "245.00"},
    {"id": "NASDAQ:MSFT", "symbol": "MSFT", "name": "微软", "english": "Microsoft", "market": "US", "exchange": "NASDAQ", "currency": "USD", "price": "425.20", "previous": "428.80"},
    {"id": "NASDAQ:AMZN", "symbol": "AMZN", "name": "亚马逊", "english": "Amazon", "market": "US", "exchange": "NASDAQ", "currency": "USD", "price": "205.60", "previous": "203.20"},
    {"id": "NASDAQ:GOOGL", "symbol": "GOOGL", "name": "谷歌", "english": "Alphabet Google", "market": "US", "exchange": "NASDAQ", "currency": "USD", "price": "175.40", "previous": "173.80"},
    {"id": "SZSE:399001", "symbol": "SZ399001", "name": "深证成指", "english": "Shenzhen Component", "market": "CN", "exchange": "SZSE", "currency": "CNY", "price": "10982.48", "previous": "10866.22", "index": True},
    {"id": "SSE:000001", "symbol": "SH000001", "name": "上证指数", "english": "Shanghai Composite", "market": "CN", "exchange": "SSE", "currency": "CNY", "price": "3326.46", "previous": "3341.12", "index": True},
    {"id": "SSE:600519", "symbol": "SH600519", "name": "贵州茅台", "english": "Kweichow Moutai", "market": "CN", "exchange": "SSE", "currency": "CNY", "price": "1510.00", "previous": "1502.00"},
    {"id": "SZSE:300750", "symbol": "SZ300750", "name": "宁德时代", "english": "CATL", "market": "CN", "exchange": "SZSE", "currency": "CNY", "price": "246.80", "previous": "250.20"},
    {"id": "HKEX:00700", "symbol": "00700.HK", "name": "腾讯控股", "english": "Tencent", "market": "HK", "exchange": "HKEX", "currency": "HKD", "price": "418.60", "previous": "412.40"},
    {"id": "HKEX:09988", "symbol": "09988.HK", "name": "阿里巴巴", "english": "Alibaba", "market": "HK", "exchange": "HKEX", "currency": "HKD", "price": "98.40", "previous": "99.20"},
]
SAMPLE_TIME = "2025-01-02T21:00:00Z"
POSITIVE = ("增长", "提升", "扩张", "突破", "回购", "growth", "improve")
NEGATIVE = ("下滑", "风险", "压力", "下降", "延迟", "risk", "decline")


def money(value):
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def cents(value):
    return int(money(value) * 100)


def find_symbol(value):
    query = value.strip().upper()
    for item in SYMBOLS:
        if query in (item["id"], item["symbol"], item["english"].upper(), item["name"]):
            return item
    return None


def search_symbols(query="", market="ALL"):
    query = query.strip().casefold()
    return [
        item for item in SYMBOLS
        if (market == "ALL" or item["market"] == market)
        and any(query in str(item[key]).casefold() for key in ("id", "symbol", "name", "english"))
    ]


def history(item, interval="1d", span="1M", offset=0):
    """Generate positive, valid OHLCV, with a last close matching the quote."""
    seed = int.from_bytes(hashlib.sha256((item["id"] + interval).encode()).digest()[:8], "big")
    rng = random.Random(seed)
    count = {"1D": 78, "5D": 5, "1M": 22, "3M": 66, "1Y": 252}[span]
    final = float(money(item["price"]) + Decimal(offset) / 100)
    raw = [1.0]
    for _ in range(count - 1):
        raw.append(raw[-1] * (1 + rng.uniform(-.016, .018)))
    factor = final / raw[-1]
    if interval == "5m":
        end = datetime(2025, 1, 2, 21, tzinfo=timezone.utc)
        dates = [end - timedelta(minutes=5 * (count - i - 1)) for i in range(count)]
    else:
        end = datetime(2025, 1, 2, tzinfo=timezone.utc)
        dates = []
        day = end
        while len(dates) < count:
            if day.weekday() < 5:
                dates.append(day)
            day -= timedelta(days=1)
        dates.reverse()
    points = []
    for index, (value, day) in enumerate(zip(raw, dates)):
        close = round(value * factor, 2)
        opening = points[-1]["close"] if points else round(close * 1.003, 2)
        points.append({
            "time": int(day.timestamp()), "open": opening, "close": close,
            "high": round(max(opening, close) * (1 + rng.uniform(.001, .008)), 2),
            "low": round(min(opening, close) * (1 - rng.uniform(.001, .008)), 2),
            "volume": rng.randint(800000, 4800000),
        })
    if interval == "1w":
        groups = {}
        for point in points:
            date = datetime.fromtimestamp(point["time"], timezone.utc)
            monday = int((date - timedelta(days=date.weekday())).timestamp())
            groups.setdefault(monday, []).append(point)
        points = [{
            "time": date, "open": group[0]["open"], "close": group[-1]["close"],
            "high": max(p["high"] for p in group), "low": min(p["low"] for p in group),
            "volume": sum(p["volume"] for p in group),
        } for date, group in groups.items()]
    return points


def mock_quote(item, offset=0):
    points = history(item, "5m", "1D", offset)
    price = money(item["price"]) + Decimal(offset) / 100
    previous = money(item["previous"])
    volume = sum(p["volume"] for p in points)
    return {
        **item, "price": float(price), "prev_close": float(previous),
        "change": float(price - previous),
        "change_pct": float(((price - previous) / previous * 100).quantize(Decimal(".01"))),
        "open": points[0]["open"], "high": max(p["high"] for p in points),
        "low": min(p["low"] for p in points), "volume": volume,
        "turnover": round(volume * float(price), 2), "pe": None, "market_cap": None,
        "as_of": SAMPLE_TIME, "is_mock": True, "data_mode": "mock", "source": "确定性教学样例",
        "source_url": None, "notice": "合成数据 · 样例日期 2025-01-02",
    }


def news(item):
    disclosure_url = {
        "US": "https://www.sec.gov/edgar/search/",
        "CN": "https://www.cninfo.com.cn/new/index",
        "HK": "https://www.hkexnews.hk/index_c.htm",
    }[item["market"]]
    company_url = {
        "AAPL": "https://www.apple.com/newsroom/",
        "NVDA": "https://nvidianews.nvidia.com/",
    }.get(item["symbol"], disclosure_url)
    cases = [
        ("业务增长与研发投入提升", "增长", "关注研发投入与业务增长之间的关系，核查正式公告中的实际财务指标。"),
        ("需求下滑与成本压力情境", "风险", "比较需求、成本与现金流变化，并核查下行情境中的承受能力。"),
        ("产品进展与市场观察", "观察", "先确认原始披露、事件时间及业务相关性，再形成研究判断。"),
    ]
    return [{
        "id": item["symbol"] + "-" + str(index),
        "title": item["name"] + " · " + title + "（教学情境）",
        "body": body, "source": "自编教学情境", "is_sample": True,
        "source_url": company_url, "source_label": "公开披露检索入口",
        "published_at": SAMPLE_TIME,
    } for index, (title, _, body) in enumerate(cases)]


def insight(item):
    results = []
    for article in news(item):
        positive = [word for word in POSITIVE if word in article["title"].lower()]
        negative = [word for word in NEGATIVE if word in article["title"].lower()]
        label = "积极" if len(positive) > len(negative) else "谨慎" if negative else "中性"
        results.append({
            "news_id": article["id"], "label": label, "matched_terms": positive + negative,
            "evidence": article["title"], "source_url": article["source_url"],
            "action": {"积极": "加入自选，核查后续披露", "谨慎": "比较下行情境与仓位承受力", "中性": "继续观察并核查原始披露"}[label],
        })
    return {"method": "关键词计数基线 v1", "language": "zh", "is_sample": True,
            "risk": "教学研究提示。情绪标签表示标题措辞，价格方向与投资收益需独立验证。",
            "items": results}


_cache = {}
_lock = threading.Lock()


def external_history(item):
    """Optional Stooq historical feed. Successful responses are cached for 5 minutes."""
    if item["market"] != "US":
        raise ValueError("当前历史源仅试接美国股票样例")
    symbol = item["symbol"].lower() + ".us"
    url = "https://stooq.com/q/d/l/?s=" + symbol + "&i=d"
    now = time.monotonic()
    with _lock:
        cached = _cache.get(symbol)
    if cached and now - cached[0] < 300:
        return cached[1]
    request = Request(url, headers={"User-Agent": "MarketWorkbench-Course/1.0"})
    with urlopen(request, timeout=8) as response:
        data = response.read(2000000).decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(data)))
    points = []
    for row in rows[-253:]:
        point = {
            "time": int(datetime.strptime(row["Date"], "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()),
            **{key: float(row[key.title()]) for key in ("open", "high", "low", "close", "volume")},
        }
        if not all(math.isfinite(point[k]) and point[k] > 0 for k in ("open", "high", "low", "close")):
            raise ValueError("历史行情包含非法价格")
        points.append(point)
    points.sort(key=lambda point: point["time"])
    if len(points) < 2:
        raise ValueError("历史源返回的数据不足")
    result = {"points": points, "source": "Stooq 日线", "source_url": url,
              "data_mode": "historical", "is_mock": False,
              "as_of": datetime.fromtimestamp(points[-1]["time"], timezone.utc).strftime("%Y-%m-%d"),
              "notice": "公开历史日线 · 以源站最后交易日为准"}
    with _lock:
        _cache[symbol] = (now, result)
    return result
