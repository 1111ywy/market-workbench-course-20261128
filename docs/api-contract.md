# API 契约

前缀为 /api/v1。接口通过 /docs 提供完整 OpenAPI 参数定义。

## 公开行情工作台

应用默认发送 `source=market`。旧版演练接口省略 `source` 时仍返回模拟数据，便于复现课程测试。

- `GET /symbols?q=600036&market=CN&source=market` 使用东方财富检索并返回证券键、行情源标识、市场及币种。上游不可用时已知标的候选带 `partial` 标记。
- `GET /quotes/{symbol}?source=market` 返回腾讯公开报价。标明 `is_mock: false`、`as_of`、`timezone`、`source_url` 和可空行情字段。成交量单位由 `volume_unit` 说明。
- `GET /history/{symbol}?range=1M&interval=1d&source=market` 返回东方财富 OHLCV。1D 返回最新交易日分时，周 K 使用 `interval=1w`。日、周 K 不复权。
- `GET /market-overview` 批量获取首页关注标的。 `GET /watchlist?source=market` 对已保存标的批量查价，上游异常时保留自选条目，报价字段可以缺失。
- `GET /research?symbol=SSE:600519` 返回真实资讯或公告元数据。每条记录带原文、日期、`kind` 和来源，部分资讯源故障通过 `unavailable_sources` 表达。
- 已成功缓存的公开数据在重取失败时可带 `stale: true` 返回。首次故障返回 `SOURCE_UNAVAILABLE` 与 502。秒级轮询只代表应用检查新数据的频率，交易所报价的实际时效以源时间为准。

## 证券与来源

证券键采用交易所与代码形式，如 NASDAQ:AAPL。搜索也支持 AAPL、中文名和 SZ399001 等别名。非法格式返回 400，样例未收录返回 404。

GET /symbols?q=AAPL&market=US 返回 items。GET /quotes/{symbol} 返回报价、币种、来源、as_of、is_mock 和 data_mode。GET /history/{symbol}?range=1M&interval=1d 支持 1D、5D、1M、3M、1Y 范围与 5m、1d、1w 粒度。source=stooq 仅尝试美国股票历史日线，源不可用返回 502，前端显式提示。GET /coverage 返回本地样例目录的覆盖状态。

兼容查询路径 /stocks/search、/stocks/{symbol}/quote 和 /stocks/{symbol}/history。

## 体验账户与组合

POST /session 创建或复用当前浏览器体验账户，设置 HttpOnly cookie。其余账户 API 从 cookie 确定用户。

GET /watchlist、PUT /watchlist/{symbol}、DELETE /watchlist/{symbol} 操作自选。GET /portfolio 返回现金、持仓均价、已实现与未实现盈亏和估值口径。GET /orders 返回当前账户最近 100 笔模拟成交。

## 委托

POST /orders/preview 接收 symbol、side、quantity、offset。quantity 为正整数。offset 是演示回放偏移的分币数，范围 -500 到 500。返回签名 preview_id、价格、总额与 expires_at。

POST /orders 接收 preview_id，必须带 Idempotency-Key 请求头。相同账户的同键重试返回同一成交。键被用于不同预览、快照过期、余额或股数不足返回 409。无法通过签名校验的预览返回 400。验证与余额、成本、订单更新位于同一 SQLite 写事务内。

## 教学研究与社区

GET /news?symbol= 和 GET /insights?symbol= 分别返回自编资讯情境和关键词研究卡。

GET /threads?symbol=、POST /threads、POST /threads/{id}/comments、POST /threads/{id}/report 支持讨论、回复和举报。帖子保存作者和时间，客户端以纯文本呈现。发帖限制为每账户每分钟 5 条。

## 错误与时间

错误体为 {"error":{"code":"SYMBOL_NOT_FOUND","message":"尚未收录该标的，可选择搜索列表中的样例。"}}。

时间为 ISO 8601 UTC，图表使用 Unix 秒。金额在数据库中使用整数分币，API 使用十进制数值，前端固定两位小数。百分比为百分数单位，1.16 显示为 1.16%。
