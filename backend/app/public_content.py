"""Exchange disclosures, reference directories and research from public observations."""

import csv
import io
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.parse import urljoin
from zipfile import BadZipFile
from zoneinfo import ZoneInfo

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from . import live

SEC_LIST = "https://www.sec.gov/files/company_tickers_exchange.json"
SEC_SUBMISSIONS = "https://data.sec.gov/submissions/"
SEC_HEADERS = {"User-Agent": os.environ.get("SEC_USER_AGENT", "Market Workbench course contact"),
               "Accept": "application/json", "Referer": "https://www.sec.gov/"}
HKEX = "https://www1.hkexnews.hk"
HKEX_SEARCH = HKEX + "/search/titlesearch.xhtml?lang=EN"
HKEX_LIST = "https://www.hkex.com.hk/eng/services/trading/securities/securitieslists/ListOfSecurities.xlsx"
NASDAQ_LIST = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt"
CNINFO_LIST = live.CNINFO + "new/data/szse_stock.json"
SEC_FORMS = {"10-K", "10-Q", "8-K", "20-F", "6-K", "40-F", "DEF 14A"}


def sec_directory():
    def load():
        response = live.read_json(SEC_LIST, headers=SEC_HEADERS)
        if not isinstance(response, dict) or response.get("fields") != ["cik", "name", "ticker", "exchange"]:
            raise live.Unavailable("SEC 发行人目录格式发生变化。")
        return {row[2].upper(): row[0] for row in response.get("data", []) if len(row) == 4 and row[2]}
    return live.cached(("sec-directory",), 14400, load)


def sec_filings(item):
    ticker = item["ticker"]
    issuer = sec_directory().get(ticker) or sec_directory().get(ticker.replace(".", "-"))
    if not issuer:
        return []
    data = live.read_json(SEC_SUBMISSIONS + f"CIK{issuer:010d}.json", headers=SEC_HEADERS)
    if not isinstance(data, dict) or not (recent := (data.get("filings") or {}).get("recent")):
        raise live.Unavailable("SEC 暂未返回可读取的申报目录。")
    results = []
    for form, accepted, accession, document in zip(
        recent.get("form", []), recent.get("acceptanceDateTime", []),
        recent.get("accessionNumber", []), recent.get("primaryDocument", []),
    ):
        if form.removesuffix("/A") not in SEC_FORMS or not re.fullmatch(r"\d{10}-\d{2}-\d{6}", accession):
            continue
        if not re.fullmatch(r"[a-zA-Z0-9_.-]+\.(?:html?|pdf|txt)", document):
            continue
        try:
            stamp = datetime.fromisoformat(accepted.replace("Z", "+00:00"))
        except (ValueError, AttributeError):
            continue
        stamp = stamp if stamp.tzinfo else stamp.replace(tzinfo=ZoneInfo("America/New_York"))
        url = f"https://www.sec.gov/Archives/edgar/data/{issuer}/{accession.replace('-', '')}/{document}"
        row = live.article(f'{data.get("name") or ticker} · {form} · {stamp.date()}', url, stamp, "SEC EDGAR", "filing")
        if row:
            results.append({**row, "form": form})
        if len(results) >= 8:
            break
    return results


def hkex_stock_id(ticker):
    def load():
        response = live.request(HKEX + "/search/prefix.do",
                                params={"callback": "workbench", "lang": "EN", "type": "A", "name": ticker},
                                headers={"Referer": HKEX_SEARCH})
        match = re.fullmatch(r"[a-zA-Z_$][\w$]*\((.*)\);?", response.text.strip(), re.S)
        try:
            rows = json.loads(match[1]).get("stockInfo", []) if match else None
            if not isinstance(rows, list):
                raise ValueError()
            return next((str(row["stockId"]) for row in rows if row.get("code") == ticker), "")
        except (ValueError, TypeError, KeyError) as error:
            raise live.Unavailable("披露易证券检索暂不可用。") from error
    return live.cached(("hkex-stock", ticker), 86400, load)


def hkex_filings(item):
    stock_id = hkex_stock_id(item["ticker"])
    if not stock_id:
        return []
    zone = ZoneInfo("Asia/Hong_Kong")
    today = datetime.now(zone).date()
    data = live.read_json(HKEX + "/search/titleSearchServlet.do", params={
        "sortDir": 0, "sortByOptions": "DateTime", "category": 0, "market": "SEHK",
        "stockId": stock_id, "documentType": -1, "fromDate": (today - timedelta(days=92)).strftime("%Y%m%d"),
        "toDate": today.strftime("%Y%m%d"), "title": "", "lang": "EN", "rowRange": 20,
        "searchType": 0, "t1code": -2, "t2Gcode": -2, "t2code": -2,
    }, headers={"Referer": HKEX_SEARCH})
    try:
        rows = json.loads(data["result"])
        if not isinstance(rows, list):
            raise ValueError()
    except (ValueError, TypeError, KeyError) as error:
        raise live.Unavailable("披露易公告目录暂不可用。") from error
    results = []
    for row in rows[:20]:
        path = row.get("FILE_LINK") or ""
        if not path.startswith("/listedco/listconews/"):
            continue
        try:
            date = datetime.strptime(row.get("DATE_TIME", ""), "%d/%m/%Y %H:%M").replace(tzinfo=zone)
        except ValueError:
            continue
        article = live.article(row.get("TITLE") or "", urljoin(HKEX, path), date, "香港交易所披露易", "filing")
        if article:
            results.append(article)
        if len(results) >= 8:
            break
    return results


