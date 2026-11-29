"""Regression checks for money, retry, concurrent requests, and account boundaries."""

import concurrent.futures
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import database, live, main, market, public_content


class WorkbenchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.original_db = database.DATABASE
        database.DATABASE = Path(self.temp.name) / "test.sqlite3"
        self.client = TestClient(main.app)
        self.client.__enter__()
        self.client.post("/api/v1/session")
        self.other = TestClient(main.app)
        self.other.post("/api/v1/session")

    def tearDown(self):
        self.other.close()
        self.client.__exit__(None, None, None)
        database.DATABASE = self.original_db
        self.temp.cleanup()

    def test_public_market_fill_keeps_native_currency_and_subcent_price(self):
        item = live.from_key("HKEX:00700")
        quote = {**item, "price": 0.035, "stale": False, "source": "腾讯行情",
                 "as_of": "2026-11-27T16:09:04+08:00"}
        with patch.object(live, "quote", return_value=quote), patch.object(live, "quotes", return_value={"items": {item["id"]: quote}}):
            response = self.client.post("/api/v1/orders/preview", json={
                "symbol": item["id"], "side": "buy", "quantity": 10, "source": "market",
            })
            self.assertEqual(response.status_code, 200, response.text)
            preview = response.json()
            self.assertEqual(preview["total"], 0.35)
            order = self.submit(preview["preview_id"]).json()
            self.assertEqual(order["price"], 0.035)
            self.assertEqual(order["currency"], "HKD")
            self.assertEqual(order, self.submit(preview["preview_id"]).json())
            self.assertEqual(self.client.get("/api/v1/orders?source=market").json()["items"], [order])
            view = self.client.get("/api/v1/portfolio?source=market").json()
            self.assertEqual(view["positions"][0]["price"], 0.035)
            self.assertEqual(view["positions"][0]["market_value"], 0.35)
            self.assertEqual(next(row["cash"] for row in view["balances"] if row["currency"] == "HKD"), 99999.65)
            self.assertEqual(self.client.get("/api/v1/portfolio").json()["cash"], 10000)
            self.assertEqual(self.other.get("/api/v1/orders?source=market").json()["items"], [])
        with patch.object(live, "quotes", side_effect=live.Unavailable("offline")):
            view = self.client.get("/api/v1/portfolio?source=market").json()
            self.assertIsNone(view["positions"][0]["market_value"])
            self.assertTrue(view["stale"])

    def test_discussion_citation_is_resolved_for_the_selected_symbol(self):
        article = {"id": "0123456789abcdef0123", "title": "Public disclosure", "source": "SEC EDGAR",
                   "source_url": "https://www.sec.gov/Archives/edgar/sample", "published_at": "2026-11-28T12:00:00Z"}
        with patch.object(public_content, "research", side_effect=lambda item: {"items": [article] if item["symbol"] == "AAPL" else []}):
            data = {"body": "Check the underlying announcement", "article_id": article["id"]}
            created = self.client.post("/api/v1/threads", json={**data, "symbol": "AAPL"})
            absent = self.client.post("/api/v1/threads", json={**data, "symbol": "NVDA"})
            self.assertEqual(created.status_code, 200)
            self.assertEqual(absent.status_code, 404)
        entry = self.other.get("/api/v1/threads?symbol=AAPL").json()["items"][0]
        self.assertEqual(entry["citation"]["url"], article["source_url"])

    def preview(self, side="buy", quantity=2, offset=0, client=None, symbol="AAPL"):
        response = (client or self.client).post("/api/v1/orders/preview", json={
            "symbol": symbol, "side": side, "quantity": quantity, "offset": offset,
        })
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["preview_id"]

    def submit(self, token, key="request_12345", client=None):
        return (client or self.client).post("/api/v1/orders",
            headers={"Idempotency-Key": key}, json={"preview_id": token})

    def test_required_query_chain_and_aliases(self):
        for symbol in ("AAPL", "NVDA", "TSLA", "SZ399001", "SH000001", "00700.HK", "NASDAQ:AAPL"):
            response = self.client.get("/api/v1/stocks/" + symbol + "/quote")
            self.assertEqual(response.status_code, 200)
            quote = response.json()
            self.assertTrue(quote["is_mock"])
            self.assertIn("price", quote)
            history = self.client.get("/api/v1/stocks/" + symbol + "/history?range=1D").json()
            self.assertEqual(history["points"][-1]["close"], quote["price"])

    def test_search_errors_and_history(self):
        self.assertEqual(self.client.get("/api/v1/quotes/UNKNOWN").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/quotes/A@PL").status_code, 400)
        self.assertEqual(self.client.get("/api/v1/history/AAPL?range=bad").status_code, 400)
        self.assertEqual(len(self.client.get("/api/v1/symbols?q=英伟达").json()["items"]), 1)
        first = self.client.get("/api/v1/history/AAPL?range=1Y&interval=1w").json()
        second = self.client.get("/api/v1/history/AAPL?range=1Y&interval=1w").json()
        self.assertEqual(first, second)
        points = first["points"]
        self.assertEqual(len({p["time"] for p in points}), len(points))
        for p in points:
            self.assertLessEqual(p["low"], min(p["open"], p["close"]))
            self.assertGreaterEqual(p["high"], max(p["open"], p["close"]))

    def test_exact_ledger_and_idempotent_retry(self):
        token = self.preview()
        first = self.submit(token)
        self.assertEqual(first.status_code, 200)
        retry = self.submit(token)
        self.assertEqual(first.json(), retry.json())
        portfolio = self.client.get("/api/v1/portfolio").json()
        self.assertEqual(portfolio["cash"], 9627.52)
        self.assertEqual(portfolio["positions"][0]["quantity"], 2)
        self.assertEqual(portfolio["positions"][0]["average_cost"], 186.24)
        sell = self.submit(self.preview("sell", 2, 376), "sell_123456")
        self.assertEqual(sell.status_code, 200)
        portfolio = self.client.get("/api/v1/portfolio").json()
        self.assertEqual(portfolio["cash"], 10007.52)
        self.assertEqual(portfolio["realized"], 7.52)
        self.assertEqual(portfolio["positions"], [])

    def test_denied_orders_leave_state_consistent(self):
        self.assertEqual(self.submit(self.preview(quantity=1000)).status_code, 409)
        self.assertEqual(self.submit(self.preview("sell"), "sell_123456").status_code, 409)
        self.assertEqual(self.client.get("/api/v1/portfolio").json()["cash"], 10000)
        self.assertEqual(self.client.get("/api/v1/orders").json()["items"], [])
        self.assertEqual(self.client.post("/api/v1/orders/preview", json={"symbol": "00700.HK", "side": "buy", "quantity": 1}).status_code, 409)
        for value in (0, -1, 1.5, True):
            self.assertEqual(self.client.post("/api/v1/orders/preview", json={"symbol": "AAPL", "side": "buy", "quantity": value}).status_code, 400)

    def test_preview_expiry_forgery_and_key_conflict(self):
        token = self.preview()
        self.assertEqual(self.submit(token[:-3] + "abc").status_code, 400)
        self.submit(token)
        self.assertEqual(self.submit(self.preview(quantity=1)).status_code, 409)
        account = database.account_for_token(self.client.cookies["workbench_session"])
        expired = main.make_preview({"symbol": "NASDAQ:AAPL", "side": "buy", "quantity": 1,
                                    "price_cents": 18624, "expires_at": int(time.time()) - 2}, account)
        self.assertEqual(self.submit(expired, "expired_123").status_code, 409)

    def test_concurrent_retry_produces_single_fill(self):
        token = self.preview()
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _: self.submit(token), range(6)))
        self.assertTrue(all(r.status_code == 200 for r in results))
        self.assertEqual(len({r.json()["id"] for r in results}), 1)
        self.assertEqual(self.client.get("/api/v1/portfolio").json()["cash"], 9627.52)

    def test_account_isolation_and_session_persistence(self):
        self.client.put("/api/v1/watchlist/AAPL")
        self.submit(self.preview())
        self.assertEqual(len(self.client.get("/api/v1/watchlist").json()["items"]), 1)
        self.assertEqual(self.other.get("/api/v1/watchlist").json()["items"], [])
        self.assertEqual(self.other.get("/api/v1/portfolio").json()["cash"], 10000)
        self.assertEqual(self.submit(self.preview(), client=self.other).status_code, 400)
        before = self.client.cookies["workbench_session"]
        self.client.post("/api/v1/session")
        self.assertEqual(before, self.client.cookies["workbench_session"])
        self.assertEqual(self.client.get("/api/v1/portfolio").json()["cash"], 9627.52)

    def test_community_comments_reports_and_symbol_isolation(self):
        response = self.client.post("/api/v1/threads", json={"symbol": "AAPL", "body": "<script>sample</script>"})
        thread_id = response.json()["id"]
        self.assertEqual(self.other.post(f"/api/v1/threads/{thread_id}/comments", json={"body": "教学回复"}).status_code, 200)
        self.assertEqual(self.other.post(f"/api/v1/threads/{thread_id}/report").status_code, 200)
        threads = self.client.get("/api/v1/threads?symbol=AAPL").json()["items"]
        self.assertEqual(threads[0]["body"], "<script>sample</script>")
        self.assertEqual(len(threads[0]["comments"]), 1)
        self.assertEqual(self.client.get("/api/v1/threads?symbol=NVDA").json()["items"], [])
        self.assertEqual(self.client.post("/api/v1/threads", json={"symbol": "AAPL", "body": " "}).status_code, 400)

    def test_origin_rejection_and_research_provenance(self):
        self.assertEqual(self.client.put("/api/v1/watchlist/AAPL", headers={"Origin": "https://untrusted.example"}).status_code, 403)
        data = self.client.get("/api/v1/insights?symbol=AAPL").json()
        self.assertTrue(data["is_sample"])
        self.assertTrue(all(item["source_url"].startswith("https://") for item in data["items"]))
        self.assertEqual(sum(r["searchable"] for r in self.client.get("/api/v1/coverage").json()["items"]), 12)


if __name__ == "__main__":
    unittest.main(verbosity=2)
