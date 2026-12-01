import { useCallback, useEffect, useRef, useState } from 'react';
import type { Coverage, CoverageChecks, History, Instrument, MarketRow, Order, Portfolio, Preview, Quote } from './api';
import { api, compact, marketName, message, money, percent, priceText, signed } from './api';
import PriceChart from './PriceChart';
import LightField from './LightField';

const labels: Record<string, string> = {
  market: 'A 股看板', watchlist: '自选股', external: '场外信息', features: '特征分析',
  insights: '综合研判', portfolio: '模拟账户', coverage: '数据来源',
};
const primaryNavigation = ['market', 'watchlist', 'external', 'features', 'insights'];
const utilityNavigation = ['portfolio', 'coverage'];
const featured: MarketRow[] = [
  { id: 'SSE:600519', symbol: 'SH600519', name: '贵州茅台', exchange: 'SSE', market: 'CN', currency: 'CNY', english: '' },
  { id: 'SSE:600036', symbol: 'SH600036', name: '招商银行', exchange: 'SSE', market: 'CN', currency: 'CNY', english: '' },
  { id: 'SZSE:300750', symbol: 'SZ300750', name: '宁德时代', exchange: 'SZSE', market: 'CN', currency: 'CNY', english: '' },
  { id: 'SZSE:000001', symbol: 'SZ000001', name: '平安银行', exchange: 'SZSE', market: 'CN', currency: 'CNY', english: '' },
];

function ModulePlaceholder({
  title, phase, description, fields,
}: {
  title: string;
  phase: string;
  description: string;
  fields: string[];
}) {
  return <section className="panel module-placeholder" aria-labelledby="module-title">
    <div className="section-head">
      <div><h2 id="module-title">{title}</h2><p className="small muted">{phase}</p></div>
      <span className="module-status">待接入</span>
    </div>
    <p className="module-description">{description}</p>
    <div className="module-fields">{fields.map(field => <div className="module-field" key={field}>
      <span>{field}</span><span className="small muted">待接入</span>
    </div>)}</div>
  </section>;
}

