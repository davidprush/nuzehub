/**
 * Market data sources: provider catalogue, symbol mapping, request builders, payload parsers and the
 * fallback chain. Pure (no fetch, no Node APIs) so it runs in unit tests and on either side; the server
 * wires real fetches in market-fetch.ts. API keys only ever pass through `buildRequest` and are never
 * put into error messages.
 */

export type MarketSourceId = "yahoo" | "nasdaq" | "stooq" | "coingecko" | "alphavantage" | "finnhub" | "twelvedata" | "polygon";
export type MarketRange = "5d" | "1mo" | "6mo";
export type MarketSourcePref = { id: MarketSourceId; enabled: boolean };

export type MarketSourceInfo = {
  id: MarketSourceId;
  label: string;
  needsKey: boolean;
  /** What the source can serve, shown in Settings. */
  covers: string;
  /** Sample symbol used by the Test button. */
  sample: string;
  /** Link where the user gets a key. */
  keyUrl?: string;
};

export const MARKET_SOURCES: MarketSourceInfo[] = [
  { id: "yahoo", label: "Yahoo Finance", needsKey: false, covers: "Stocks, ETFs, indices, futures, FX, crypto", sample: "AAPL" },
  { id: "nasdaq", label: "Nasdaq", needsKey: false, covers: "US stocks and ETFs, Nasdaq indices (^IXIC, ^NDX)", sample: "AAPL" },
  { id: "stooq", label: "Stooq", needsKey: false, covers: "Stocks (US, UK, DE, JP, HK), major indices, futures, FX; daily CSV", sample: "AAPL" },
  { id: "coingecko", label: "CoinGecko", needsKey: false, covers: "Crypto pairs such as BTC-USD, ETH-EUR", sample: "BTC-USD" },
  { id: "alphavantage", label: "Alpha Vantage", needsKey: true, covers: "Stocks (daily), FX", sample: "IBM", keyUrl: "https://www.alphavantage.co/support/#api-key" },
  { id: "finnhub", label: "Finnhub", needsKey: true, covers: "US stocks (quote only, no chart history)", sample: "AAPL", keyUrl: "https://finnhub.io/register" },
  { id: "twelvedata", label: "Twelve Data", needsKey: true, covers: "US stocks, FX, crypto", sample: "AAPL", keyUrl: "https://twelvedata.com/pricing" },
  { id: "polygon", label: "Polygon", needsKey: true, covers: "US stocks, FX, crypto (indices on paid plans)", sample: "AAPL", keyUrl: "https://polygon.io/dashboard/signup" },
];

export const MARKET_SOURCE_IDS = MARKET_SOURCES.map((item) => item.id);

export function sourceLabel(id: string | null | undefined): string {
  return MARKET_SOURCES.find((item) => item.id === id)?.label ?? (id || "");
}

/** Default chain: the no-key sources on, key-based ones off until a key is saved. */
export const DEFAULT_MARKET_SOURCES: MarketSourcePref[] = MARKET_SOURCES.map((item) => ({ id: item.id, enabled: !item.needsKey }));

/** Safe read of stored prefs: unknown ids dropped, duplicates removed, new providers appended (off if they need a key). */
export function marketSourcesOrDefault(raw: unknown): MarketSourcePref[] {
  if (!Array.isArray(raw)) return DEFAULT_MARKET_SOURCES.map((item) => ({ ...item }));
  const seen = new Set<string>();
  const out: MarketSourcePref[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const id = (row as { id?: unknown }).id;
    if (typeof id !== "string" || !MARKET_SOURCE_IDS.includes(id as MarketSourceId) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id: id as MarketSourceId, enabled: (row as { enabled?: unknown }).enabled !== false });
  }
  for (const item of DEFAULT_MARKET_SOURCES) if (!seen.has(item.id)) out.push({ ...item });
  return out;
}

export function enabledChain(prefs: MarketSourcePref[] | undefined): MarketSourceId[] {
  const list = marketSourcesOrDefault(prefs).filter((item) => item.enabled).map((item) => item.id);
  return list.length ? list : ["yahoo"];
}

// ---------------------------------------------------------------------------------------------
// Normalised data

export type MarketPoint = { t: number; close: number };

export type NormalQuote = {
  symbol: string;
  currency: string;
  price: number;
  change: number;
  changePct: number;
  volume: number | null;
  points: MarketPoint[];
  priceHint: number;
  name: string | null;
  kind: string | null;
  exchange: string | null;
  /** True when the source gave a price but no usable history. */
  partial?: boolean;
};

