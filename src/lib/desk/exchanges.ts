import type { Quote } from "@/lib/desk/types";

export type ExchangeCity = { id: string; name: string; lat: number; lng: number };

const CITIES: Record<string, ExchangeCity> = {
  nasdaq: { id: "nasdaq", name: "Nasdaq · New York", lat: 40.757, lng: -73.986 },
  nyse: { id: "nyse", name: "NYSE · New York", lat: 40.707, lng: -74.011 },
  cme: { id: "cme", name: "CME · Chicago", lat: 41.878, lng: -87.636 },
  lse: { id: "lse", name: "LSE · London", lat: 51.515, lng: -0.099 },
  tse: { id: "tse", name: "TSE · Tokyo", lat: 35.683, lng: 139.778 },
  hkex: { id: "hkex", name: "HKEX · Hong Kong", lat: 22.284, lng: 114.158 },
  twse: { id: "twse", name: "TWSE · Taipei", lat: 25.033, lng: 121.565 },
  xetra: { id: "xetra", name: "Xetra · Frankfurt", lat: 50.115, lng: 8.672 },
  euronext: { id: "euronext", name: "Euronext · Paris", lat: 48.869, lng: 2.341 },
  ams: { id: "ams", name: "Euronext · Amsterdam", lat: 52.374, lng: 4.892 },
  six: { id: "six", name: "SIX · Zurich", lat: 47.37, lng: 8.539 },
  tsx: { id: "tsx", name: "TSX · Toronto", lat: 43.648, lng: -79.381 },
  asx: { id: "asx", name: "ASX · Sydney", lat: -33.865, lng: 151.209 },
  sse: { id: "sse", name: "SSE · Shanghai", lat: 31.23, lng: 121.473 },
  szse: { id: "szse", name: "SZSE · Shenzhen", lat: 22.543, lng: 114.058 },
  krx: { id: "krx", name: "KRX · Seoul", lat: 37.566, lng: 126.978 },
  nse: { id: "nse", name: "NSE · Mumbai", lat: 19.076, lng: 72.878 },
};

const SUFFIX: [string, string][] = [
  [".T", "tse"], [".HK", "hkex"], [".L", "lse"], [".TW", "twse"], [".TWO", "twse"], [".DE", "xetra"], [".F", "xetra"],
  [".PA", "euronext"], [".AS", "ams"], [".SW", "six"], [".TO", "tsx"], [".AX", "asx"], [".SS", "sse"], [".SZ", "szse"],
  [".KS", "krx"], [".NS", "nse"], [".BO", "nse"],
];

/** Where a symbol trades, from its suffix and exchange name. Crypto and unknown funds have no place. */
export function exchangeFor(quote: Pick<Quote, "symbol" | "exchange">): ExchangeCity | null {
  const symbol = quote.symbol.toUpperCase();
  if (/-USD$|-USDT$|\.FGI$/.test(symbol)) return null;
  if (symbol.endsWith("=F")) return CITIES.cme!;
  for (const [suffix, id] of SUFFIX) if (symbol.endsWith(suffix)) return CITIES[id]!;
  if (symbol.startsWith("^")) return CITIES.nyse!;
  const exchange = (quote.exchange ?? "").toLowerCase();
  if (/nasdaq|nms|ngm|ncm|nas/.test(exchange)) return CITIES.nasdaq!;
  return CITIES.nyse!;
}
