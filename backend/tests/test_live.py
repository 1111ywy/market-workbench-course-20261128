import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from app import live, main


class PublicMarketTests(unittest.TestCase):
    def test_market_overview_uses_a_share_samples(self):
        expected_ids = list(live.A_SHARE_IDS)
        quotes = {key: {"id": key, "market": "CN"} for key in expected_ids}
        with patch.object(main, "public_data", return_value={"items": quotes}) as fetch:
            result = main.market_overview()
        self.assertEqual([item["id"] for item in result["items"]], expected_ids)
        self.assertTrue(all(item["market"] == "CN" for item in result["items"]))
        requested = fetch.call_args.args[1]
        self.assertEqual([item["id"] for item in requested], expected_ids)

    def test_public_quote_and_explicit_mock_have_different_provenance(self):
        fields = [""] * 46
        values = {
            1: "招商银行", 3: "36.25", 4: "36", 6: "150",
            30: "20261127150000", 31: "0.25", 32: "0.69",
            35: "36.25/150/543750", 39: "8.6",
        }
        for index, value in values.items():
            fields[index] = value
        response = Mock(content=('v_sh600036="' + "~".join(fields) + '";').encode("gb18030"))
        with patch.object(live, "cache", live.OrderedDict()), patch.object(live, "request", return_value=response):
            client = TestClient(main.app)
            public = client.get("/api/v1/quotes/SSE:600036?source=market").json()
            self.assertEqual(public["price"], 36.25)
            self.assertEqual(public["as_of"], "2026-11-27T15:00:00+08:00")
            self.assertEqual(public["volume_unit"], "手")
            self.assertFalse(public["is_mock"])
            self.assertIsNone(public["open"])
            self.assertTrue(client.get("/api/v1/quotes/AAPL").json()["is_mock"])

    def test_provider_failure_returns_502_or_original_cached_timestamp(self):
        item = live.from_key("AAPL")
        original = {"as_of": "2026-11-27T13:00:01-05:00", "is_mock": False, "price": 42.5}
        key = ("quote", item["id"])
        state = live.OrderedDict({key: (live.time.monotonic() - 30, original)})
        with patch.object(live, "cache", state), patch.object(live, "prices", side_effect=live.Unavailable("upstream offline")):
            client = TestClient(main.app)
            cached = client.get("/api/v1/quotes/AAPL?source=market")
            self.assertEqual(cached.json(), {**original, "stale": True})
            state.clear()
            unavailable = client.get("/api/v1/quotes/AAPL?source=market")
            self.assertEqual(unavailable.status_code, 502)
            self.assertEqual(unavailable.json()["error"]["code"], "SOURCE_UNAVAILABLE")

    def test_search_filters_results_by_market_and_keeps_hk_zeroes(self):
        def row(code, name, classification):
            return {"QuoteID": code, "Name": name, "Classify": classification}
        response = {"QuotationCodeTable": {"Data": [
            row("116.00700", "腾讯控股", "HK"), row("106.TME", "腾讯音乐", "UsStock"),
        ]}}
        with patch.object(live, "cache", live.OrderedDict()), patch.object(live, "read_json", return_value=response):
            results = live.search("腾讯", "HK")
        self.assertEqual([item["id"] for item in results["items"]], ["HKEX:00700"])
        self.assertEqual(results["items"][0]["symbol"], "00700.HK")

    def test_history_uses_beijing_time_and_validates_ohlc(self):
        minute = "2026-11-27 22:30,358.44,358.8,358.84,358.36,736424"
        invalid = "2026-11-27 22:31,358.8,358.44,358.3,358.36,999"
        with patch.object(live, "cache", live.OrderedDict()), patch.object(live, "read_json", return_value={"data": {"trends": [minute, invalid]}}):
            chart = live.history(live.from_key("AAPL"), "1D", "5m")
        self.assertEqual(chart["as_of"], "2026-11-27T22:30:00+08:00")
        self.assertEqual(len(chart["points"]), 1)
        self.assertEqual(chart["points"][0]["close"], 358.8)