export type SourceErrorKind = "rate-limit" | "auth" | "not-found" | "empty" | "malformed" | "blocked" | "http" | "timeout" | "unsupported" | "no-key";

export class SourceError extends Error {
  kind: SourceErrorKind;
  constructor(kind: SourceErrorKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = "SourceError";
  }
}

const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** "$1,234.50", "26,549.85", "-0.94%", "N/A" -> number | null */
export function num(value: unknown): number | null {
  if (isNum(value)) return value;
  if (typeof value !== "string") return null;
  const clean = value.replace(/[$,%\s]/g, "").replace(/^\+/, "");
  if (!clean || clean === "N/A" || clean === "--" || clean === "-") return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

const RANGE_DAYS: Record<MarketRange, number> = { "5d": 7, "1mo": 31, "6mo": 183 };

export function rangeDays(range: MarketRange): number {
  return RANGE_DAYS[range];
}

/** Sorted, de-duplicated points inside the range window (relative to the newest point). */
export function cleanPoints(points: MarketPoint[], range: MarketRange): MarketPoint[] {
  const valid = points.filter((p) => isNum(p.t) && isNum(p.close) && p.close > 0).sort((a, b) => a.t - b.t);
  const out: MarketPoint[] = [];
  for (const p of valid) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.t - p.t) < 3_600_000) out[out.length - 1] = p;
    else out.push(p);
  }
  const newest = out[out.length - 1]?.t;
  if (newest == null) return out;
  const from = newest - RANGE_DAYS[range] * 86_400_000;
  return out.filter((p) => p.t >= from);
}

function priceHintFor(price: number): number {
  if (price >= 1000) return 2;
  if (price >= 1) return 2;
  if (price >= 0.01) return 4;
  return 6;
}

