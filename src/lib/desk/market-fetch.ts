/**
 * Server-side market loading: real fetches for each source, caching, health and the fallback chain.
 * Only imported from server functions. API keys arrive from the host store and are only placed in the
 * provider's own request (header or query); they are never logged or returned.
 */
import {
  buildRequests,
  emptyHealth,
  isNasdaqNotFound,
  mapSymbol,
  MARKET_SOURCES,
  parseSource,
  runChain,
  SourceError,
  sourceLabel,
  statusError,
  type ChainResult,
  type MarketRange,
  type MarketSourceId,
  type Mapped,
  type NormalQuote,
  type SourceHealth,
} from "./market-sources.ts";

const TIMEOUT_MS = 10_000;
const OK_TTL = 60_000;
const health = new Map<MarketSourceId, SourceHealth>();
const sourceCache = new Map<string, { at: number; quote: NormalQuote }>();

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; text: () => Promise<string> }>;

/** Comma list in NUZEHUB_MARKET_FAIL makes those sources fail on purpose (QA of the fallback chain). */
function injectedFailure(id: MarketSourceId): boolean {
  const raw = typeof process !== "undefined" ? process.env.NUZEHUB_MARKET_FAIL : undefined;
  return Boolean(raw && raw.split(",").map((s) => s.trim()).includes(id));
}

async function fetchBodies(mapped: Mapped, range: MarketRange, key: string | null, fetcher: FetchLike): Promise<string[]> {
  const label = sourceLabel(mapped.id);
  const requests = buildRequests(mapped, range, key);
  const bodies: string[] = [];
  for (const [index, request] of requests.entries()) {
    try {
      const res = await fetcher(request.url, { headers: request.headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const err = statusError(label, res.status);
      const text = await res.text();
      // Some APIs answer 4xx with a JSON body that names the problem; let the parser try first for those.
      if (err && !(res.status === 404 && mapped.id === "nasdaq")) {
        if (index === 0) throw err;
        bodies.push("");
        continue;
      }
      bodies.push(text);
    } catch (error) {
      if (index === 0) {
        if (error instanceof SourceError) throw error;
        if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new SourceError("timeout", `${label} timed out`);
        throw new SourceError("http", `${label} could not be reached`);
      }
      bodies.push(""); // history is optional; the first request carries the price
    }
  }
  return bodies;
}

export async function loadFromSource(mapped: Mapped, symbol: string, range: MarketRange, key: string | null, fetcher: FetchLike = fetch as unknown as FetchLike): Promise<NormalQuote> {
  if (injectedFailure(mapped.id)) throw new SourceError("http", `${sourceLabel(mapped.id)} failed (simulated by NUZEHUB_MARKET_FAIL)`);
  const cacheKey = `${mapped.id}:${symbol}:${range}`;
  const hit = sourceCache.get(cacheKey);
  if (hit && Date.now() - hit.at < OK_TTL) return hit.quote;
  let quote: NormalQuote;
  try {
    quote = parseSource(mapped, await fetchBodies(mapped, range, key, fetcher), symbol, range);
  } catch (error) {
    // Nasdaq files ETFs under a different asset class.
    if (mapped.id === "nasdaq" && mapped.extra?.assetclass === "stocks" && isNasdaqNotFound(error)) {
      const etf: Mapped = { ...mapped, extra: { assetclass: "etf" } };
      quote = parseSource(etf, await fetchBodies(etf, range, key, fetcher), symbol, range);
    } else throw error;
  }
  sourceCache.set(cacheKey, { at: Date.now(), quote });
  if (sourceCache.size > 800) for (const [k, v] of sourceCache) if (Date.now() - v.at > OK_TTL) sourceCache.delete(k);
  return quote;
}

export async function quoteWithFallback(symbol: string, range: MarketRange, chain: MarketSourceId[], keys: Partial<Record<MarketSourceId, string>>, fetcher?: FetchLike): Promise<ChainResult> {
  return runChain({
    symbol,
    range,
    chain,
    health,
    hasKey: (id) => Boolean(keys[id]),
    load: (mapped) => loadFromSource(mapped, symbol, range, keys[mapped.id] ?? null, fetcher),
  });
}

/** One live call to a single source for the Test button (bypasses the cache and cooldown). */
export async function testSource(id: MarketSourceId, symbol: string | null, keys: Partial<Record<MarketSourceId, string>>, fetcher?: FetchLike) {
  const info = MARKET_SOURCES.find((item) => item.id === id)!;
  const sample = symbol || info.sample;
  const mapped = mapSymbol(id, sample);
  const started = Date.now();
  const h = health.get(id) ?? emptyHealth();
  health.set(id, h);
  if (!mapped) return { ok: false as const, symbol: sample, ms: 0, error: `${info.label} does not cover ${sample}` };
  if (info.needsKey && !keys[id]) return { ok: false as const, symbol: sample, ms: 0, error: "No API key saved" };
  sourceCache.delete(`${id}:${sample}:1mo`);
  try {
    const quote = await loadFromSource(mapped, sample, "1mo", keys[id] ?? null, fetcher);
    h.ok += 1;
    h.lastOkAt = Date.now();
    h.cooldownUntil = 0;
    return { ok: true as const, symbol: sample, ms: Date.now() - started, price: quote.price, currency: quote.currency, points: quote.points.length, partial: Boolean(quote.partial) };
  } catch (error) {
    const message = error instanceof SourceError ? error.message : `${info.label} request failed`;
    h.errors += 1;
    h.lastErrorAt = Date.now();
    h.lastError = message;
    h.lastErrorKind = error instanceof SourceError ? error.kind : "http";
    return { ok: false as const, symbol: sample, ms: Date.now() - started, error: message };
  }
}

export function sourceHealth(): Partial<Record<MarketSourceId, SourceHealth>> {
  return Object.fromEntries(health.entries());
}
