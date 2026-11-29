import { useCallback, useEffect, useRef, useState } from 'react';
import type { Article, Coverage, CoverageChecks, History, Insight, Instrument, MarketRow, Order, Portfolio, Preview, Quote, ResearchMetrics, Thread } from './api';
import { api, compact, marketName, message, money, percent, priceText, signed } from './api';
import PriceChart from './PriceChart';
import LightField from './LightField';

const labels: Record<string, string> = { market: '市场概览', watchlist: '自选行情', portfolio: '模拟组合', research: '资讯研究', community: '标的讨论', coverage: '覆盖与来源' };
const demoKeys = new Set(['NASDAQ:AAPL', 'NASDAQ:NVDA', 'NASDAQ:MSFT', 'NASDAQ:TSLA', 'NASDAQ:AMZN',
  'NASDAQ:GOOGL', 'SSE:000001', 'SSE:600519', 'SZSE:399001', 'SZSE:300750', 'HKEX:00700', 'HKEX:09988']);
const featured: MarketRow[] = [
  { id: 'NASDAQ:AAPL', symbol: 'AAPL', name: '苹果', exchange: 'NASDAQ', market: 'US', currency: 'USD', english: '' },
  { id: 'NYSE:TSM', symbol: 'TSM', name: '台积电', exchange: 'NYSE', market: 'US', currency: 'USD', english: '' },
  { id: 'SSE:600519', symbol: 'SH600519', name: '贵州茅台', exchange: 'SSE', market: 'CN', currency: 'CNY', english: '' },
  { id: 'HKEX:00700', symbol: '00700.HK', name: '腾讯控股', exchange: 'HKEX', market: 'HK', currency: 'HKD', english: '' },
];