/** Fill change, changePct and priceHint from whatever the source gave; reject nonsense. */
export function finishQuote(input: {
  symbol: string;
  currency?: string | null;
  price?: number | null;
  change?: number | null;
  changePct?: number | null;
  previousClose?: number | null;
  volume?: number | null;
  points: MarketPoint[];
  range: MarketRange;
  priceHint?: number | null;
  name?: string | null;
  kind?: string | null;
  exchange?: string | null;
}): NormalQuote {
  const points = cleanPoints(input.points, input.range);
  const last = points[points.length - 1];
  const prevPoint = points[points.length - 2];
  const price = isNum(input.price) && input.price > 0 ? input.price : last?.close;
  if (!isNum(price) || price <= 0) throw new SourceError("empty", `${input.symbol}: no price in the response`);
  const prev = isNum(input.previousClose) && input.previousClose > 0 ? input.previousClose : prevPoint?.close;
  const change = isNum(input.change) ? input.change : isNum(prev) ? price - prev : 0;
  const base = isNum(prev) && prev ? prev : price - change;
  const changePct = isNum(input.changePct) ? input.changePct : base ? (change / base) * 100 : 0;
  return {
    symbol: input.symbol,
    currency: (input.currency || "USD").toUpperCase(),
    price,
    change,
    changePct,
    volume: isNum(input.volume) ? input.volume : null,
    points,
    priceHint: isNum(input.priceHint) ? input.priceHint : priceHintFor(price),
    name: input.name ?? null,
    kind: input.kind ?? null,
    exchange: input.exchange ?? null,
    partial: points.length < 2 ? true : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Symbols

export type SymbolClass =
  | { cls: "index"; symbol: string }
  | { cls: "future"; symbol: string; root: string }
  | { cls: "fx"; symbol: string; base: string; quote: string }
  | { cls: "crypto"; symbol: string; base: string; quote: string }
  | { cls: "equity"; symbol: string; ticker: string; suffix: string | null };

const CRYPTO_QUOTES = ["USD", "EUR", "GBP", "JPY", "CAD", "AUD", "CHF", "USDT", "BTC", "ETH"];

/** Classify a Yahoo-style symbol (the desk's canonical form). */
export function classifySymbol(raw: string): SymbolClass {
  const symbol = raw.trim().toUpperCase();
  if (symbol.startsWith("^")) return { cls: "index", symbol };
  if (symbol.endsWith("=F")) return { cls: "future", symbol, root: symbol.slice(0, -2) };
  if (symbol.endsWith("=X")) {
    const body = symbol.slice(0, -2);
    if (body.length === 6) return { cls: "fx", symbol, base: body.slice(0, 3), quote: body.slice(3) };
    if (body.length === 3) return { cls: "fx", symbol, base: "USD", quote: body };
  }
  const dash = symbol.match(/^([A-Z0-9]{2,10})-([A-Z]{3,4})$/);
  if (dash && CRYPTO_QUOTES.includes(dash[2]!)) return { cls: "crypto", symbol, base: dash[1]!, quote: dash[2]! };
  const dot = symbol.match(/^([A-Z0-9-]+)\.([A-Z]{1,3})$/);
  if (dot) return { cls: "equity", symbol, ticker: dot[1]!, suffix: dot[2]! };
  return { cls: "equity", symbol, ticker: symbol, suffix: null };
}

const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", XRP: "ripple", ADA: "cardano", DOGE: "dogecoin", BNB: "binancecoin",
  LTC: "litecoin", DOT: "polkadot", AVAX: "avalanche-2", LINK: "chainlink", TRX: "tron", SHIB: "shiba-inu", XLM: "stellar",
  BCH: "bitcoin-cash", USDT: "tether", USDC: "usd-coin", TON: "the-open-network", ATOM: "cosmos", UNI: "uniswap",
};
const COINGECKO_VS = ["USD", "EUR", "GBP", "JPY", "CAD", "AUD", "CHF", "BTC", "ETH"];

const STOOQ_INDEX: Record<string, string> = { "^GSPC": "^spx", "^DJI": "^dji", "^IXIC": "^ndq", "^NDX": "^ndx", "^FTSE": "^ftm", "^GDAXI": "^dax", "^N225": "^nkx", "^HSI": "^hsi" };
const STOOQ_SUFFIX: Record<string, string> = { L: "uk", DE: "de", F: "de", T: "jp", HK: "hk" };
const NASDAQ_INDEX: Record<string, string> = { "^IXIC": "COMP", "^NDX": "NDX" };
const POLYGON_INDEX: Record<string, string> = { "^GSPC": "I:SPX", "^DJI": "I:DJI", "^IXIC": "I:COMP", "^NDX": "I:NDX", "^RUT": "I:RUT", "^VIX": "I:VIX" };
const AV_SUFFIX: Record<string, string> = { L: "LON", TO: "TRT", DE: "DEX" };

export type Mapped = { id: MarketSourceId; code: string; cls: SymbolClass["cls"]; currency: string | null; extra?: Record<string, string> };

/** The provider's own code for a desk symbol, or null when the provider cannot serve it. */
export function mapSymbol(id: MarketSourceId, symbol: string): Mapped | null {
  const c = classifySymbol(symbol);
  switch (id) {
    case "yahoo":
      return { id, code: c.symbol, cls: c.cls, currency: null };
    case "nasdaq":
      if (c.cls === "index") return NASDAQ_INDEX[c.symbol] ? { id, code: NASDAQ_INDEX[c.symbol]!, cls: c.cls, currency: "USD", extra: { assetclass: "index" } } : null;
      if (c.cls === "equity" && !c.suffix) return { id, code: c.ticker.replace(/-/g, "."), cls: c.cls, currency: "USD", extra: { assetclass: "stocks" } };
      return null;
    case "stooq":
      if (c.cls === "index") return STOOQ_INDEX[c.symbol] ? { id, code: STOOQ_INDEX[c.symbol]!, cls: c.cls, currency: null } : null;
      if (c.cls === "future") return { id, code: `${c.root.toLowerCase()}.f`, cls: c.cls, currency: "USD" };
      if (c.cls === "fx") return { id, code: `${c.base}${c.quote}`.toLowerCase(), cls: c.cls, currency: c.quote };
      if (c.cls === "equity") {
        if (!c.suffix) return { id, code: `${c.ticker.toLowerCase().replace(/\./g, "-")}.us`, cls: c.cls, currency: "USD" };
        const market = STOOQ_SUFFIX[c.suffix];
        const currency = market === "uk" ? "GBX" : market === "de" ? "EUR" : market === "jp" ? "JPY" : market === "hk" ? "HKD" : null;
        return market ? { id, code: `${c.ticker.toLowerCase()}.${market}`, cls: c.cls, currency } : null;
      }
      return null;
    case "coingecko": {
      if (c.cls !== "crypto") return null;
      const coin = COINGECKO_IDS[c.base];
      const vs = c.quote === "USDT" ? null : c.quote;
      if (!coin || !vs || !COINGECKO_VS.includes(vs)) return null;
      return { id, code: coin, cls: c.cls, currency: vs, extra: { vs: vs.toLowerCase() } };
    }
    case "alphavantage":
      if (c.cls === "fx") return { id, code: `${c.base}${c.quote}`, cls: c.cls, currency: c.quote, extra: { from: c.base, to: c.quote } };
      if (c.cls === "equity") {
        if (!c.suffix) return { id, code: c.ticker, cls: c.cls, currency: "USD" };
        return AV_SUFFIX[c.suffix] ? { id, code: `${c.ticker}.${AV_SUFFIX[c.suffix]}`, cls: c.cls, currency: null } : null;
      }
      return null;
    case "finnhub":
      return c.cls === "equity" && !c.suffix ? { id, code: c.ticker, cls: c.cls, currency: "USD" } : null;
    case "twelvedata":
      if (c.cls === "equity" && !c.suffix) return { id, code: c.ticker, cls: c.cls, currency: null };
      if (c.cls === "fx") return { id, code: `${c.base}/${c.quote}`, cls: c.cls, currency: c.quote };
      if (c.cls === "crypto") return { id, code: `${c.base}/${c.quote}`, cls: c.cls, currency: c.quote };
      return null;
    case "polygon":
      if (c.cls === "equity" && !c.suffix) return { id, code: c.ticker, cls: c.cls, currency: "USD" };
      if (c.cls === "crypto") return { id, code: `X:${c.base}${c.quote}`, cls: c.cls, currency: c.quote };
      if (c.cls === "fx") return { id, code: `C:${c.base}${c.quote}`, cls: c.cls, currency: c.quote };
      if (c.cls === "index") return POLYGON_INDEX[c.symbol] ? { id, code: POLYGON_INDEX[c.symbol]!, cls: c.cls, currency: "USD" } : null;
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Requests

export type SourceRequest = { url: string; headers: Record<string, string> };

const JSON_HEADERS = { Accept: "application/json", "User-Agent": "Mozilla/5.0" };

function ymd(date: Date, sep = "-"): string {
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, "0"), String(date.getUTCDate()).padStart(2, "0")].join(sep);
}

/** One or more requests that together answer one symbol. `key` is only used for key-based providers. */
export function buildRequests(mapped: Mapped, range: MarketRange, key: string | null, now = Date.now()): SourceRequest[] {
  const enc = encodeURIComponent;
  const to = new Date(now);
  const from = new Date(now - (RANGE_DAYS[range] + 4) * 86_400_000);
  const needKey = () => {
    if (!key) throw new SourceError("no-key", "No API key saved for this source");
    return key;
  };
  switch (mapped.id) {
    case "yahoo":
      return [{ url: `https://query1.finance.yahoo.com/v8/finance/chart/${enc(mapped.code)}?range=${range}&interval=1d`, headers: JSON_HEADERS }];
    case "nasdaq": {
      const cls = mapped.extra?.assetclass ?? "stocks";
      const base = `https://api.nasdaq.com/api/quote/${enc(mapped.code)}`;
      return [
        { url: `${base}/info?assetclass=${cls}`, headers: JSON_HEADERS },
        { url: `${base}/historical?assetclass=${cls}&fromdate=${ymd(from)}&todate=${ymd(to)}&limit=200`, headers: JSON_HEADERS },
      ];
    }
    case "stooq":
      return [{ url: `https://stooq.com/q/d/l/?s=${enc(mapped.code)}&d1=${ymd(from, "")}&d2=${ymd(to, "")}&i=d`, headers: { Accept: "text/csv,*/*", "User-Agent": "Mozilla/5.0" } }];
    case "coingecko": {
      const vs = mapped.extra?.vs ?? "usd";
      const days = range === "5d" ? 5 : range === "1mo" ? 30 : 180;
      return [
        { url: `https://api.coingecko.com/api/v3/simple/price?ids=${enc(mapped.code)}&vs_currencies=${vs}&include_24hr_change=true&include_24hr_vol=true`, headers: JSON_HEADERS },
        { url: `https://api.coingecko.com/api/v3/coins/${enc(mapped.code)}/market_chart?vs_currency=${vs}&days=${days}&interval=daily`, headers: JSON_HEADERS },
      ];
    }
    case "alphavantage": {
      const k = enc(needKey());
      if (mapped.cls === "fx") return [{ url: `https://www.alphavantage.co/query?function=FX_DAILY&from_symbol=${mapped.extra!.from}&to_symbol=${mapped.extra!.to}&outputsize=compact&apikey=${k}`, headers: JSON_HEADERS }];
      return [{ url: `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${enc(mapped.code)}&outputsize=compact&apikey=${k}`, headers: JSON_HEADERS }];
    }
    case "finnhub":
      return [{ url: `https://finnhub.io/api/v1/quote?symbol=${enc(mapped.code)}`, headers: { ...JSON_HEADERS, "X-Finnhub-Token": needKey() } }];
    case "twelvedata": {
      const size = range === "5d" ? 7 : range === "1mo" ? 24 : 130;
      return [{ url: `https://api.twelvedata.com/time_series?symbol=${enc(mapped.code)}&interval=1day&outputsize=${size}`, headers: { ...JSON_HEADERS, Authorization: `apikey ${needKey()}` } }];
    }
    case "polygon":
      return [{ url: `https://api.polygon.io/v2/aggs/ticker/${enc(mapped.code)}/range/1/day/${ymd(from)}/${ymd(to)}?adjusted=true&sort=asc&limit=500`, headers: { ...JSON_HEADERS, Authorization: `Bearer ${needKey()}` } }];
  }
}

// ---------------------------------------------------------------------------------------------
// Parsers. Each takes the raw body text(s) so HTML challenge pages and empty bodies are caught.

export function parseJsonBody(text: string, label: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new SourceError("empty", `${label} returned an empty body`);
  if (trimmed.startsWith("<")) throw new SourceError("blocked", `${label} returned a web page instead of data (bot check or outage)`);
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new SourceError("malformed", `${label} returned data that is not JSON`);
  }
}