DISCLOSURES = {"US": ("SEC EDGAR", sec_filings), "HK": ("香港交易所披露易", hkex_filings)}


def research(item):
    result = live.research(item, DISCLOSURES.get(item["market"]))
    topics = (
        ("财报与业绩", r"10-[KQ]|20-F|40-F|年报|中报|季报|业绩|利润|營收|earnings|financial results|revenue"),
        ("股息与回购", r"股息|派息|回购|回購|利润分配|dividend|buyback|repurchas"),
        ("经营与风险", r"收购|收購|诉讼|訴訟|风险|風險|investigation|lawsuit|acquisition|risk"),
    )
    return {**result, "items": [{
        **row, "topic": next((name for name, pattern in topics if re.search(pattern, row["title"], re.I)),
                             "其他披露" if row["kind"] == "filing" else "市场资讯"),
    } for row in result["items"]]}


def metrics(item):
    chart = live.history(item, "1M", "1d")
    points = chart["points"]
    latest = points[-1]["close"]
    averages = {f"ma{period}": round(sum(p["close"] for p in points[-period:]) / period, 4)
                for period in (5, 20) if len(points) >= period}
    last_five = round((latest / points[-6]["close"] - 1) * 100, 2) if len(points) >= 6 else None
    return {"symbol": item["id"], "latest_close": latest, "return_5d": last_five, **averages,
            "as_of": chart["as_of"], "source": chart["source"], "source_url": chart["source_url"],
            "stale": chart["stale"], "daily_observations": len(points)}


def directory_count(region):
    def load():
        if region == "CN":
            codes = {row["code"] for row in live.cninfo_directory()
                     if row.get("category") == "A股" and row.get("code")}
            return {"count": len(codes), "source": "巨潮资讯", "url": CNINFO_LIST, "scope": "目录中标记为 A 股的去重代码"}
        if region == "US":
            rows = csv.DictReader(io.StringIO(live.request(NASDAQ_LIST).content.decode("utf-8-sig")), delimiter="|")
            if not rows.fieldnames or "Test Issue" not in rows.fieldnames or "Symbol" not in rows.fieldnames:
                raise live.Unavailable("Nasdaq Trader 目录格式发生变化。")
            codes = {row["Symbol"] for row in rows if row.get("Test Issue") == "N" and row.get("Symbol")}
            return {"count": len(codes), "source": "Nasdaq Trader", "url": NASDAQ_LIST, "scope": "目录非测试代码，含 ETF 等证券"}
        payload = live.request(HKEX_LIST).content
        try:
            with io.BytesIO(payload) as buffer:
                workbook = load_workbook(buffer, read_only=True, data_only=True)
                try:
                    sheet = workbook.active
                    sheet.reset_dimensions()
                    rows = sheet.values
                    next(rows)
                    published = next(rows)[0]
                    header = next(rows)
                    if header[:3] != ("Stock Code", "Name of Securities", "Category"):
                        raise ValueError()
                    codes = {row[0] for row in rows if len(row) >= 3 and row[0] and row[2] == "Equity"}
                finally:
                    workbook.close()
        except (InvalidFileException, StopIteration, ValueError, BadZipFile) as error:
            raise live.Unavailable("港交所证券名录暂不可用。") from error
        return {"count": len(codes), "source": "港交所证券名录", "url": HKEX_LIST,
                "scope": "目录 Equity 分类", "published": published}

    def load_checked():
        result = load()
        if not result["count"]:
            raise live.Unavailable("证券目录为空。")
        return {**result, "checked_at": datetime.now(timezone.utc).isoformat(), "stale": False}
    return live.cached(("coverage-directory", region), 3600, load_checked, stale_for=86400)


def coverage():
    regions = {"US": ("NASDAQ:AAPL", "NYSE:TSM"), "CN": ("SSE:600519", "SZSE:300750"),
               "HK": ("HKEX:00700", "HKEX:01810")}

    def checks(region, keys):
        try:
            directory = directory_count(region)
        except live.Unavailable:
            directory = None
        try:
            items = [live.from_key(key) for key in keys]
            quotes = live.quotes(items)
            samples = [{"symbol": key, "available": key in quotes["items"],
                        "as_of": quotes["items"].get(key, {}).get("as_of"), "stale": quotes.get("stale", False)} for key in keys]
        except live.Unavailable:
            samples = [{"symbol": key, "available": False, "as_of": None, "stale": False} for key in keys]
        return {"market": region, "directory": directory, "samples": samples}

    def load():
        with ThreadPoolExecutor(max_workers=3) as pool:
            futures = [pool.submit(checks, region, keys) for region, keys in regions.items()]
            return {"items": [future.result() for future in futures], "as_of": datetime.now(timezone.utc).isoformat()}
    return live.cached(("coverage-summary",), 120, load)