export default function App() {
  const [view, setView] = useState('market');
  const market = 'CN';
  const [symbol, setSymbol] = useState('SSE:600519');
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
  const [watchMarket, setWatchMarket] = useState('CN');
  const [watchSort, setWatchSort] = useState('saved');
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [accountError, setAccountError] = useState('');
  const [accountUpdate, setAccountUpdate] = useState(0);
  const [walletCurrency, setWalletCurrency] = useState('CNY');
  const [orders, setOrders] = useState<Order[]>([]);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [coverageChecks, setCoverageChecks] = useState<CoverageChecks | null>(null);
  const [coverageError, setCoverageError] = useState('');
  const [side, setSide] = useState('buy');
  const [quantity, setQuantity] = useState('1');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tradeBusy, setTradeBusy] = useState(false);
  const tradeLock = useRef(false);
  const idempotencyKey = useRef('');
  const [notice, setNotice] = useState('');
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
    setPreview(null);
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
    setInput(''); setSearchOpen(false); setOffset(0); setReplaying(false); setNotice('');
    setView('market');
    window.scrollTo({ top: 0 });
  }

  function changeSource(next: 'market' | 'mock') {
    submittedSearch.current?.abort();
    setSource(next); setReplaying(false); setOffset(0); setSearchOpen(false);
    setInput(''); setWatchlist([]); setPreview(null); setNotice('');
    setPortfolio(null); setOrders([]); setWalletCurrency(next === 'mock' ? 'USD' : 'CNY');
    if (next === 'mock' && !symbol.startsWith('NASDAQ:')) setSymbol('NASDAQ:AAPL');
  }

  async function search(event: React.FormEvent) {
    event.preventDefault();
    if (!input.trim()) { setNotice('请输入 A 股代码或名称，例如 600519、贵州茅台。'); return; }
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

  const watched = watchlist.some(item => item.id === symbol);
  const selectedPosition = portfolio?.positions.find(p => p.symbol === symbol);
  const tradeCurrency = source === 'market' ? quote?.currency ?? 'CNY' : 'USD';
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
  const aShareOverview = overview?.items.filter(item => item.market === 'CN');
  const aShareOverviewItems = aShareOverview?.length ? aShareOverview : featured;
  const quoteTime = quote?.timezone ? new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium', timeStyle: 'medium', timeZone: quote.timezone,
  }).format(new Date(quote.as_of)) : '';
  const portfolioLink = () => {
    setWalletCurrency(tradeCurrency);
    setView('portfolio');
    window.scrollTo({ top: 0 });
  };

  return <div className="app-shell">
    <LightField />
    <a className="skip-link" href="#main">跳到主内容</a>
    <aside className="sidebar">
      <a className="brand" href="#market" onClick={() => setView('market')}><span className="brand-mark" aria-hidden="true">c.</span><span>澄明<span className="brand-sub">A-SHARE ANALYSIS</span></span></a>
      <div className="sidebar-section">A 股分析</div>
      <nav aria-label="主导航">{primaryNavigation.map(id =>
        <button key={id} className={'nav-item ' + (view === id ? 'active' : '')} onClick={() => { setView(id); window.scrollTo({ top: 0 }); }}>
          <span className="nav-glyph" aria-hidden="true">{{ market: '◷', watchlist: '☆', external: '≋', features: '▤', insights: '◎' }[id]}</span>{labels[id]}
        </button>)}</nav>
      <div className="sidebar-section watch-heading"><span>我的自选</span><span>{watchlist.length.toString().padStart(2, '0')}</span></div>
      <div className="sidebar-watchlist">{watchlist.length ? watchlist.slice(0, 6).map(item => <button className="watch-item" key={item.id} onClick={() => choose(item)}><span>{item.symbol}<small>{item.name}</small></span><span>{percent(item.change_pct)}</span></button>) : <p className="small muted">在标的详情中添加自选。</p>}</div>
      <div className="sidebar-section">辅助功能</div>
      <nav aria-label="辅助功能">{utilityNavigation.map(id =>
        <button key={id} className={'nav-item ' + (view === id ? 'active' : '')} onClick={() => { setView(id); window.scrollTo({ top: 0 }); }}>
          <span className="nav-glyph" aria-hidden="true">{{ portfolio: '▱', coverage: '⌕' }[id]}</span>{labels[id]}
        </button>)}</nav>
      <div className="sidebar-bottom"><span className="status-dot" />课程框架<p className="small muted">后续模块按阶段接入</p><a href="/docs" target="_blank" rel="noreferrer" className="small">API 文档 ↗</a></div>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb">工作空间 <span>/</span> <strong>{labels[view]}</strong></div>
        <form className="search-form" onSubmit={search} role="search">
          <span aria-hidden="true" className="search-icon">⌕</span>
          <input aria-label="搜索 A 股代码或名称" aria-autocomplete="list" aria-controls="search-results" aria-expanded={searchOpen} aria-activedescendant={activeSuggestion >= 0 ? 'suggestion-' + activeSuggestion : undefined}
            value={input} placeholder="搜索 A 股代码或名称" onChange={e => { setInput(e.target.value); setSearchOpen(true); }}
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
        <div className="page-heading"><div><h1>{labels[view]}</h1>{view === 'market' && <p className="muted">A 股行情与自选标的概览，后续分析模块按课程阶段接入</p>}</div>
          <label className="data-status"><span className="status-dot" /><span className="sr-only">数据模式</span><select aria-label="数据模式" value={source} onChange={event => changeSource(event.target.value === 'mock' ? 'mock' : 'market')}><option value="market">公开行情</option><option value="mock">模拟演练</option></select><small>{source === 'market' ? '每 30 秒更新报价 · 可能延迟' : '合成样例 · 含模拟委托'}</small></label>
        </div>
        {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="关闭提示" className="text-button" onClick={() => setNotice('')}>×</button>{!ready && <button className="text-button" onClick={() => void loadSession()}>重新连接</button>}</div>}
        {accountError && (view === 'market' || view === 'portfolio') && <div className="notice" role="alert">{accountError}<button className="text-button" onClick={() => setAccountUpdate(n => n + 1)}>重试账户</button></div>}

        {view === 'market' && <>
          {source === 'market' && <div className="market-strip">{aShareOverviewItems.map(item => <button className={'ticker ' + (symbol === item.id ? 'current' : '')} key={item.id} onClick={() => choose(item)}><span className="small muted">{item.name} · {item.exchange}</span><strong>{item.symbol}</strong><span className="ticker-change">{money(item.price)} <span>{overview?.stale ? '缓存 · ' : ''}{percent(item.change_pct)}</span></span></button>)}</div>}
          <div className="market-layout">
            <div className="market-primary">
              <section className="panel quote-panel" aria-labelledby="quote-title" aria-busy={loading}>
                <div className="quote-top"><span className="small-label">A 股行情</span><button className={'watch-toggle ' + (watched ? 'selected' : '')} disabled={!ready || watchBusy || !quote || loading} onClick={() => void toggleWatch()} aria-pressed={watched}>{watched ? '★ 已加入自选' : '☆ 添加自选'}</button></div>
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
        {view === 'external' && <ModulePlaceholder title="场外信息" phase="第二阶段" description="预留新闻与公司公告展示区域，后续按股票和发布时间组织信息。" fields={['新闻标题与来源', '公司公告与原文链接', '发布时间', '关联证券']} />}
        {view === 'features' && <ModulePlaceholder title="特征分析" phase="第三阶段" description="预留量化特征与时序计算展示区域，相关指标和计算口径按课程阶段接入。" fields={['历史收益与波动', '均线与趋势指标', '成交量与成交额特征', '计算区间与数据时间']} />}
        {view === 'insights' && <ModulePlaceholder title="综合研判" phase="第四阶段" description="预留场内外信息对齐和模型研判展示区域。当前不生成预测方向、评分或结论。" fields={['场内行情摘要', '场外信息摘要', '时间对齐状态', '模型研判结果']} />}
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

        <footer><span>澄明 · A 股分析工作台</span><a href="/report.pdf" target="_blank" rel="noreferrer">一页课程报告 ↗</a><a href="https://github.com/1111ywy/market-workbench-course-20261128" target="_blank" rel="noreferrer">代码仓库 ↗</a><a href="/api/v1/health" target="_blank" rel="noreferrer">服务状态 ↗</a></footer>
      </main>
    </div>
    {preview && <div className="modal-backdrop"><section className="order-modal panel" role="dialog" aria-modal="true" aria-labelledby="preview-title"><h2 id="preview-title">确认模拟{preview.side === 'buy' ? '买入' : '卖出'}</h2><dl className="trade-summary"><div><dt>标的</dt><dd>{preview.symbol}</dd></div><div><dt>数量</dt><dd>{preview.quantity} 股</dd></div><div><dt>锁定价格</dt><dd>{preview.currency} {priceText(preview.price)}</dd></div><div><dt>总金额</dt><dd>{preview.currency} {money(preview.total)}</dd></div></dl>
      {preview.quote_as_of && <p className="small muted">{preview.quote_source} · 行情时间 {new Date(preview.quote_as_of).toLocaleString('zh-CN')}</p>}
      <p className="small muted">确认后更新模拟账户。</p><div className="modal-actions"><button className="button secondary" disabled={tradeBusy} onClick={() => setPreview(null)}>取消</button><button className="button" autoFocus disabled={tradeBusy} onClick={() => void confirmOrder()}>{tradeBusy ? '提交中…' : '确认成交'}</button></div></section></div>}
  </div>;
}