const rec = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

type YahooMeta = Record<string, unknown>;

export function parseYahoo(text: string, symbol: string, range: MarketRange): NormalQuote {
  const json = rec(parseJsonBody(text, "Yahoo"));
  const chart = rec(json.chart);
  const result = Array.isArray(chart.result) ? rec(chart.result[0]) : null;
  if (!result || !Object.keys(result).length) {
    const description = rec(chart.error).description;
    throw new SourceError("not-found", typeof description === "string" ? `Yahoo: ${description}` : `Yahoo had no data for ${symbol}`);
  }
  const meta = rec(result.meta) as YahooMeta;
  const times = Array.isArray(result.timestamp) ? (result.timestamp as unknown[]) : [];
  const closes = (rec(Array.isArray(rec(result.indicators).quote) ? (rec(result.indicators).quote as unknown[])[0] : null).close as unknown[]) ?? [];
  const points: MarketPoint[] = [];
  times.forEach((t, i) => {
    const close = Array.isArray(closes) ? closes[i] : null;
    if (isNum(t) && isNum(close)) points.push({ t: t * 1000, close });
  });
  return finishQuote({
    symbol: typeof meta.symbol === "string" ? meta.symbol : symbol,
    currency: typeof meta.currency === "string" ? meta.currency : null,
    price: num(meta.regularMarketPrice) ?? num(meta.fulldayPrice),
    change: num(meta.fulldayChange),
    changePct: num(meta.regularMarketChangePercent) ?? num(meta.fulldayChangePercent),
    volume: num(meta.regularMarketVolume),
    points,
    range,
    priceHint: num(meta.priceHint),
    name: (typeof meta.longName === "string" && meta.longName) || (typeof meta.shortName === "string" && meta.shortName) || null,
    kind: typeof meta.instrumentType === "string" ? meta.instrumentType : null,
    exchange: (typeof meta.fullExchangeName === "string" && meta.fullExchangeName) || (typeof meta.exchangeName === "string" && meta.exchangeName) || null,
  });
}

