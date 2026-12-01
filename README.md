# 澄明 · A 股分析工作台

React + TypeScript + Vite 前端与 FastAPI 后端，面向 A 股预测分析决策系统提供行情看板、自选股和模拟账户。场外信息、特征分析和综合研判页面已预留为明确的“待接入”模块，后续按课程阶段接入数据和算法服务。

## 交付入口

- 当前一页课程报告（已填写学生与指导教师信息）：[report.pdf](docs/report.pdf)
- 当前版本验收清单：[verification.md](docs/verification.md)

- 代码仓库为 https://github.com/1111ywy/market-workbench-course-20261128 。仓库初始为私有，评审需要仓库读取权限。
- 课程服务器入口为 http://10.122.244.107:22262/ 。访问需要可路由到该内网的网络环境。
- 接口文档为 http://10.122.244.107:22262/docs 。
- 实测清单见 [docs/verification.md](docs/verification.md)，一页课程报告见 [docs/report.pdf](docs/report.pdf)。线上部署的报告入口为 [report.pdf](http://10.122.244.107:22262/report.pdf)。

课程服务器已实际部署，应用监听 `0.0.0.0:22262`，SSH 登录使用 `20002`。本轮测试与旧版本记录见 [作业验收](docs/verification.md)。

## 日常使用

- 默认使用公开行情。输入 AAPL、TSM、600036、00700.HK 或中文名，选择相应交易所。东方财富提供搜索联想，腾讯行情提供公开报价。报价显示源时间与可能延迟的说明。
- 东方财富提供分时、日 K、周 K 与成交量。日 K 可显示 MA5 / MA20，历史 K 线为不复权口径，分时使用北京时间。自选行情可按市场筛选、按涨跌幅排序，添加或移除后由服务器持久保存。
- Yahoo Finance RSS 提供新闻标题、发布时间和原文链接。公司披露来自巨潮资讯、香港交易所披露易和 SEC EDGAR。行情观察按实际不复权日线计算 5 个交易日涨跌幅、MA5、MA20。资讯主题来自标题规则。
- 「模拟委托」可直接用公开报价下单，USD、CNY、HKD 三个模拟账本各自核算。采用教学整数股、即时成交、零手续费规则。持仓估值显示来源和报价时间，缺价时相应市值留空。
- 覆盖页读取 Nasdaq Trader、巨潮资讯和港交所证券目录，注明各自统计口径，同时显示六个样本的报价检查。
- 页面可切换到「模拟演练」，使用以下固定样例与独立的 USD 账本复现课程测试。

## 模拟演练功能

- 股票名称、代码和交易所前缀搜索，支持键盘选择联想结果。
- 12 个美股、A 股和港股证券 / 指数样例，支持 AAPL、NVDA、TSLA、SZ399001、SH000001、00700.HK。
- 分时、5D、1M、3M、1Y，面积线、日 K、周 K、成交量与十字读数。
- 明确标注的确定性模拟数据和每 4 秒更新的模拟回放。
- 按浏览器体验账户隔离并持久化的自选、模拟订单、持仓与现金。
- USD 整股模拟买卖、锁价预览、120 秒过期校验、幂等重试及事务。
- 自编资讯情境与可追溯的关键词研究提示。
- 按本地样例目录统计市场覆盖，显示实际数据模式。

## 数据与范围

模拟行情以证券键派生固定随机种子，样例基准日期为 2025-01-02，价格与历史末点一致。报价、回放、资讯及研究卡明确标识模拟或教学情境。价格方向用正负号与文字呈现。

公开价模拟资金初始为 USD 10,000、CNY 100,000、HKD 100,000，余额按原币种显示。教学演练账本初始为 USD 10,000，按合成报价成交与估值。公开价模拟使用带来源和时间的 120 秒报价预览，成交金额以分为单位记账，低于一分的成交价按原报价精度保留。持仓采用加权平均成本。指数可查询与加入自选。

公开报价每 30 秒刷新，数据时效取决于来源和市场开闭状态。后端短时缓存，失败时可展示最近一次成功的数据并标明缓存，首次不可用时显示错误。覆盖按标的验证，尚未核定证券目录的全量分母。授权实时数据、全交易所覆盖、券商实盘及模型情绪分类需要独立评估。教学情境中的来源链接指向公开披露检索入口，具体情境为自编内容。

体验账户通过 HttpOnly、SameSite=Lax cookie 识别，有效期 30 天。不同浏览器拥有独立账户。公开网络部署时使用 HTTPS，并设置 COOKIE_SECURE=1。课程 HTTP 内网环境使用 COOKIE_SECURE=0。

## 开发环境

建议 Node.js 22 与 Python 3.10 或以上，npm 10。前端使用 npm 锁文件。后端固定依赖见 backend/requirements.txt。

在项目根目录的 Windows PowerShell 中启动后端。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

另开终端启动前端，浏览器打开 http://127.0.0.1:5173/ 。

```powershell
Set-Location frontend
npm ci
npm run dev
```

Vite 的 /api 代理指向本地 8000 端口。开发时前后端为独立进程。

## 构建与生产启动

在项目根目录构建前端。

```powershell
npm --prefix frontend ci
npm --prefix frontend run build
```

Linux 单入口部署由 FastAPI 提供构建产物与 API。

```bash
cd ~/market-workbench-app/current
export DATABASE_PATH="$HOME/market-workbench-app/data/workbench.sqlite3"
export STATIC_DIR="$PWD/frontend/dist"
mkdir -p "$HOME/market-workbench-app/logs" "$HOME/market-workbench-app/run"
nohup "$HOME/market-workbench-app/.venv/bin/python" -m uvicorn app.main:app \
  --app-dir backend --host 0.0.0.0 --port 22262 \
  >>"$HOME/market-workbench-app/logs/app.log" 2>&1 </dev/null &
echo $! >"$HOME/market-workbench-app/run/app.pid"
```

SSH 与网页端口各自配置。

```powershell
# 在本项目根目录执行，先完成上面的前端构建
tar -czf release.tar.gz --exclude=__pycache__ --exclude=*.pyc backend frontend/dist docs README.md
scp -P 20002 .\release.tar.gz s2024212262@10.122.244.107:market-workbench-app/release.tar.gz
ssh -p 20002 s2024212262@10.122.244.107
```

服务器采用发布目录与共享数据目录。当前版本位于 `~/market-workbench-app/current`，这是指向已验证发布目录的符号链接。更新时将包解压到新发布目录，在空闲端口完成预检后再切换入口。当前服务由后台进程运行，重启服务器后可执行本节的生产启动命令恢复。

课程服务器 Python 3.10.12 缺少 `ensurepip`。本次已用 Python Packaging 官方 pip zipapp 在隔离环境中安装固定依赖。以下命令可检查或修复这个项目的运行环境。

```bash
cd ~/market-workbench-app
python3 --version
mkdir -p logs run data releases
# 已有的 .venv 可直接复用。首次创建时执行下一行。
test -x .venv/bin/python || python3 -m venv --without-pip .venv
curl --fail --location https://bootstrap.pypa.io/pip/pip.pyz -o run/pip.pyz
.venv/bin/python run/pip.pyz install -r current/backend/requirements.txt
.venv/bin/python -c 'import fastapi, uvicorn, httpx; print(fastapi.__version__, uvicorn.__version__, httpx.__version__)'
cd current/backend
"$HOME/market-workbench-app/.venv/bin/python" -m unittest discover -s tests -v
```

新版本的解压步骤如下。`release_dir` 会生成独立目录，先完成检查，再更新 `current` 并重启本应用。

```bash
cd ~/market-workbench-app
release_dir="$PWD/releases/release-$(date +%Y%m%d-%H%M%S)"
mkdir "$release_dir"
tar -xzf release.tar.gz -C "$release_dir"
cd "$release_dir/backend"
"$HOME/market-workbench-app/.venv/bin/python" -m unittest discover -s tests -v
```

运行中核验。

```bash
tail -n 50 ~/market-workbench-app/logs/app.log
ps -p "$(cat ~/market-workbench-app/run/app.pid)" -o pid,etime,args
ss -ltnp 'sport = :22262'
curl --fail http://127.0.0.1:22262/api/v1/health
```

## 测试

测试使用临时数据库，包含金额核算、重复请求、并发、拒单、账户隔离与来源标签。

```powershell
.\.venv\Scripts\python.exe -m pip install httpx==0.28.1
Set-Location backend
..\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

固定账本用例采用初始 USD 10,000。以 186.24 买入 2 股 AAPL 后，现金为 9,627.52。以模拟偏移后的 190.00 卖出 2 股后，现金为 10,007.52，已实现盈亏为 +7.52。

## Vibe Coding 实施与核验

本项目从用户提供的十章 HTML 方案提取页面、接口与验收任务，使用 AI 编程完成 React / FastAPI 骨架，再逐步接入公开行情与 SQLite 模拟账户。实现过程中用回归测试校验精确金额、拒单、幂等和并发，用真实浏览器检验查询、成交、持久化和响应式。视觉走查修复 WebGL 视口，补充测试覆盖断网与外部行情源失败后的恢复。测试结果、截图、数据范围和一页报告统一保存于 docs。

## 目录

- frontend/src 包含页面、图表、API 客户端与样式。
- backend/app 包含路由、交易事务、SQLite 结构和数据适配器。
- backend/tests 包含关键回归测试。
- docs 包含接口约定、实测与课程报告。
- data 运行时生成，不加入 Git。服务器数据位于发布目录之外。

## 主要来源

- https://react.dev/learn
- https://fastapi.tiangolo.com/
- https://tradingview.github.io/lightweight-charts/docs
- https://www.tradingview.com/
- https://www.sqlite.org/lang_transaction.html
- https://stooq.com/

英文字体使用 Google Fonts 的 Montserrat，OFL 许可随内嵌字体写入 CSS。图表保留 TradingView 归属标志和来源链接。
