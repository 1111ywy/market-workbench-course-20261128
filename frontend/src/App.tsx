import { useCallback, useEffect, useRef, useState } from 'react';
import type { Article, Coverage, History, Insight, Instrument, Order, Portfolio, Preview, Quote, Thread } from './api';
import { api, marketName, message, money, signed } from './api';
import PriceChart from './PriceChart';
import LightField from './LightField';

const quickCodes = ['NASDAQ:AAPL', 'NASDAQ:NVDA', 'NASDAQ:MSFT', 'SZSE:399001'];
const labels: Record<string, string> = { market: '市场概览', portfolio: '模拟组合', research: '资讯研究', community: '标的讨论', coverage: '覆盖与来源' };

export default function App() {
  const [view, setView] = useState('market');
  const [market, setMarket] = useState('ALL');
  const [symbol, setSymbol] = useState('NASDAQ:AAPL');
  const currentSymbol = useRef(symbol);
  currentSymbol.current = symbol;
  const [input, setInput] = useState('');
  const [suggestions, setSuggestions] = useState<Instrument[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [chart, setChart] = useState<History | null>(null);
  const [chartError, setChartError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [range, setRange] = useState('1M');
  const [shape, setShape] = useState('area');
  const [source, setSource] = useState('mock');
  const [replaying, setReplaying] = useState(false);
  const [offset, setOffset] = useState(0);
  const replayStep = useRef(0);
  const [ready, setReady] = useState(false);
  const [watchlist, setWatchlist] = useState<Quote[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [insights, setInsights] = useState<Insight | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [side, setSide] = useState('buy');
  const [quantity, setQuantity] = useState('1');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tradeBusy, setTradeBusy] = useState(false);
  const tradeLock = useRef(false);
  const idempotencyKey = useRef('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [researchError, setResearchError] = useState('');
  const [discussionError, setDiscussionError] = useState('');
  const [watchBusy, setWatchBusy] = useState(false);

  const refreshAccount = useCallback(async () => {
    const [w, p, o] = await Promise.all([
      api<{ items: Quote[] }>('/watchlist'), api<Portfolio>('/portfolio'), api<{ items: Order[] }>('/orders'),
    ]);
    setWatchlist(w.items); setPortfolio(p); setOrders(o.items);
  }, []);

  const loadSession = useCallback(async () => {
    try {
      await api('/session', { method: 'POST' });
      setReady(true);
      await refreshAccount();
    } catch (e) { setNotice(message(e)); }
  }, [refreshAccount]);

  useEffect(() => { void loadSession(); }, [loadSession]);
  useEffect(() => {
    void api<Coverage>('/coverage').then(setCoverage).catch(e => setNotice(message(e)));
  }, [retry]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api<{ items: Instrument[] }>('/symbols?q=' + encodeURIComponent(input) + '&market=' + market, { signal: controller.signal })
        .then(data => { setSuggestions(data.items); setActiveSuggestion(-1); })
        .catch(e => { if (!controller.signal.aborted) setNotice(message(e)); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [input, market]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    void api<Quote>('/quotes/' + encodeURIComponent(symbol) + '?offset=' + offset, { signal: controller.signal })
      .then(setQuote)
      .catch(e => { if (!controller.signal.aborted) { setError(message(e)); setQuote(null); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [symbol, offset, retry]);

  useEffect(() => {
    const controller = new AbortController();
    setChart(null); setChartError('');
    const interval = shape === 'week' ? '1w' : range === '1D' ? '5m' : '1d';
    const path = '/history/' + encodeURIComponent(symbol) + '?range=' + range + '&interval=' + interval + '&source=' + source + '&offset=' + offset;
    void api<History>(path, { signal: controller.signal }).then(setChart)
      .catch(e => { if (!controller.signal.aborted) setChartError(message(e)); });
    return () => controller.abort();
  }, [symbol, range, shape, source, offset, retry]);

  useEffect(() => {
    const controller = new AbortController();
    setArticles([]); setInsights(null); setResearchError('');
    void Promise.all([
      api<{ items: Article[] }>('/news?symbol=' + encodeURIComponent(symbol), { signal: controller.signal }),
      api<Insight>('/insights?symbol=' + encodeURIComponent(symbol), { signal: controller.signal }),
    ]).then(([news, research]) => { setArticles(news.items); setInsights(research); })
      .catch(e => { if (!controller.signal.aborted) setResearchError(message(e)); });
    return () => controller.abort();
  }, [symbol, retry]);

  const loadThreads = useCallback(async () => {
    const result = await api<{ items: Thread[] }>('/threads?symbol=' + encodeURIComponent(symbol));
    if (currentSymbol.current === symbol) setThreads(result.items);
  }, [symbol]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setThreads([]); setDiscussionError('');
    void api<{ items: Thread[] }>('/threads?symbol=' + encodeURIComponent(symbol), { signal: controller.signal })
      .then(result => setThreads(result.items))
      .catch(e => { if (!controller.signal.aborted) setDiscussionError(message(e)); });
    return () => controller.abort();
  }, [ready, symbol, retry]);

  useEffect(() => {
    setPreview(null); setDraft('');
  }, [symbol]);

  useEffect(() => {
    if (!preview) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    function handleModalKeys(event: KeyboardEvent) {
      if (event.key === 'Escape' && !tradeLock.current) setPreview(null);
      if (event.key !== 'Tab') return;
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('.order-modal button:not(:disabled)')];
      if (!buttons.length) { event.preventDefault(); return; }
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', handleModalKeys);
    return () => {
      document.removeEventListener('keydown', handleModalKeys);
      previousFocus?.focus();
    };
  }, [preview]);

  useEffect(() => {
    if (!replaying) return;
    const timer = setInterval(() => {
      replayStep.current += 1;
      setOffset(Math.round(Math.sin(replayStep.current * .7) * 130));
    }, 4000);
    return () => clearInterval(timer);
  }, [replaying]);

  function choose(item: Instrument | string) {
    setSymbol(typeof item === 'string' ? item : item.id);
    setInput(''); setSearchOpen(false); setOffset(0); setReplaying(false); setSource('mock');
    setView('market');
  }

  async function search(event: React.FormEvent) {
    event.preventDefault();
    if (!input.trim()) { setNotice('请输入股票代码或名称，例如 AAPL、英伟达。'); return; }
    if (activeSuggestion >= 0 && suggestions[activeSuggestion]) { choose(suggestions[activeSuggestion]); return; }
    try {
      const result = await api<{ items: Instrument[] }>('/symbols?q=' + encodeURIComponent(input.trim()) + '&market=' + market);
      const exact = result.items.find(item => [item.symbol, item.id, item.name].some(v => v.toUpperCase() === input.trim().toUpperCase()));
      if (exact || result.items.length === 1) choose(exact || result.items[0]);
      else { setSearchOpen(true); setSuggestions(result.items); setNotice(result.items.length ? '请选择具体标的及交易所。' : '尚未收录此标的，请尝试列表中的样例。'); }
    } catch (e) { setNotice(message(e)); }
  }

  async function toggleWatch() {
    if (!ready || watchBusy) return;
    setWatchBusy(true);
    try {
      await api('/watchlist/' + encodeURIComponent(symbol), { method: watchlist.some(w => w.id === symbol) ? 'DELETE' : 'PUT' });
      await refreshAccount();
    } catch (e) { setNotice(message(e)); }
    finally { setWatchBusy(false); }
  }

  async function previewOrder(event: React.FormEvent) {
    event.preventDefault();
    if (tradeLock.current) return;
    tradeLock.current = true; setTradeBusy(true);
    try {
      const result = await api<Preview>('/orders/preview', {
        method: 'POST', body: JSON.stringify({ symbol, side, quantity: Number(quantity), offset }),
      });
      if (currentSymbol.current !== symbol) return;
      idempotencyKey.current = crypto.randomUUID?.() || 'request_' + Date.now() + '_' + Math.random().toString(36).slice(2);
      setPreview(result);
    } catch (e) { setNotice(message(e)); }
    finally { tradeLock.current = false; setTradeBusy(false); }
  }

  async function confirmOrder() {
    if (!preview || tradeLock.current) return;
    tradeLock.current = true; setTradeBusy(true);
    try {
      const result = await api<Order>('/orders', {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey.current },
        body: JSON.stringify({ preview_id: preview.preview_id }),
      });
      setPreview(null);
      setNotice('模拟' + (result.side === 'buy' ? '买入' : '卖出') + '已成交，' + result.quantity + ' 股 × USD ' + money(result.price));
      await refreshAccount();
    } catch (e) { setNotice(message(e)); }
    finally { tradeLock.current = false; setTradeBusy(false); }
  }

  async function post(event: React.FormEvent) {
    event.preventDefault();
    if (posting || !draft.trim()) return;
    setPosting(true);
    try {
      await api('/threads', { method: 'POST', body: JSON.stringify({ symbol, body: draft }) });
      setDraft(''); await loadThreads(); setNotice('讨论已发布。');
    } catch (e) { setNotice(message(e)); }
    finally { setPosting(false); }
  }

  const watched = watchlist.some(item => item.id === symbol);
  const selectedPosition = portfolio?.positions.find(p => p.symbol === symbol);
  const canTrade = ready && portfolio !== null && quote?.id === symbol && quote.currency === 'USD' && !quote.index;
  const nowDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());

  const researchPanel = <section className="panel research-panel" aria-labelledby="research-title">
    <div className="section-head"><div><p className="eyebrow">RESEARCH NOTES</p><h2 id="research-title">资讯与研究</h2></div><span className="small-label">教学情境</span></div>
    <p className="muted small">自编情境用于展示分析链路。来源链接指向公开披露入口，逐篇真实资讯接入待验证。</p>
    {researchError && <p className="error" role="alert">{researchError} <button className="text-button" onClick={() => setRetry(v => v + 1)}>重试</button></p>}
    <div className="article-list">{articles.map(article => {
      const insight = insights?.items.find(item => item.news_id === article.id);
      return <article className="article" key={article.id}>
        <div className="article-meta"><span>{article.source} · {article.published_at.slice(0, 10)}</span><span className="research-label">{insight?.label || '分析中'}</span></div>
        <h3>{article.title}</h3><p>{article.body}</p>
        {insight && <p className="small muted">匹配词 · {insight.matched_terms.join('、') || '无'}　研究动作 · {insight.action}</p>}
        <a href={article.source_url} target="_blank" rel="noreferrer">{article.source_label} ↗</a>
      </article>;
    })}</div>
    {insights && <p className="method-note small">{insights.method} · {insights.risk}</p>}
  </section>;

  return <div className="app-shell">
    <LightField />
    <a className="skip-link" href="#main">跳到主内容</a>
    <aside className="sidebar">
      <a className="brand" href="#market" onClick={() => setView('market')}><span className="brand-mark" aria-hidden="true">c.</span><span>澄明<span className="brand-sub">MARKET WORKBENCH</span></span></a>
      <div className="sidebar-section">工作空间</div>
      <nav aria-label="主导航">{Object.entries(labels).map(([id, label]) =>
        <button key={id} className={'nav-item ' + (view === id ? 'active' : '')} onClick={() => { setView(id); window.scrollTo({ top: 0 }); }}>
          <span className="nav-glyph" aria-hidden="true">{{ market: '◷', portfolio: '▱', research: '≋', community: '⌘', coverage: '◎' }[id]}</span>{label}
        </button>)}</nav>
      <div className="sidebar-section watch-heading"><span>我的自选</span><span>{watchlist.length.toString().padStart(2, '0')}</span></div>
      <div className="sidebar-watchlist">{watchlist.length ? watchlist.map(item => <button className="watch-item" key={item.id} onClick={() => choose(item)}><span>{item.symbol}<small>{item.name}</small></span><span>{signed(item.change_pct)}%</span></button>) : <p className="small muted">在标的详情中添加自选，<br />随时回到关注的公司。</p>}</div>
      <div className="sidebar-bottom"><span className="status-dot" />课堂体验账户<p className="small muted">模拟资金 · USD 10,000 起始</p><a href="/docs" target="_blank" rel="noreferrer" className="small">API 文档 ↗</a></div>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb">工作空间 <span>/</span> <strong>{labels[view]}</strong></div>
        <form className="search-form" onSubmit={search} role="search">
          <span aria-hidden="true" className="search-icon">⌕</span>
          <input aria-label="搜索股票代码或名称" aria-autocomplete="list" aria-controls="search-results" aria-expanded={searchOpen} aria-activedescendant={activeSuggestion >= 0 ? 'suggestion-' + activeSuggestion : undefined}
            value={input} placeholder="搜索代码、名称或交易所" onChange={e => { setInput(e.target.value); setSearchOpen(true); }}
            onFocus={() => setSearchOpen(true)} onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
            onKeyDown={e => {
              if (e.key === 'Escape') setSearchOpen(false);
              if (e.key === 'ArrowDown') { e.preventDefault(); setSearchOpen(true); setActiveSuggestion(v => Math.min(v + 1, suggestions.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActiveSuggestion(v => Math.max(v - 1, 0)); }
            }} />
          <button type="submit" className="search-submit" aria-label="提交查询">↵</button>
          {searchOpen && <ul className="search-results panel" id="search-results" role="listbox">{suggestions.length ? suggestions.map((item, index) =>
            <li role="option" aria-selected={activeSuggestion === index} id={'suggestion-' + index} key={item.id}>
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => choose(item)} className={activeSuggestion === index ? 'selected' : ''}><span>{item.name}<small>{item.id}</small></span><span>{marketName[item.market]}</span></button>
            </li>) : <li className="search-empty">尚未收录，请试试 AAPL 或英伟达。</li>}</ul>}
        </form>
        <div className="account-mark"><span>课程演示</span><div className="avatar" aria-label="体验账户">S</div></div>
      </header>

      <main id="main">
        <div className="page-heading"><div><p className="eyebrow">{nowDate}</p><h1>{view === 'market' ? '市场，尽在眼前。' : labels[view]}</h1><p className="muted">{view === 'market' ? '从一份清晰的行情，开始你的市场观察。' : '沿着数据与证据，核对每一个操作。'}</p></div>
          <div className="data-status"><span className="status-dot" />模拟数据环境<small>合成样例 · 2025-01-02</small></div>
        </div>
        {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="关闭提示" className="text-button" onClick={() => setNotice('')}>×</button>{!ready && <button className="text-button" onClick={() => void loadSession()}>重新连接</button>}</div>}

        {view === 'market' && <>
          <div className="market-strip">{quickCodes.map((id, index) => <button className={'ticker ' + (symbol === id ? 'current' : '')} key={id} onClick={() => choose(id)}><span className="small muted">{['苹果 · NASDAQ', '英伟达 · NASDAQ', '微软 · NASDAQ', '深证成指 · SZSE'][index]}</span><strong>{['AAPL', 'NVDA', 'MSFT', 'SZ399001'][index]}</strong><span className="ticker-change">{['+1.16%', '−0.84%', '−0.84%', '+1.07%'][index]}<span className="sparkline" aria-hidden="true">{['▁▂▁▃▂▄▃▅', '▅▄▅▃▄▂▃▁', '▄▅▃▄▂▁▂▁', '▁▃▂▃▄▃▅▆'][index]}</span></span></button>)}</div>
          <div className="market-layout">
            <div className="market-primary">
              <section className="panel quote-panel" aria-labelledby="quote-title" aria-busy={loading}>
                <div className="quote-top"><div className="market-pills" role="group" aria-label="搜索市场筛选">{Object.entries(marketName).map(([key, label]) => <button key={key} className={market === key ? 'selected' : ''} onClick={() => { setMarket(key); setSearchOpen(true); }}>{label}</button>)}</div><button className={'watch-toggle ' + (watched ? 'selected' : '')} disabled={!ready || watchBusy || !quote || loading} onClick={() => void toggleWatch()} aria-pressed={watched}>{watched ? '★ 已加入自选' : '☆ 添加自选'}</button></div>
                {error ? <div className="empty-state"><h2>暂时无法加载行情</h2><p>{error}</p><button className="button" onClick={() => setRetry(v => v + 1)}>重新查询</button></div> : quote ? <>
                  <div className="quote-identity"><div className="symbol-avatar">{quote.symbol.slice(0, 1)}</div><div><h2 id="quote-title">{quote.name} <span>{quote.symbol}</span></h2><p className="small muted">{quote.english} · {quote.exchange} · {quote.currency}</p></div><span className="small-label">{loading ? '正在更新' : '模拟报价'}</span></div>
                  <div className="quote-numbers"><strong data-testid="quote-price">{money(quote.price)}</strong><span className="quote-currency">{quote.currency}</span><span className="quote-change">{quote.change >= 0 ? '↗ 上涨 ' : '↘ 下跌 '}{signed(quote.change)} <span>({signed(quote.change_pct)}%)</span></span></div>
                  <p className="small muted quote-timestamp">{quote.notice}{offset !== 0 ? ' · 回放变动 ' + signed(offset / 100) : ''}</p>
                  <div className="chart-toolbar"><div className="range-pills" role="group" aria-label="历史范围">{['1D', '5D', '1M', '3M', '1Y'].map(r => <button key={r} disabled={source !== 'mock'} className={range === r ? 'selected' : ''} onClick={() => { setRange(r); if (r === '1D') setShape('area'); }}>{r === '1D' ? '分时' : r}</button>)}</div>
                    <select aria-label="图表类型" disabled={source !== 'mock'} value={shape} onChange={e => { setShape(e.target.value); if (e.target.value === 'week') setRange('1Y'); else if (e.target.value === 'candles' && range === '1D') setRange('1M'); }}><option value="area">面积线</option><option value="candles">日 K</option><option value="week">周 K</option></select>
                    <button className={'text-button replay-button ' + (replaying ? 'selected' : '')} onClick={() => { setReplaying(v => !v); setSource('mock'); }} aria-pressed={replaying}>{replaying ? 'Ⅱ 暂停回放' : '▷ 模拟回放'}</button></div>
                  {chartError ? <div className="chart-empty" role="alert"><p>{chartError}</p><button className="text-button" onClick={() => { setSource('mock'); setRetry(v => v + 1); }}>加载模拟走势</button></div> : chart ? <PriceChart points={chart.points} candles={shape !== 'area'} title={quote.name + '走势'} /> : <div className="chart-empty">正在加载走势…</div>}
                  <div className="chart-source"><span>{chart ? chart.source + ' · ' + chart.as_of.slice(0, 10) : '按来源核对数据时效'}</span><select aria-label="走势图数据来源" value={source} onChange={e => { setSource(e.target.value); setReplaying(false); setOffset(0); if (e.target.value === 'stooq') { setRange('1Y'); setShape('candles'); } }}><option value="mock">模拟走势</option><option value="stooq">公开历史日线</option></select></div>
                  <dl className="quote-metrics">{[['今开', money(quote.open)], ['昨收', money(quote.prev_close)], ['最高', money(quote.high)], ['最低', money(quote.low)], ['成交量', (quote.volume / 1000000).toFixed(2) + ' M'], ['成交额', (quote.turnover / 1000000).toFixed(2) + ' M'], ['市盈率', '—'], ['总市值', '—']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                </> : <div className="empty-state">正在连接行情服务…</div>}
              </section>
              {researchPanel}
            </div>
            <aside className="market-secondary">
              <section className="panel trade-panel" aria-labelledby="trade-title"><div className="section-head"><h2 id="trade-title">模拟委托</h2><span className="small-label">PAPER</span></div><p className="small muted">USD 账户 · 即时成交 · 零手续费</p>
                <form onSubmit={previewOrder}><div className="trade-side" role="group" aria-label="买卖方向"><button type="button" className={side === 'buy' ? 'selected' : ''} onClick={() => { setSide('buy'); setPreview(null); }}>买入</button><button type="button" className={side === 'sell' ? 'selected' : ''} onClick={() => { setSide('sell'); setPreview(null); }}>卖出</button></div>
                  <label className="field-label" htmlFor="quantity">委托数量<span>整股</span></label><input id="quantity" type="number" min="1" max="100000" step="1" required value={quantity} onChange={e => { setQuantity(e.target.value); setPreview(null); }} />
                  <dl className="trade-summary"><div><dt>参考价格</dt><dd>{quote?.currency} {quote ? money(quote.price) : '—'}</dd></div><div><dt>预估金额</dt><dd>{quote?.currency} {quote && Number(quantity) > 0 ? money(Number(quantity) * quote.price) : '—'}</dd></div><div><dt>可用现金</dt><dd>USD {portfolio ? money(portfolio.cash) : '—'}</dd></div><div><dt>当前持仓</dt><dd>{selectedPosition?.quantity || 0} 股</dd></div></dl>
                  <button className="button trade-submit" disabled={!canTrade || tradeBusy || loading}>{tradeBusy ? '处理中…' : '预览' + (side === 'buy' ? '买入' : '卖出') + '委托'}<span aria-hidden="true">↗</span></button>
                </form>
                {!canTrade && ready && <p className="small muted trade-footnote">本期交易支持 USD 股票，当前市场可查询和自选。</p>}
                <p className="small muted trade-footnote">订单确认后记入模拟持仓。报价预览有效期 120 秒。</p>
              </section>
              <section className="panel balance-panel"><p className="eyebrow">YOUR PORTFOLIO</p><h2>账户一览</h2><span className="small muted">总资产 · USD</span><p className="balance-value">{portfolio ? money(portfolio.equity) : '—'}</p><div className="balance-line"><span>浮动盈亏</span><strong>{signed(portfolio?.unrealized || 0)}</strong></div><div className="balance-line"><span>已实现盈亏</span><strong>{signed(portfolio?.realized || 0)}</strong></div><button className="text-button account-link" onClick={() => setView('portfolio')}>查看模拟组合 <span>↗</span></button></section>
              <div className="side-note"><span className="note-symbol" aria-hidden="true">◎</span><p>数据有所据，操作可追溯。<br /><span className="small muted">当前使用合成行情与教学情境，账户和订单由后端持久保存。</span></p></div>
            </aside>
          </div>
        </>}

        {view === 'portfolio' && <>
          <section className="panel portfolio-summary"><div><span className="small muted">总资产 · USD</span><strong>{portfolio ? money(portfolio.equity) : '—'}</strong></div><div><span className="small muted">可用现金</span><strong>{portfolio ? money(portfolio.cash) : '—'}</strong></div><div><span className="small muted">已实现盈亏</span><strong>{signed(portfolio?.realized || 0)}</strong></div><div><span className="small muted">浮动盈亏</span><strong>{signed(portfolio?.unrealized || 0)}</strong></div></section>
          <section className="panel"><div className="section-head"><h2>我的持仓</h2><span className="small muted">按基准模拟报价估值</span></div><div className="table-scroll"><table><thead><tr>{['标的', '股数', '成本均价', '市值', '浮动盈亏', '操作'].map(x => <th key={x}>{x}</th>)}</tr></thead><tbody>{portfolio?.positions.map(p => <tr key={p.symbol}><td>{p.name}<small>{p.symbol}</small></td><td>{p.quantity}</td><td>{money(p.average_cost)}</td><td>{money(p.market_value)}</td><td>{signed(p.unrealized)}</td><td><button className="text-button" onClick={() => choose(p.symbol)}>查看 ↗</button></td></tr>)}</tbody></table></div>{!portfolio?.positions.length && <div className="empty-state"><h3>从第一笔模拟委托开始</h3><p>买入后，持仓和成本会出现在这里。</p><button className="button" onClick={() => setView('market')}>返回市场</button></div>}</section>
          <section className="panel"><div className="section-head"><h2>成交记录</h2><span className="small muted">仅模拟即时成交</span></div><div className="table-scroll"><table><thead><tr>{['时间', '标的', '方向', '股数', '成交价', '金额'].map(x => <th key={x}>{x}</th>)}</tr></thead><tbody>{orders.map(o => <tr key={o.id}><td>{new Date(o.created_at).toLocaleString('zh-CN')}</td><td>{o.symbol}</td><td>{o.side === 'buy' ? '买入' : '卖出'}</td><td>{o.quantity}</td><td>{money(o.price)}</td><td>{money(o.total)}</td></tr>)}</tbody></table></div>{!orders.length && <p className="empty-state">尚无成交记录。</p>}</section>
        </>}
        {view === 'research' && <><p className="context-line">当前标的 · {quote?.name || symbol}　<span className="muted">通过顶部搜索切换研究对象</span></p>{researchPanel}</>}
        {view === 'community' && <section className="panel discussion-panel"><div className="section-head"><h2>{quote?.name || symbol} · 讨论</h2><span className="small-label">同学交流</span></div><p className="muted small">用证据交流观点，标注模拟数据与情境假设。</p>
          <form className="discussion-form" onSubmit={post}><label htmlFor="thread-draft">分享你的观察</label><textarea id="thread-draft" required maxLength={1000} rows={3} placeholder="这份行情或资讯中，哪些证据值得继续核查？" value={draft} onChange={e => setDraft(e.target.value)} /><button className="button" disabled={!ready || posting || !draft.trim()}>{posting ? '发布中…' : '发布讨论'}</button></form>
          {discussionError && <p role="alert">{discussionError}</p>}
          {!threads.length && <p className="empty-state">暂无讨论。成为第一个分享观察的人。</p>}
          {threads.map(thread => <Discussion key={thread.id} thread={thread} onUpdate={loadThreads} onNotice={setNotice} />)}
        </section>}
        {view === 'coverage' && <section className="panel"><div className="section-head"><h2>市场覆盖与数据来源</h2><span className="small-label">{coverage?.scope || '加载中'}</span></div><p className="muted">预置 {coverage?.items.reduce((n, item) => n + item.searchable, 0) || 0} 个证券样例。覆盖统计的分母为本地样例目录。</p><div className="table-scroll"><table><thead><tr>{['市场', '可检索', '报价 / 历史', '动态', '交易', '外部来源'].map(x => <th key={x}>{x}</th>)}</tr></thead><tbody>{coverage?.items.map(item => <tr key={item.market}><td>{marketName[item.market]}</td><td>{item.searchable}</td><td>{item.quote} / {item.history}</td><td>{item.realtime}</td><td>{item.trading}</td><td>{item.external}</td></tr>)}</tbody></table></div><div className="source-details"><h3>来源说明</h3><p>模拟行情由证券键派生固定种子，报价和曲线均可复现。模拟回放每 4 秒更新一次报价偏移，组合使用基准模拟报价估值。</p><p>公开历史日线通过 Stooq 适配器按需请求并缓存 5 分钟。网络或来源受限时显示错误，可手动切回模拟。外部历史与模拟报价分别标识。</p><p>资讯采用自编教学情境，链接为公开披露检索入口。研究提示使用透明关键词基线。真实实时行情、实盘交易、全交易所覆盖及模型情绪分类仍需相应数据与验证。</p><a href="https://stooq.com/" target="_blank" rel="noreferrer">Stooq 数据源 ↗</a></div></section>}

        <footer><span>澄明 · Market Workbench</span><span>课程项目 · 模拟交易与研究演示</span><a href="/report.pdf" target="_blank" rel="noreferrer">一页课程报告 ↗</a><a href="https://github.com/1111ywy/market-workbench-course-20261128" target="_blank" rel="noreferrer">代码仓库 ↗</a><a href="/api/v1/health" target="_blank" rel="noreferrer">服务状态 ↗</a></footer>
      </main>
    </div>
    {preview && <div className="modal-backdrop"><section className="order-modal panel" role="dialog" aria-modal="true" aria-labelledby="preview-title"><p className="eyebrow">ORDER PREVIEW · PAPER</p><h2 id="preview-title">确认模拟{preview.side === 'buy' ? '买入' : '卖出'}</h2><dl className="trade-summary"><div><dt>标的</dt><dd>{preview.symbol}</dd></div><div><dt>数量</dt><dd>{preview.quantity} 股</dd></div><div><dt>锁定价格</dt><dd>USD {money(preview.price)}</dd></div><div><dt>总金额</dt><dd>USD {money(preview.total)}</dd></div></dl><p className="small muted">固定报价快照 · 零手续费 · 确认后更新模拟账户</p><div className="modal-actions"><button className="button secondary" disabled={tradeBusy} onClick={() => setPreview(null)}>取消</button><button className="button" autoFocus disabled={tradeBusy} onClick={() => void confirmOrder()}>{tradeBusy ? '提交中…' : '确认成交'}</button></div></section></div>}
  </div>;
}

function Discussion({ thread, onUpdate, onNotice }: { thread: Thread; onUpdate: () => Promise<void>; onNotice: (v: string) => void }) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  async function respond(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !reply.trim()) return;
    setBusy(true);
    try {
      await api('/threads/' + thread.id + '/comments', { method: 'POST', body: JSON.stringify({ body: reply }) });
      setReply(''); await onUpdate();
    } catch (e) { onNotice(message(e)); }
    finally { setBusy(false); }
  }
  return <article className="discussion"><div className="article-meta"><span>{thread.author} {thread.mine ? '· 我' : ''}</span><time>{new Date(thread.created_at).toLocaleString('zh-CN')}</time></div><p className="thread-body">{thread.body}</p>{thread.comments.map((comment, index) => <p key={index} className="comment"><strong>{comment.author}</strong> {comment.body}</p>)}<form onSubmit={respond} className="reply-form"><input aria-label={'回复讨论 ' + thread.id} maxLength={500} placeholder="回复这条讨论…" value={reply} onChange={e => setReply(e.target.value)} required /><button className="text-button" disabled={busy || !reply.trim()}>回复</button><button type="button" className="text-button" onClick={() => { void api('/threads/' + thread.id + '/report', { method: 'POST' }).then(() => onNotice('举报已记录，待维护者处理。')).catch(e => onNotice(message(e))); }}>举报</button></form></article>;
}