function nasdaqStatus(json: Record<string, unknown>, symbol: string) {
  const status = rec(json.status);
  const messages = Array.isArray(status.bCodeMessage) ? status.bCodeMessage.map((m) => rec(m).errorMessage).filter((m) => typeof m === "string") : [];
  if (json.data == null) {
    if (messages.some((m) => /not exist/i.test(String(m)))) throw new SourceError("not-found", `Nasdaq: ${symbol} not found`);
    throw new SourceError("empty", `Nasdaq: ${messages[0] ?? `no data for ${symbol}`}`);
  }
}

/** Nasdaq /info + /historical. US dates (MM/DD/YYYY) are read as UTC midnight. */
export function parseNasdaq(infoText: string, historyText: string | null, symbol: string, range: MarketRange): NormalQuote {
  const info = rec(parseJsonBody(infoText, "Nasdaq"));
  nasdaqStatus(info, symbol);
  const data = rec(info.data);
  const primary = rec(data.primaryData);
  const points: MarketPoint[] = [];
  if (historyText) {
    try {
      const hist = rec(parseJsonBody(historyText, "Nasdaq"));
      const rows = rec(rec(hist.data).tradesTable).rows;
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const r = rec(row);
          const m = typeof r.date === "string" ? r.date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) : null;
          const close = num(r.close);
          if (m && close != null) points.push({ t: Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), 20), close });
        }
      }
    } catch {
      /* quote without history is still useful */
    }
  }
  const assetClass = typeof data.assetClass === "string" ? data.assetClass : null;
  return finishQuote({
    symbol,
    currency: typeof primary.currency === "string" ? primary.currency : "USD",
    price: num(primary.lastSalePrice),
    change: num(primary.netChange),
    changePct: num(primary.percentageChange),
    volume: num(primary.volume),
    points,
    range,
    name: typeof data.companyName === "string" ? data.companyName : null,
    kind: assetClass === "INDEX" || data.exchange === "Index" ? "INDEX" : assetClass === "ETF" ? "ETF" : assetClass === "STOCKS" ? "EQUITY" : assetClass,
    exchange: typeof data.exchange === "string" ? data.exchange : null,
  });
}

