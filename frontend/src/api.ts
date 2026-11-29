export type Instrument = {
  id: string;
  symbol: string;
  name: string;
  english: string;
  market: string;
  exchange: string;
  currency: string;
  index?: boolean;
  ticker?: string;
};
export type Quote = Instrument & {
  price: number;
  change: number | null;
  change_pct: number | null;
  prev_close: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  turnover: number | null;
  pe: number | null;
  market_cap: number | null;
  as_of: string;
  notice: string;
  source: string;
  source_url?: string;
  timezone?: string;
  volume_unit?: string;
  stale?: boolean;
  data_mode: 'mock' | 'market';
};
export type MarketRow = Instrument & Partial<Pick<Quote, 'price' | 'change_pct' | 'as_of' | 'stale'>>;
export type Point = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type History = { points: Point[]; source: string; as_of: string; notice?: string; source_url?: string; timezone?: string; stale?: boolean };
export type Portfolio = {
  cash?: number; equity?: number; realized?: number; unrealized?: number;
  balances?: Balance[];
  valuation: string;
  stale?: boolean;
  positions: { symbol: string; name: string; quantity: number; average_cost: number; currency?: string; price: number | null; market_value: number | null; unrealized: number | null; quote_as_of?: string; quote_source?: string }[];
};
export type Balance = { currency: string; cash: number; equity: number | null; realized: number; unrealized: number | null };
export type Order = { id: string; symbol: string; side: string; quantity: number; price: number; total: number; created_at: string; currency: string; quote_as_of?: string; quote_source?: string };
export type Preview = { preview_id: string; symbol: string; side: string; quantity: number; price: number; total: number; expires_at: number; currency: string; quote_as_of?: string; quote_source?: string };
export type Article = { id: string; title: string; body: string; source: string; source_url: string; source_label: string; published_at: string; kind?: 'news' | 'filing'; topic?: string };
export type Insight = { method: string; risk: string; items: { news_id: string; label: string; evidence: string; matched_terms: string[]; source_url: string; action: string }[] };
export type Thread = { id: number; author: string; body: string; created_at: string; mine: boolean; citation: { title: string; url: string; source: string; published_at: string } | null; comments: { body: string; author: string; created_at: string }[] };
export type Coverage = { scope: string; items: { market: string; searchable: number | null; quote: string; history: string; realtime: string; trading: string; external: string }[] };
export type CoverageChecks = { as_of: string; items: { market: string; directory: { count: number; source: string; url: string; scope: string; checked_at: string; published?: string; stale: boolean } | null; samples: { symbol: string; available: boolean; as_of: string | null; stale: boolean }[] }[] };
export type ResearchMetrics = { symbol: string; source: string; source_url: string; as_of: string; stale: boolean; daily_observations: number; latest_close: number; ma5?: number; ma20?: number; return_5d: number | null };

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const aborter = new AbortController();
  const timeout = setTimeout(() => aborter.abort(), 15000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, aborter.signal])
    : aborter.signal;
  try {
    const response = await fetch('/api/v1' + path, {
      ...options, signal, credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message || '请求失败，请稍后重试。');
    return body as T;
  } catch (error) {
    if (aborter.signal.aborted) throw new Error('请求超时，请检查服务并重试。');
    if (error instanceof TypeError) throw new Error('服务暂时不可达，请检查网络后重试。');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

const moneyFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n: number | null | undefined) => n == null ? '—' : moneyFormat.format(n);
const priceFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
export const priceText = (n: number | null | undefined) => n == null ? '—' : priceFormat.format(n);
export const signed = (n: number | null | undefined) => n == null ? '—' : (n > 0 ? '+' : '') + money(n);
export const percent = (n: number | null | undefined) => n == null ? '—' : signed(n) + '%';
export const compact = (n: number | null, unit = '') => n == null ? '—' : new Intl.NumberFormat('zh-CN', { notation: 'compact' }).format(n) + (unit ? ' ' + unit : '');
export const message = (e: unknown) => e instanceof Error ? e.message : '操作未完成，请重试。';
export const marketName: Record<string, string> = { ALL: '全部市场', US: '美股', CN: 'A 股', HK: '港股' };