export default function App() {
  const [view, setView] = useState('market');
  const [market, setMarket] = useState('ALL');
  const [symbol, setSymbol] = useState('NASDAQ:AAPL');
  const currentSymbol = useRef(symbol);
  currentSymbol.current = symbol;
  const [input, setInput] = useState('');
  const [suggestions, setSuggestions] = useState<Instrument[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const submittedSearch = useRef<AbortController | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const [lastQuote, setQuote] = useState<Quote | null>(null);
  const [chart, setChart] = useState<History | null>(null);
  const [chartError, setChartError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [range, setRange] = useState('1M');
  const [shape, setShape] = useState('area');
  const [movingAverages, setMovingAverages] = useState(false);
  const [source, setSource] = useState<'market' | 'mock'>('market');
  const activeSource = useRef(source);
  activeSource.current = source;
  const quote = lastQuote?.id === symbol && lastQuote.data_mode === source ? lastQuote : null;
  const [pulse, setPulse] = useState(0);
  const [overview, setOverview] = useState<{ items: MarketRow[]; stale?: boolean }>();
  const [replaying, setReplaying] = useState(false);
  const [offset, setOffset] = useState(0);
  const replayStep = useRef(0);
  const [ready, setReady] = useState(false);
  const [watchlist, setWatchlist] = useState<MarketRow[]>([]);
  const [watchUpdate, setWatchUpdate] = useState(0);
  const [watchError, setWatchError] = useState('');
  const [watchMarket, setWatchMarket] = useState('ALL');
  const [watchSort, setWatchSort] = useState('saved');
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [accountError, setAccountError] = useState('');
  const [accountUpdate, setAccountUpdate] = useState(0);
  const [walletCurrency, setWalletCurrency] = useState('USD');
  const [orders, setOrders] = useState<Order[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [insights, setInsights] = useState<Insight | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [coverageChecks, setCoverageChecks] = useState<CoverageChecks | null>(null);
  const [coverageError, setCoverageError] = useState('');
  const [metrics, setMetrics] = useState<ResearchMetrics | null>(null);
  const [metricsError, setMetricsError] = useState('');
  const [side, setSide] = useState('buy');
  const [quantity, setQuantity] = useState('1');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tradeBusy, setTradeBusy] = useState(false);
  const tradeLock = useRef(false);
  const idempotencyKey = useRef('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState('');
  const [selectedArticle, setSelectedArticle] = useState('');
  const [posting, setPosting] = useState(false);
  const [researchError, setResearchError] = useState('');
  const [researchLoading, setResearchLoading] = useState(true);
  const [researchFilter, setResearchFilter] = useState('all');
  const [researchWarning, setResearchWarning] = useState('');
  const [discussionError, setDiscussionError] = useState('');
  const [watchBusy, setWatchBusy] = useState(false);

  const loadSession = useCallback(async () => {
    try {
      await api('/session', { method: 'POST' });
      setReady(true);
    } catch (e) { setNotice(message(e)); }
  }, []);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setAccountError('');
    void Promise.all([
      api<Portfolio>('/portfolio?source=' + source, options),
      api<{ items: Order[] }>('/orders?source=' + source, options),
    ]).then(([holdings, history]) => {
      setPortfolio(holdings); setOrders(history.items);
    }).catch(error => {
      if (!controller.signal.aborted) setAccountError(message(error));
    });
    return () => controller.abort();
  }, [ready, source, accountUpdate, pulse]);

  useEffect(() => { void loadSession(); }, [loadSession]);
  useEffect(() => {
    const controller = new AbortController();
    void api<Coverage>('/coverage?source=' + source, { signal: controller.signal })
      .then(setCoverage).catch(e => { if (!controller.signal.aborted) setNotice(message(e)); });
    return () => controller.abort();
  }, [retry, source]);

  useEffect(() => {
    if (view !== 'coverage' || source !== 'market') return;
    const controller = new AbortController();
    setCoverageError('');
    void api<CoverageChecks>('/coverage/checks', { signal: controller.signal })
      .then(setCoverageChecks).catch(error => { if (!controller.signal.aborted) setCoverageError(message(error)); });
    return () => controller.abort();
  }, [view, source, retry]);

  useEffect(() => {
    if (view !== 'research' || source !== 'market') return;
    const controller = new AbortController();
    setMetricsError(''); setMetrics(null);
    void api<ResearchMetrics>('/research/metrics?symbol=' + encodeURIComponent(symbol), { signal: controller.signal })
      .then(setMetrics).catch(error => { if (!controller.signal.aborted) setMetricsError(message(error)); });
    return () => controller.abort();
  }, [view, source, symbol, retry]);

  useEffect(() => {
    if (source !== 'market') return;
    const timer = setInterval(() => { if (!document.hidden) setPulse(v => v + 1); }, 30000);
    return () => clearInterval(timer);
  }, [source]);

  useEffect(() => {
    if (source !== 'market') return;
    const controller = new AbortController();
    void api<{ items: MarketRow[]; stale?: boolean }>('/market-overview', { signal: controller.signal })
      .then(setOverview).catch(() => { if (!controller.signal.aborted) setOverview(undefined); });
    return () => controller.abort();
  }, [source, pulse, retry]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void api<{ items: MarketRow[]; unavailable?: boolean; stale?: boolean }>('/watchlist?source=' + source, { signal: controller.signal })
      .then(result => {
        setWatchlist(result.items);
        setWatchError(result.unavailable ? '自选已保存，报价暂不可用。' : result.stale ? '自选显示缓存报价。' : '');
      }).catch(e => { if (!controller.signal.aborted) setWatchError(message(e)); });
    return () => controller.abort();
  }, [ready, source, pulse, watchUpdate]);

  useEffect(() => {
    if (!searchOpen) return;
    const controller = new AbortController();
    setSearchError(''); setSuggestions([]); setActiveSuggestion(-1); setSearching(true);
    const timer = setTimeout(() => {
      void api<{ items: Instrument[]; partial?: boolean }>('/symbols?q=' + encodeURIComponent(input) + '&market=' + market + '&source=' + source, { signal: controller.signal })
        .then(data => { setSuggestions(data.items); setActiveSuggestion(-1); if (data.partial) setSearchError('外部搜索暂不可用，显示已知标的。'); })
        .catch(e => { if (!controller.signal.aborted) setSearchError(message(e)); })
        .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, 240);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [input, market, searchOpen, source]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    void api<Quote>('/quotes/' + encodeURIComponent(symbol) + '?offset=' + offset + '&source=' + source, { signal: controller.signal })
      .then(setQuote)
      .catch(e => { if (!controller.signal.aborted) { setError(message(e)); setQuote(null); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [symbol, offset, retry, pulse, source]);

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
    setArticles([]); setInsights(null); setResearchError(''); setResearchWarning(''); setResearchLoading(true);
    const load = source === 'market'
      ? api<{ items: Article[]; stale?: boolean; unavailable_sources: string[] }>('/research?symbol=' + encodeURIComponent(symbol), { signal: controller.signal })
        .then(result => {
          setArticles(result.items);
          setResearchWarning(result.stale ? '显示缓存资讯，请核对发布时间。' : result.unavailable_sources.length ? result.unavailable_sources.join('、') + ' 暂不可用。' : '');
        })
      : Promise.all([
      api<{ items: Article[] }>('/news?symbol=' + encodeURIComponent(symbol), { signal: controller.signal }),
      api<Insight>('/insights?symbol=' + encodeURIComponent(symbol), { signal: controller.signal }),
      ]).then(([news, research]) => { setArticles(news.items); setInsights(research); });
    void load.catch(e => { if (!controller.signal.aborted) setResearchError(message(e)); })
      .finally(() => { if (!controller.signal.aborted) setResearchLoading(false); });
    return () => controller.abort();
  }, [symbol, retry, source]);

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
    setPreview(null); setDraft(''); setSelectedArticle('');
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
    submittedSearch.current?.abort();
    setSymbol(typeof item === 'string' ? item : item.id);
    setInput(''); setSearchOpen(false); setOffset(0); setReplaying(false); setResearchFilter('all'); setNotice('');
    setView('market');
    window.scrollTo({ top: 0 });
  }

  function changeSource(next: 'market' | 'mock') {
    submittedSearch.current?.abort();
    setSource(next); setReplaying(false); setOffset(0); setSearchOpen(false);
    setInput(''); setMarket('ALL'); setWatchlist([]); setPreview(null); setNotice(''); setResearchFilter('all');
    setPortfolio(null); setOrders([]); setSelectedArticle(''); setWalletCurrency('USD');
    if (next === 'mock' && !demoKeys.has(symbol)) setSymbol('NASDAQ:AAPL');
  }

  async function search(event: React.FormEvent) {
    event.preventDefault();
    if (!input.trim()) { setNotice('请输入股票代码或名称，例如 AAPL、英伟达。'); return; }
    if (activeSuggestion >= 0 && suggestions[activeSuggestion]) { choose(suggestions[activeSuggestion]); return; }
    submittedSearch.current?.abort();
    const controller = new AbortController();
    submittedSearch.current = controller;
    try {
      const result = await api<{ items: Instrument[] }>('/symbols?q=' + encodeURIComponent(input.trim()) + '&market=' + market + '&source=' + source, { signal: controller.signal });
      const exact = result.items.filter(item => [item.symbol, item.id, item.name, item.ticker].some(v => v?.toUpperCase() === input.trim().toUpperCase()));
      if (exact.length === 1 || result.items.length === 1) choose(exact[0] || result.items[0]);
      else { setSearchOpen(true); setSuggestions(result.items); setNotice(result.items.length ? '请选择具体标的及交易所。' : '尚未收录此标的，请尝试列表中的样例。'); }
    } catch (e) { if (!controller.signal.aborted) setNotice(message(e)); }
  }

  async function toggleWatch(target = symbol) {
    if (!ready || watchBusy) return;
    setWatchBusy(true);
    try {
      await api('/watchlist/' + encodeURIComponent(target), { method: watchlist.some(w => w.id === target) ? 'DELETE' : 'PUT' });
      setWatchUpdate(value => value + 1);
    } catch (e) { setNotice(message(e)); }
    finally { setWatchBusy(false); }
  }

  async function previewOrder(event: React.FormEvent) {
    event.preventDefault();
    if (!canTrade || tradeLock.current) return;
    tradeLock.current = true; setTradeBusy(true);
    try {
      const result = await api<Preview>('/orders/preview', {
        method: 'POST', body: JSON.stringify({ symbol, side, quantity: Number(quantity), offset, source }),
      });
      if (currentSymbol.current !== symbol || activeSource.current !== source) return;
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
      setNotice('模拟' + (result.side === 'buy' ? '买入' : '卖出') + '已成交，' + result.quantity + ' 股 × ' + result.currency + ' ' + priceText(result.price));
      setAccountUpdate(value => value + 1);
    } catch (e) { setNotice(message(e)); }
    finally { tradeLock.current = false; setTradeBusy(false); }
  }

  async function post(event: React.FormEvent) {
    event.preventDefault();
    if (posting || !draft.trim()) return;
    setPosting(true);
    try {
      await api('/threads', { method: 'POST', body: JSON.stringify({ symbol, body: draft, article_id: selectedArticle || null }) });
      if (currentSymbol.current === symbol) {
        setDraft(''); setSelectedArticle(''); await loadThreads(); setNotice('讨论已发布。');
      }
    } catch (e) { setNotice(message(e)); }
    finally { setPosting(false); }
  }

  const watched = watchlist.some(item => item.id === symbol);
  const selectedPosition = portfolio?.positions.find(p => p.symbol === symbol);
  const tradeCurrency = source === 'market' ? quote?.currency ?? 'USD' : 'USD';
  const shownCurrency = view === 'portfolio' && source === 'market' ? walletCurrency : tradeCurrency;
  const balance = source === 'market' ? portfolio?.balances?.find(item => item.currency === shownCurrency) : portfolio;
  const visiblePositions = portfolio?.positions.filter(item => source === 'mock' || item.currency === walletCurrency) ?? [];
  const visibleOrders = orders.filter(item => source === 'mock' || item.currency === walletCurrency);
  const canTrade = ready && !!balance && !!quote && !quote.index && !quote.stale && (source === 'market' || quote.currency === 'USD');
  const visibleWatch = watchlist.filter(item => watchMarket === 'ALL' || item.market === watchMarket);
  if (watchSort !== 'saved') {
    const direction = watchSort === 'gainers' ? -1 : 1;
    visibleWatch.sort((a, b) => {
      if (a.change_pct == null) return b.change_pct == null ? 0 : 1;
      if (b.change_pct == null) return -1;
      return direction * (a.change_pct - b.change_pct);
    });
  }
  const visibleArticles = articles.filter(article => researchFilter === 'all' || article.kind === researchFilter);
  const quoteTime = quote?.timezone ? new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium', timeStyle: 'medium', timeZone: quote.timezone,
  }).format(new Date(quote.as_of)) : '';
  const portfolioLink = () => {
    setWalletCurrency(tradeCurrency);
    setView('portfolio');
    window.scrollTo({ top: 0 });
  };

  const researchPanel = <section className="panel research-panel" aria-labelledby="research-title">
    <div className="section-head"><h2 id="research-title">{source === 'market' ? '新闻与公告' : '资讯与研究'}</h2>{source === 'mock' && <span className="small-label">教学情境</span>}</div>
    {source === 'market' ? <div className="market-pills research-filters" role="group" aria-label="资讯分类">
      {[['all', '全部'], ['news', '新闻'], ['filing', '公告']].map(([id, label]) =>
        <button key={id} className={researchFilter === id ? 'selected' : ''} aria-pressed={researchFilter === id} onClick={() => setResearchFilter(id)}>{label}</button>)}
      {quote?.market === 'HK' && <a className="small" href="https://www.hkexnews.hk/index_c.htm" target="_blank" rel="noreferrer">披露易公告查询 ↗</a>}
    </div> : <p className="muted small">自编情境用于演示关键词研究流程。</p>}
    {researchError && <p className="error" role="alert">{researchError} <button className="text-button" onClick={() => setRetry(v => v + 1)}>重试</button></p>}
    {researchWarning && <p className="small muted" role="status">{researchWarning}</p>}
    {researchLoading && <p className="small muted">正在加载资讯…</p>}
    {!researchLoading && !researchError && !visibleArticles.length && <p className="small muted">暂无此分类的记录。</p>}
    <div className="article-list">{visibleArticles.map(article => {
      const insight = insights?.items.find(item => item.news_id === article.id);
      return <article className="article" key={article.id}>
        <div className="article-meta"><span>{article.source} · {new Date(article.published_at).toLocaleDateString('zh-CN')}</span>{(article.topic || insight) && <span className="research-label">{article.topic || insight?.label}</span>}</div>
        <h3>{article.title}</h3>{article.body && <p>{article.body}</p>}
        {insight && <p className="small muted">匹配词 · {insight.matched_terms.join('、') || '无'}　研究动作 · {insight.action}</p>}
        <a href={article.source_url} target="_blank" rel="noreferrer">{article.source_label} ↗</a>
        {source === 'market' && <button className="text-button article-discuss" onClick={() => { setSelectedArticle(article.id); setView('community'); window.scrollTo({ top: 0 }); }}>引用并讨论</button>}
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
          <span className="nav-glyph" aria-hidden="true">{{ market: '◷', watchlist: '☆', portfolio: '▱', research: '≋', community: '⌘', coverage: '◎' }[id]}</span>{label}
        </button>)}</nav>
      <div className="sidebar-section watch-heading"><span>我的自选</span><span>{watchlist.length.toString().padStart(2, '0')}</span></div>
      <div className="sidebar-watchlist">{watchlist.length ? watchlist.slice(0, 6).map(item => <button className="watch-item" key={item.id} onClick={() => choose(item)}><span>{item.symbol}<small>{item.name}</small></span><span>{percent(item.change_pct)}</span></button>) : <p className="small muted">在标的详情中添加自选。</p>}</div>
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
          {searchOpen && <ul className="search-results panel" id="search-results" role="listbox">{searchError && <li className="search-empty" role="presentation">{searchError}</li>}{suggestions.length ? suggestions.map((item, index) =>
            <li role="option" aria-selected={activeSuggestion === index} id={'suggestion-' + index} key={item.id}>
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => choose(item)} className={activeSuggestion === index ? 'selected' : ''}><span>{item.name}<small>{item.id}</small></span><span>{marketName[item.market]}</span></button>
            </li>) : <li className="search-empty" role="presentation">{searching ? '正在查询…' : !searchError ? '暂无匹配结果。' : ''}</li>}</ul>}
        </form>
        <div className="account-mark"><span>课程演示</span><div className="avatar" aria-label="体验账户">S</div></div>
      </header>

      <main id="main">
        <div className="page-heading"><div><h1>{labels[view]}</h1>{view === 'market' && <p className="muted">美股、A 股与港股的行情、走势和资讯</p>}</div>
          <label className="data-status"><span className="status-dot" /><span className="sr-only">数据模式</span><select aria-label="数据模式" value={source} onChange={event => changeSource(event.target.value === 'mock' ? 'mock' : 'market')}><option value="market">公开行情</option><option value="mock">模拟演练</option></select><small>{source === 'market' ? '每 30 秒更新报价 · 可能延迟' : '合成样例 · 含模拟委托'}</small></label>
        </div>
        {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="关闭提示" className="text-button" onClick={() => setNotice('')}>×</button>{!ready && <button className="text-button" onClick={() => void loadSession()}>重新连接</button>}</div>}
        {accountError && (view === 'market' || view === 'portfolio') && <div className="notice" role="alert">{accountError}<button className="text-button" onClick={() => setAccountUpdate(n => n + 1)}>重试账户</button></div>}

        {view === 'market' && <>
          {source === 'market' && <div className="market-strip">{(overview?.items ?? featured).map(item => <button className={'ticker ' + (symbol === item.id ? 'current' : '')} key={item.id} onClick={() => choose(item)}><span className="small muted">{item.name} · {item.exchange}</span><strong>{item.symbol}</strong><span className="ticker-change">{money(item.price)} <span>{overview?.stale ? '缓存 · ' : ''}{percent(item.change_pct)}</span></span></button>)}</div>}
          <div className="market-layout">
            <div className="market-primary">
              <section className="panel quote-panel" aria-labelledby="quote-title" aria-busy={loading}>
                <div className="quote-top"><div className="market-pills" role="group" aria-label="搜索市场筛选">{Object.entries(marketName).map(([key, label]) => <button key={key} className={market === key ? 'selected' : ''} onClick={() => { setMarket(key); setSearchOpen(true); }}>{label}</button>)}</div><button className={'watch-toggle ' + (watched ? 'selected' : '')} disabled={!ready || watchBusy || !quote || loading} onClick={() => void toggleWatch()} aria-pressed={watched}>{watched ? '★ 已加入自选' : '☆ 添加自选'}</button></div>
                {error ? <div className="empty-state"><h2>暂时无法加载行情</h2><p>{error}</p><button className="button" onClick={() => setRetry(v => v + 1)}>重新查询</button></div> : quote ? <>
                  <div className="quote-identity"><div className="symbol-avatar">{quote.symbol.slice(0, 1)}</div><div><h2 id="quote-title">{quote.name} <span>{quote.symbol}</span></h2><p className="small muted">{[quote.english, quote.exchange, quote.currency].filter(Boolean).join(' · ')}</p></div><span className="small-label">{loading ? '正在更新' : quote.stale ? '缓存报价' : quote.data_mode === 'mock' ? '模拟报价' : '公开报价'}</span></div>
                  <div className="quote-numbers"><strong data-testid="quote-price">{priceText(quote.price)}</strong><span className="quote-currency">{quote.currency}</span>{quote.change != null && <span className="quote-change">{quote.change > 0 ? '↗ 上涨 +' : quote.change < 0 ? '↘ 下跌 ' : '持平 '}{priceText(quote.change)} <span>({percent(quote.change_pct)})</span></span>}</div>
                  <div className="chart-source quote-timestamp"><span>{quote.source_url ? <a href={quote.source_url} target="_blank" rel="noreferrer">{quote.source} ↗</a> : quote.source} · {quote.notice}{quoteTime && ' · ' + quoteTime + ' (' + quote.timezone + ')'}</span>{source === 'market' && <button className="text-button" onClick={() => setPulse(v => v + 1)}>刷新报价</button>}</div>
                  <div className="chart-toolbar"><div className="range-pills" role="group" aria-label="历史范围">{['1D', '5D', '1M', '3M', '1Y'].map(r => <button key={r} className={range === r ? 'selected' : ''} aria-pressed={range === r} onClick={() => { setRange(r); if (r === '1D') setShape('area'); }}>{r === '1D' ? '分时' : r}</button>)}</div>
                    <select aria-label="图表类型" value={shape} onChange={e => { setShape(e.target.value); if (e.target.value === 'week') setRange('1Y'); else if (e.target.value === 'candles' && range === '1D') setRange('1M'); }}><option value="area">面积线</option><option value="candles">日 K</option><option value="week">周 K</option></select>
                    {source === 'mock' && <button className={'text-button replay-button ' + (replaying ? 'selected' : '')} onClick={() => setReplaying(v => !v)} aria-pressed={replaying}>{replaying ? 'Ⅱ 暂停回放' : '▷ 模拟回放'}</button>}</div>
                  {chart && shape === 'candles' && <label className="ma-toggle small"><input type="checkbox" checked={movingAverages} onChange={event => setMovingAverages(event.target.checked)} /> MA5 / MA20 <span className="muted">按当前图表日线计算</span></label>}
                  {chartError ? <div className="chart-empty" role="alert"><p>{chartError}</p><button className="text-button" onClick={() => setRetry(v => v + 1)}>重新加载走势</button></div> : chart ? <PriceChart points={chart.points} candles={shape !== 'area'} title={quote.name + '走势'} chartZone={chart.timezone} intraday={range === '1D'} movingAverages={movingAverages && shape === 'candles'} /> : <div className="chart-empty">正在加载走势…</div>}
                  {chart && <div className="chart-source"><span>{chart.source_url ? <a href={chart.source_url} target="_blank" rel="noreferrer">{chart.source} ↗</a> : chart.source} · {chart.as_of.slice(0, 10)}{chart.notice && ' · ' + chart.notice}{chart.stale && ' · 缓存'}</span></div>}
                  <dl className="quote-metrics">{[['今开', money(quote.open)], ['昨收', money(quote.prev_close)], ['最高', money(quote.high)], ['最低', money(quote.low)], ['成交量', compact(quote.volume, quote.volume_unit)], ['成交额', compact(quote.turnover, quote.currency)], ['市盈率', money(quote.pe)], ['总市值', compact(quote.market_cap, quote.currency)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                </> : <div className="empty-state">正在连接行情服务…</div>}
              </section>
              {researchPanel}
            </div>
            <aside className="market-secondary">
              <section className="panel trade-panel" aria-labelledby="trade-title"><div className="section-head"><h2 id="trade-title">模拟委托</h2></div><p className="small muted">{source === 'market' ? '参考公开报价' : '参考合成样例'} · {tradeCurrency} 模拟资金</p>
                <form onSubmit={previewOrder}><div className="trade-side" role="group" aria-label="买卖方向"><button type="button" className={side === 'buy' ? 'selected' : ''} onClick={() => { setSide('buy'); setPreview(null); }}>买入</button><button type="button" className={side === 'sell' ? 'selected' : ''} onClick={() => { setSide('sell'); setPreview(null); }}>卖出</button></div>
                  <label className="field-label" htmlFor="quantity">委托数量<span>整股</span></label><input id="quantity" type="number" min="1" max="100000" step="1" required value={quantity} onChange={e => { setQuantity(e.target.value); setPreview(null); }} />
                  <dl className="trade-summary"><div><dt>参考价格</dt><dd>{tradeCurrency} {priceText(quote?.price)}</dd></div><div><dt>预估金额</dt><dd>{tradeCurrency} {quote && Number(quantity) > 0 ? money(Number(quantity) * quote.price) : '—'}</dd></div><div><dt>可用现金</dt><dd>{tradeCurrency} {money(balance?.cash)}</dd></div><div><dt>当前持仓</dt><dd>{selectedPosition?.quantity || 0} 股</dd></div></dl>
                  <button className="button trade-submit" disabled={!canTrade || tradeBusy || loading}>{tradeBusy ? '处理中…' : '预览' + (side === 'buy' ? '买入' : '卖出') + '委托'}<span aria-hidden="true">↗</span></button>
                </form>
                {quote?.index && <p className="small muted trade-footnote">指数可查询和自选。</p>}
                {quote?.stale && <p className="small muted trade-footnote">当前为缓存报价，刷新成功后可预览。</p>}
                <p className="small muted trade-footnote">教学模型按整数股、零手续费模拟成交。预览报价锁定 120 秒。</p>
              </section>{source === 'market' && <section className="panel"><div className="section-head"><h2>自选快览</h2><button className="text-button" onClick={() => setView('watchlist')}>查看全部</button></div>
                {watchError && <p className="small muted" role="status">{watchError}</p>}
                {watchlist.length ? <ul className="watch-preview">{watchlist.slice(0, 6).map(item => <li key={item.id}><button className="watch-item" onClick={() => choose(item)}><span>{item.name}<small>{item.symbol}</small></span><span>{money(item.price)}<small>{percent(item.change_pct)}</small></span></button></li>)}</ul> : <p className="small muted">在行情页添加要持续关注的标的。</p>}
              </section>}
              <section className="panel balance-panel"><h2>模拟账户</h2><span className="small muted">总资产 · {tradeCurrency}</span><p className="balance-value">{money(balance?.equity)}</p><div className="balance-line"><span>浮动盈亏</span><strong>{signed(balance?.unrealized)}</strong></div><div className="balance-line"><span>已实现盈亏</span><strong>{signed(balance?.realized)}</strong></div><button className="text-button account-link" onClick={portfolioLink}>查看模拟组合 ↗</button></section>
            </aside>
          </div>
        </>}

        {view === 'watchlist' && <section className="panel" aria-label="自选列表">
          <div className="section-head watch-controls">
            <div className="market-pills" role="group" aria-label="自选市场">{Object.entries(marketName).map(([id, name]) => <button key={id} className={watchMarket === id ? 'selected' : ''} aria-pressed={watchMarket === id} onClick={() => setWatchMarket(id)}>{name}</button>)}</div>
            <select aria-label="自选排序" value={watchSort} onChange={event => setWatchSort(event.target.value)}><option value="saved">按添加顺序</option><option value="gainers">涨幅优先</option><option value="losers">跌幅优先</option></select>
          </div>
          {watchError && <p className="small muted" role="status">{watchError}</p>}
          {visibleWatch.length ? <div className="table-scroll"><table><thead><tr>{['标的', '市场', '最新价', '涨跌幅', '操作'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{visibleWatch.map(item => <tr key={item.id}>
            <td><button className="text-button" onClick={() => choose(item)}>{item.name}</button><small>{item.symbol}</small></td>
            <td>{marketName[item.market]}</td><td>{money(item.price)} {item.currency}</td><td>{percent(item.change_pct)}</td>
            <td><button className="text-button" disabled={watchBusy} aria-label={'移除 ' + item.symbol} onClick={() => void toggleWatch(item.id)}>移除</button></td>
          </tr>)}</tbody></table></div> : <p className="empty-state">当前筛选下暂无自选标的。</p>}
        </section>}

        {view === 'portfolio' && <>
          {source === 'market' && <div className="market-pills context-line" role="group" aria-label="模拟账户币种">{['USD', 'CNY', 'HKD'].map(currency => <button key={currency} onClick={() => setWalletCurrency(currency)} className={walletCurrency === currency ? 'selected' : ''} aria-pressed={walletCurrency === currency}>{currency}</button>)}</div>}
          {portfolio?.stale && <p className="notice" role="status">部分持仓使用缓存报价或暂缺估值，请查看每行的报价时间。</p>}
          <section className="panel portfolio-summary">
            <div><span className="small muted">总资产 · {shownCurrency}</span><strong>{money(balance?.equity)}</strong></div>
            <div><span className="small muted">可用现金</span><strong>{money(balance?.cash)}</strong></div>
            <div><span className="small muted">已实现盈亏</span><strong>{signed(balance?.realized)}</strong></div>
            <div><span className="small muted">浮动盈亏</span><strong>{signed(balance?.unrealized)}</strong></div>
          </section>
          <section className="panel"><div className="section-head"><h2>我的持仓</h2><span className="small muted">{portfolio?.valuation}</span></div>
            {visiblePositions.length ? <div className="table-scroll"><table><thead><tr>{['标的', '股数', '成本均价', '现价 / 报价时间', '市值', '浮动盈亏'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{visiblePositions.map(position => <tr key={position.symbol}><td><button className="text-button" onClick={() => choose(position.symbol)}>{position.name}</button><small>{position.symbol}</small></td><td>{position.quantity}</td><td>{priceText(position.average_cost)}</td>
                <td>{priceText(position.price)}{position.quote_as_of && <small>{position.quote_source} · {new Date(position.quote_as_of).toLocaleString('zh-CN')}</small>}</td><td>{money(position.market_value)}</td><td>{signed(position.unrealized)}</td></tr>)}</tbody></table></div>
              : <div className="empty-state"><p>{portfolio ? '当前币种尚无持仓。' : '正在加载持仓…'}</p><button className="button" onClick={() => setView('market')}>查看行情</button></div>}
          </section>
          <section className="panel"><div className="section-head"><h2>模拟成交记录</h2></div>
            {visibleOrders.length ? <div className="table-scroll"><table><thead><tr>{['成交时间', '标的', '方向', '股数', '成交价 / 报价时间', '金额'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{visibleOrders.map(order => <tr key={order.id}><td>{new Date(order.created_at).toLocaleString('zh-CN')}</td><td>{order.symbol}</td><td>{order.side === 'buy' ? '买入' : '卖出'}</td><td>{order.quantity}</td>
                <td>{priceText(order.price)}{order.quote_as_of && <small>{order.quote_source} · {new Date(order.quote_as_of).toLocaleString('zh-CN')}</small>}</td><td>{money(order.total)}</td></tr>)}</tbody></table></div> : <p className="empty-state">尚无该币种的成交记录。</p>}
          </section>
        </>}
        {view === 'research' && <>
          <p className="context-line">当前标的 · {quote?.name || symbol}　<span className="muted">通过顶部搜索切换研究对象</span></p>
          {source === 'market' && <section className="panel" aria-labelledby="observations-title">
            <div className="section-head"><h2 id="observations-title">行情观察</h2></div>
            {metricsError ? <p role="alert">{metricsError} <button className="text-button" onClick={() => setRetry(n => n + 1)}>重试</button></p>
              : metrics?.symbol === symbol ? <>
                <dl className="quote-metrics">{[
                  ['最新日线收盘', priceText(metrics.latest_close)], ['近 5 个交易日涨跌幅', percent(metrics.return_5d)],
                  ['MA5', priceText(metrics.ma5)], ['MA20', priceText(metrics.ma20)],
                ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                <p className="small muted">基于 {metrics.daily_observations} 个不复权日线观测值 · 截至 {metrics.as_of.slice(0, 10)}{metrics.stale && ' · 缓存'} · <a href={metrics.source_url} target="_blank" rel="noreferrer">{metrics.source} ↗</a></p>
                <p className="small muted">查阅最新业绩、股息与风险披露时，可结合下方的来源和日期核对事件与价格变化。</p>
              </> : <p className="small muted">正在计算日线指标…</p>}
          </section>}
          {researchPanel}
        </>}
        {view === 'community' && <section className="panel discussion-panel"><div className="section-head"><h2>{quote?.name || symbol} · 讨论</h2><span className="small-label">同学交流</span></div><p className="muted small">用证据交流观点，标注模拟数据与情境假设。</p>
          <form className="discussion-form" onSubmit={post}>
            <label htmlFor="thread-draft">分享你的观察</label>
            <textarea id="thread-draft" required maxLength={1000} rows={3} placeholder="这份行情或资讯中，哪些证据值得继续核查？" value={draft} onChange={e => setDraft(e.target.value)} />
            {source === 'market' && <label className="thread-citation-select">引用资讯或公告
              <select aria-label="引用资讯或公告" value={selectedArticle} onChange={event => setSelectedArticle(event.target.value)}>
                <option value="">无需引用</option>
                {articles.map(article => <option key={article.id} value={article.id}>{article.source} · {article.title}</option>)}
              </select>
            </label>}
            <button className="button" disabled={!ready || posting || !draft.trim()}>{posting ? '发布中…' : '发布讨论'}</button>
          </form>
          {discussionError && <p role="alert">{discussionError}</p>}
          {!threads.length && <p className="empty-state">暂无讨论。成为第一个分享观察的人。</p>}
          {threads.map(thread => <Discussion key={thread.id} thread={thread} onUpdate={loadThreads} onNotice={setNotice} />)}
        </section>}
        {view === 'coverage' && <section className="panel">
          <div className="section-head"><h2>市场覆盖与数据来源</h2><button className="text-button" onClick={() => setRetry(n => n + 1)}>重新检查</button></div>
          <div className="table-scroll"><table><thead><tr>{['市场', '可检索', '报价 / 历史', '交易', '资讯来源'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{coverage?.items.map(item => <tr key={item.market}><td>{marketName[item.market]}</td><td>{item.searchable ?? '按标的查询'}</td><td>{item.quote} / {item.history}</td><td>{item.trading}</td><td>{item.external}</td></tr>)}</tbody></table></div>
          {source === 'market' && <div className="source-details">
            <h3>证券目录与报价抽样</h3>
            <p className="small muted">目录数量采用各源定义。报价抽样分母为下表列出的标的数。</p>
            {coverageError ? <p role="alert">{coverageError}</p> : coverageChecks ? <>
              <p className="small muted">检查时间 · {new Date(coverageChecks.as_of).toLocaleString('zh-CN')}</p>
              <div className="table-scroll"><table><thead><tr>{['市场', '目录数量与口径', '抽样报价', '标的与源时间'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
                <tbody>{coverageChecks.items.map(item => <tr key={item.market}>
                  <td>{marketName[item.market]}</td>
                  <td>{item.directory ? <><strong>{item.directory.count.toLocaleString('zh-CN')}</strong> · <a href={item.directory.url} target="_blank" rel="noreferrer">{item.directory.source} ↗</a><small>{item.directory.scope}{item.directory.stale && ' · 缓存'}{item.directory.published && ' · ' + item.directory.published}</small></> : '目录暂不可用'}</td>
                  <td>{item.samples.filter(sample => sample.available).length} / {item.samples.length}</td>
                  <td>{item.samples.map(sample => <small key={sample.symbol}>{sample.symbol} · {sample.as_of ? new Date(sample.as_of).toLocaleString('zh-CN') : '报价暂不可用'}{sample.stale && ' · 缓存'}</small>)}</td>
                </tr>)}</tbody></table></div>
            </> : <p className="small muted" role="status">正在检查目录与样本报价…</p>}
          </div>}
        </section>}

        <footer><span>澄明 · Market Workbench</span><span>课程项目 · 模拟交易与研究演示</span><a href="/report.pdf" target="_blank" rel="noreferrer">一页课程报告 ↗</a><a href="https://github.com/1111ywy/market-workbench-course-20261128" target="_blank" rel="noreferrer">代码仓库 ↗</a><a href="/api/v1/health" target="_blank" rel="noreferrer">服务状态 ↗</a></footer>
      </main>
    </div>
    {preview && <div className="modal-backdrop"><section className="order-modal panel" role="dialog" aria-modal="true" aria-labelledby="preview-title"><h2 id="preview-title">确认模拟{preview.side === 'buy' ? '买入' : '卖出'}</h2><dl className="trade-summary"><div><dt>标的</dt><dd>{preview.symbol}</dd></div><div><dt>数量</dt><dd>{preview.quantity} 股</dd></div><div><dt>锁定价格</dt><dd>{preview.currency} {priceText(preview.price)}</dd></div><div><dt>总金额</dt><dd>{preview.currency} {money(preview.total)}</dd></div></dl>
      {preview.quote_as_of && <p className="small muted">{preview.quote_source} · 行情时间 {new Date(preview.quote_as_of).toLocaleString('zh-CN')}</p>}
      <p className="small muted">确认后更新模拟账户。</p><div className="modal-actions"><button className="button secondary" disabled={tradeBusy} onClick={() => setPreview(null)}>取消</button><button className="button" autoFocus disabled={tradeBusy} onClick={() => void confirmOrder()}>{tradeBusy ? '提交中…' : '确认成交'}</button></div></section></div>}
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
  return <article className="discussion"><div className="article-meta"><span>{thread.author} {thread.mine ? '· 我' : ''}</span><time>{new Date(thread.created_at).toLocaleString('zh-CN')}</time></div><p className="thread-body">{thread.body}</p>
    {thread.citation && <p className="small thread-citation">{thread.citation.source} · {new Date(thread.citation.published_at).toLocaleDateString('zh-CN')} · <a href={thread.citation.url} target="_blank" rel="noreferrer">{thread.citation.title} ↗</a></p>}
    {thread.comments.map((comment, index) => <p key={index} className="comment"><strong>{comment.author}</strong> {comment.body}</p>)}<form onSubmit={respond} className="reply-form"><input aria-label={'回复讨论 ' + thread.id} maxLength={500} placeholder="回复这条讨论…" value={reply} onChange={e => setReply(e.target.value)} required /><button className="text-button" disabled={busy || !reply.trim()}>回复</button><button type="button" className="text-button" onClick={() => { void api('/threads/' + thread.id + '/report', { method: 'POST' }).then(() => onNotice('举报已记录，待维护者处理。')).catch(e => onNotice(message(e))); }}>举报</button></form></article>;
}