export function isNasdaqNotFound(error: unknown): boolean {
  return error instanceof SourceError && error.kind === "not-found";
}

/** Stooq daily CSV: Date,Open,High,Low,Close,Volume */
export function parseStooq(text: string, symbol: string, currency: string | null, range: MarketRange): NormalQuote {
  const body = text.trim();
  if (!body) throw new SourceError("empty", "Stooq returned an empty body");
  if (body.startsWith("<")) throw new SourceError("blocked", "Stooq returned a web page instead of CSV (browser check)");
  if (/^no data/i.test(body)) throw new SourceError("not-found", `Stooq had no data for ${symbol}`);
  if (/exceeded the daily hits limit/i.test(body)) throw new SourceError("rate-limit", "Stooq daily hit limit reached");
  const lines = body.split(/\r?\n/);
  const header = lines[0]!.toLowerCase().split(",");
  const iDate = header.indexOf("date");
  const iClose = header.indexOf("close");
  const iVol = header.indexOf("volume");
  if (iDate < 0 || iClose < 0) throw new SourceError("malformed", "Stooq CSV has no Date/Close columns");
  const points: MarketPoint[] = [];
  let volume: number | null = null;
  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    const m = cells[iDate]?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const close = num(cells[iClose]);
    if (!m || close == null) continue;
    points.push({ t: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 20), close });
    volume = iVol >= 0 ? num(cells[iVol]) : null;
  }
  if (!points.length) throw new SourceError("empty", `Stooq CSV for ${symbol} had no rows`);
  return finishQuote({ symbol, currency, volume, points, range });
}

export function parseCoinGecko(priceText: string, chartText: string | null, mapped: Mapped, symbol: string, range: MarketRange): NormalQuote {
  const priceJson = rec(parseJsonBody(priceText, "CoinGecko"));
  const status = rec(priceJson.status);
  if (isNum(status.error_code) && status.error_code === 429) throw new SourceError("rate-limit", "CoinGecko rate limit");
  const vs = mapped.extra?.vs ?? "usd";
  const row = rec(priceJson[mapped.code]);
  if (!Object.keys(row).length) throw new SourceError("not-found", `CoinGecko has no ${mapped.code}`);
  const points: MarketPoint[] = [];
  if (chartText) {
    try {
      const chart = rec(parseJsonBody(chartText, "CoinGecko"));
      if (Array.isArray(chart.prices)) for (const pair of chart.prices) if (Array.isArray(pair) && isNum(pair[0]) && isNum(pair[1])) points.push({ t: pair[0], close: pair[1] });
    } catch {
      /* price alone is fine */
    }
  }
  return finishQuote({
    symbol,
    currency: mapped.currency,
    price: num(row[vs]),
    changePct: num(row[`${vs}_24h_change`]),
    previousClose: null,
    change: null,
    volume: num(row[`${vs}_24h_vol`]),
    points,
    range,
    kind: "CRYPTOCURRENCY",
    name: mapped.code.replace(/-/g, " "),
  });
}

function alphaErrors(json: Record<string, unknown>) {
  const note = json.Note ?? json.Information;
  if (typeof note === "string") {
    if (/premium|demo/i.test(note) && !/call frequency|per (minute|day)|rate limit/i.test(note)) throw new SourceError("auth", "Alpha Vantage refused the key (demo or premium-only endpoint)");
    throw new SourceError("rate-limit", "Alpha Vantage rate limit reached");
  }
  if (typeof json["Error Message"] === "string") throw new SourceError("not-found", "Alpha Vantage: invalid symbol or call");
}

export function parseAlphaVantage(text: string, symbol: string, currency: string | null, range: MarketRange): NormalQuote {
  const json = rec(parseJsonBody(text, "Alpha Vantage"));
  alphaErrors(json);
  const seriesKey = Object.keys(json).find((key) => key.startsWith("Time Series"));
  if (!seriesKey) throw new SourceError("malformed", "Alpha Vantage response has no time series");
  const series = rec(json[seriesKey]);
  const points: MarketPoint[] = [];
  let volume: number | null = null;
  let newest = "";
  for (const [date, row] of Object.entries(series)) {
    const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const r = rec(row);
    const close = num(r["4. close"]);
    if (!m || close == null) continue;
    points.push({ t: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 20), close });
    if (date > newest) {
      newest = date;
      volume = num(r["5. volume"]);
    }
  }
  if (!points.length) throw new SourceError("empty", `Alpha Vantage had no rows for ${symbol}`);
  return finishQuote({ symbol, currency, volume, points, range });
}

export function parseFinnhub(text: string, symbol: string, range: MarketRange): NormalQuote {
  const json = rec(parseJsonBody(text, "Finnhub"));
  if (typeof json.error === "string") {
    if (/limit/i.test(json.error)) throw new SourceError("rate-limit", "Finnhub rate limit");
    throw new SourceError("auth", "Finnhub refused the request (check the key)");
  }
  const price = num(json.c);
  if (!price) throw new SourceError("not-found", `Finnhub has no quote for ${symbol}`);
  const t = num(json.t);
  const pc = num(json.pc);
  const points: MarketPoint[] = [];
  if (t && pc) points.push({ t: t * 1000 - 86_400_000, close: pc });
  if (t) points.push({ t: t * 1000, close: price });
  const q = finishQuote({ symbol, currency: "USD", price, change: num(json.d), changePct: num(json.dp), previousClose: pc, points, range });
  return { ...q, partial: true };
}

export function parseTwelveData(text: string, symbol: string, currency: string | null, range: MarketRange): NormalQuote {
  const json = rec(parseJsonBody(text, "Twelve Data"));
  if (json.status === "error") {
    const code = num(json.code);
    if (code === 429) throw new SourceError("rate-limit", "Twelve Data credit limit reached");
    if (code === 401 || code === 403) throw new SourceError("auth", "Twelve Data refused the key");
    if (code === 400 || code === 404) throw new SourceError("not-found", `Twelve Data has no ${symbol}`);
    throw new SourceError("http", `Twelve Data error ${code ?? ""}`.trim());
  }
  const meta = rec(json.meta);
  const values = Array.isArray(json.values) ? json.values : [];
  const points: MarketPoint[] = [];
  let volume: number | null = null;
  for (const [index, row] of values.entries()) {
    const r = rec(row);
    const m = typeof r.datetime === "string" ? r.datetime.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
    const close = num(r.close);
    if (!m || close == null) continue;
    points.push({ t: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 20), close });
    if (index === 0) volume = num(r.volume);
  }
  if (!points.length) throw new SourceError("empty", `Twelve Data had no rows for ${symbol}`);
  return finishQuote({
    symbol,
    currency: typeof meta.currency === "string" ? meta.currency : (typeof meta.currency_quote === "string" ? meta.currency_quote : currency),
    volume,
    points,
    range,
    exchange: typeof meta.exchange === "string" ? meta.exchange : null,
    kind: typeof meta.type === "string" ? meta.type : null,
  });
}

export function parsePolygon(text: string, symbol: string, currency: string | null, range: MarketRange): NormalQuote {
  const json = rec(parseJsonBody(text, "Polygon"));
  if (json.status === "ERROR" || json.status === "NOT_AUTHORIZED") {
    const message = typeof json.error === "string" ? json.error : typeof json.message === "string" ? json.message : "";
    if (/exceeded|rate|too many/i.test(message)) throw new SourceError("rate-limit", "Polygon rate limit");
    if (/key|authoriz|plan|entitle/i.test(message) || json.status === "NOT_AUTHORIZED") throw new SourceError("auth", "Polygon refused the key or plan");
    throw new SourceError("http", "Polygon error");
  }
  const results = Array.isArray(json.results) ? json.results : [];
  const points: MarketPoint[] = [];
  let volume: number | null = null;
  for (const row of results) {
    const r = rec(row);
    if (isNum(r.t) && isNum(r.c)) {
      points.push({ t: r.t, close: r.c });
      volume = num(r.v);
    }
  }
  if (!points.length) throw new SourceError("empty", `Polygon had no bars for ${symbol}`);
  return finishQuote({ symbol, currency, volume, points, range });
}

/** Map an HTTP status to an error before parsing. 200 bodies are still parsed (several APIs report errors in-band). */
export function statusError(source: string, status: number): SourceError | null {
  if (status === 429) return new SourceError("rate-limit", `${source} rate limit (429)`);
  if (status === 401 || status === 403) return new SourceError("auth", `${source} refused the request (${status})`);
  if (status === 404) return new SourceError("not-found", `${source} has no such symbol (404)`);
  if (status >= 500) return new SourceError("http", `${source} is having trouble (${status})`);
  return null;
}

/** Parse the bodies a provider returned for one symbol. */
export function parseSource(mapped: Mapped, bodies: string[], symbol: string, range: MarketRange): NormalQuote {
  switch (mapped.id) {
    case "yahoo":
      return parseYahoo(bodies[0] ?? "", symbol, range);
    case "nasdaq":
      return parseNasdaq(bodies[0] ?? "", bodies[1] ?? null, symbol, range);
    case "stooq":
      return parseStooq(bodies[0] ?? "", symbol, mapped.currency, range);
    case "coingecko":
      return parseCoinGecko(bodies[0] ?? "", bodies[1] ?? null, mapped, symbol, range);
    case "alphavantage":
      return parseAlphaVantage(bodies[0] ?? "", symbol, mapped.currency, range);
    case "finnhub":
      return parseFinnhub(bodies[0] ?? "", symbol, range);
    case "twelvedata":
      return parseTwelveData(bodies[0] ?? "", symbol, mapped.currency, range);
    case "polygon":
      return parsePolygon(bodies[0] ?? "", symbol, mapped.currency, range);
  }
}

// ---------------------------------------------------------------------------------------------
// Fallback chain

export type SourceHealth = {
  lastOkAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
  lastErrorKind: SourceErrorKind | null;
  ok: number;
  errors: number;
  cooldownUntil: number;
};

export function emptyHealth(): SourceHealth {
  return { lastOkAt: null, lastErrorAt: null, lastError: null, lastErrorKind: null, ok: 0, errors: 0, cooldownUntil: 0 };
}

export type Attempt = { source: MarketSourceId; ok: boolean; skipped?: string; error?: string; kind?: SourceErrorKind };

export type ChainResult = { quote: NormalQuote; source: MarketSourceId; attempts: Attempt[] } | { quote: null; source: null; attempts: Attempt[]; error: string };

const COOLDOWN_MS: Partial<Record<SourceErrorKind, number>> = { "rate-limit": 60_000, blocked: 5 * 60_000, auth: 5 * 60_000 };

/**
 * Try each source in order until one returns a valid quote. Skips sources that cannot map the symbol,
 * have no key, or are cooling down after a rate limit / block. Records health per source.
 */
export async function runChain(opts: {
  symbol: string;
  range: MarketRange;
  chain: MarketSourceId[];
  load: (mapped: Mapped) => Promise<NormalQuote>;
  health: Map<MarketSourceId, SourceHealth>;
  hasKey: (id: MarketSourceId) => boolean;
  now?: () => number;
}): Promise<ChainResult> {
  const now = opts.now ?? Date.now;
  const attempts: Attempt[] = [];
  for (const id of opts.chain) {
    const info = MARKET_SOURCES.find((item) => item.id === id);
    if (!info) continue;
    const mapped = mapSymbol(id, opts.symbol);
    if (!mapped) {
      attempts.push({ source: id, ok: false, skipped: "does not cover this symbol" });
      continue;
    }
    if (info.needsKey && !opts.hasKey(id)) {
      attempts.push({ source: id, ok: false, skipped: "no key saved" });
      continue;
    }
    const health = opts.health.get(id) ?? emptyHealth();
    opts.health.set(id, health);
    if (health.cooldownUntil > now()) {
      attempts.push({ source: id, ok: false, skipped: `cooling down after ${health.lastErrorKind ?? "an error"}` });
      continue;
    }
    try {
      const quote = await opts.load(mapped);
      health.ok += 1;
      health.lastOkAt = now();
      health.cooldownUntil = 0;
      attempts.push({ source: id, ok: true });
      return { quote, source: id, attempts };
    } catch (error) {
      const kind: SourceErrorKind = error instanceof SourceError ? error.kind : "http";
      const message = error instanceof SourceError ? error.message : error instanceof Error && error.name === "TimeoutError" ? `${info.label} timed out` : `${info.label} request failed`;
      health.errors += 1;
      health.lastErrorAt = now();
      health.lastError = message;
      health.lastErrorKind = error instanceof Error && error.name === "TimeoutError" ? "timeout" : kind;
      const cool = COOLDOWN_MS[kind];
      if (cool) health.cooldownUntil = now() + cool;
      attempts.push({ source: id, ok: false, error: message, kind });
    }
  }
  const tried = attempts.filter((a) => !a.skipped);
  const last = tried[tried.length - 1];
  return {
    quote: null,
    source: null,
    attempts,
    error: last?.error ? `No source could price ${opts.symbol}. Last: ${last.error}` : `No enabled source covers ${opts.symbol}`,
  };
}
