import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { classifySymbol, enabledChain, MARKET_SOURCE_IDS, type MarketRange, type MarketSourceId, type SourceHealth } from "@/lib/desk/market-sources";
import { assertHost } from "@/lib/host/api";
import type { FeedError, Quote, Story, SymbolHit } from "@/lib/desk/types";
import { htmlToArticle, articleFromHtml, parseFeed } from "@/lib/desk/parse-feed";
import { SYMBOL_PATTERN } from "@/lib/desk/defaults";
import { classifyLink } from "@/lib/desk/links";
import { HAZARD_KEY_IDS, HAZARD_KINDS, HAZARD_SOURCE_IDS, HAZARD_WINDOWS, hazardChain, hazardSourcesOrDefault, type HazardHealth, type HazardSourceId, type HazardWindow } from "@/lib/desk/hazard-sources";

const newsCache = new Map<string, { at: number; stories: Story[]; errors: FeedError[] }>();
const marketCache = new Map<string, { at: number; quote: Quote }>();

function assertPublicHttps(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid feed URL");
  }
  if (url.protocol !== "https:") throw new Error("Feeds must use https");
  if (url.username || url.password) throw new Error("Feed URLs cannot include credentials");
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host.includes(":")
  ) {
    throw new Error("That host is not allowed");
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    const blocked =
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127);
    if (blocked) throw new Error("Private addresses are not fetched");
  }
  return url;
}

async function readLimited(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return (await res.text()).slice(0, max);
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    chunks.push(value);
  }
  await reader.cancel().catch(() => undefined);
  const buf = new Uint8Array(Math.min(size, max));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.byteLength, buf.length - offset);
    buf.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset >= buf.length) break;
  }
  return new TextDecoder().decode(buf);
}

export const fetchNews = createServerFn({ method: "POST" })
  .validator((input: { urls: string[] }) => {
    if (!input || !Array.isArray(input.urls)) throw new Error("Missing feeds");
    const urls = [...new Set(input.urls.map((u) => String(u).trim()))].filter(Boolean).slice(0, 40);
    return { urls };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const key = data.urls.slice().sort().join("|");
    const hit = newsCache.get(key);
    if (hit && Date.now() - hit.at < 180_000) {
      return { stories: hit.stories, errors: hit.errors };
    }
    const stories: Story[] = [];
    const errors: FeedError[] = [];
    const seen = new Set<string>();
    await Promise.all(
      data.urls.map(async (raw) => {
        try {
          const url = assertPublicHttps(raw);
          const res = await fetch(url, {
            redirect: "follow",
            signal: AbortSignal.timeout(12000),
            headers: {
              Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
              "User-Agent": "NuzeHub/1.0",
            },
          });
          if (!res.ok) throw new Error(`Feed returned ${res.status}`);
          const xml = await readLimited(res, 1_500_000);
          if (!/<(rss|feed|item|entry)\b/i.test(xml)) throw new Error("That URL did not look like a feed");
          for (const story of parseFeed(xml, url.toString())) {
            if (seen.has(story.url)) continue;
            seen.add(story.url);
            stories.push(story);
          }
        } catch (error) {
          errors.push({ url: raw, message: error instanceof Error ? error.message : "Feed failed" });
        }
      }),
    );
    newsCache.set(key, { at: Date.now(), stories, errors });
    return { stories, errors };
  });

type QuoteProfile = {
  name: string | null;
  kind: string | null;
  exchange: string | null;
  sector: string | null;
  industry: string | null;
  scope: string | null;
};

const profileCache = new Map<string, { at: number; profile: QuoteProfile }>();

function textValue(node: unknown): string | null {
  if (!node || typeof node !== "object" || !("value" in node)) return null;
  const value = (node as { value?: unknown }).value;
  if (typeof value !== "string") return null;
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean || clean === "N/A") return null;
  return clean;
}

function clipText(text: string, max = 360): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trim()}…`;
}

function basicProfile(meta: { kind: string | null; exchange: string | null; name: string | null; currency: string }, symbol: string): QuoteProfile {
  const { kind, exchange, name, currency } = meta;
  if (kind === "CRYPTOCURRENCY") {
    return { name, kind, exchange, sector: "Cryptocurrency", industry: null, scope: `${name || symbol} priced in ${currency}.` };
  }
  if (kind === "FUTURE") {
    return { name, kind, exchange, sector: "Future", industry: exchange, scope: exchange ? `Futures contract on ${exchange}.` : "Futures contract." };
  }
  if (kind === "ETF") {
    return { name, kind, exchange, sector: "ETF", industry: null, scope: exchange ? `Exchange-traded fund listed on ${exchange}.` : "Exchange-traded fund." };
  }
  if (kind === "MUTUALFUND") {
    return { name, kind, exchange, sector: "Mutual fund", industry: null, scope: exchange ? `Mutual fund listed on ${exchange}.` : "Mutual fund." };
  }
  if (kind === "INDEX") {
    return { name, kind, exchange, sector: "Index", industry: null, scope: name || "Market index." };
  }
  if (kind === "CURRENCY") {
    return { name, kind, exchange, sector: "Currency", industry: null, scope: name || "Currency pair." };
  }
  return { name, kind, exchange, sector: null, industry: null, scope: exchange ? `Listed on ${exchange}.` : null };
}

async function enrichEquity(symbol: string, profile: QuoteProfile): Promise<QuoteProfile> {
  if (profile.kind && profile.kind !== "EQUITY") return profile;
  const hit = profileCache.get(symbol);
  if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return { ...profile, ...hit.profile, name: hit.profile.name || profile.name, exchange: profile.exchange };
  try {
    const res = await fetch(`https://api.nasdaq.com/api/company/${encodeURIComponent(symbol)}/company-profile`, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return profile;
    const json = (await res.json()) as { data?: Record<string, unknown> | null };
    const data = json.data;
    if (!data) return profile;
    const sector = textValue(data.Sector);
    const industry = textValue(data.Industry);
    const company = textValue(data.CompanyName);
    const region = textValue(data.Region);
    const description = textValue(data.CompanyDescription);
    const next: QuoteProfile = {
      ...profile,
      name: company || profile.name,
      sector: sector || profile.sector || "Equity",
      industry,
      scope: description
        ? clipText(description)
        : [region, profile.exchange ? `Listed on ${profile.exchange}` : ""].filter(Boolean).join(". ") || profile.scope,
    };
    profileCache.set(symbol, { at: Date.now(), profile: next });
    return next;
  } catch {
    return profile;
  }
}

const hostStore = createServerOnlyFn(async () => import("@/lib/host/instance.server"));
const marketFetch = createServerOnlyFn(async () => import("@/lib/desk/market-fetch"));

function guessKind(symbol: string): string | null {
  const c = classifySymbol(symbol);
  return c.cls === "index" ? "INDEX" : c.cls === "future" ? "FUTURE" : c.cls === "fx" ? "CURRENCY" : c.cls === "crypto" ? "CRYPTOCURRENCY" : null;
}

async function loadQuote(symbol: string, range: MarketRange, chain: MarketSourceId[], keys: Partial<Record<MarketSourceId, string>>): Promise<Quote> {
  const cacheKey = `${chain.join(",")}|${symbol}:${range}`;
  const hit = marketCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 60_000) return hit.quote;
  const { quoteWithFallback } = await marketFetch();
  const result = await quoteWithFallback(symbol, range, chain, keys);
  if (!result.quote) throw new Error(result.error);
  const normal = result.quote;
  const kind = normal.kind ?? guessKind(symbol);
  const base = basicProfile({ kind, exchange: normal.exchange, name: normal.name, currency: normal.currency }, symbol);
  const profile = chain.includes("nasdaq") ? await enrichEquity(symbol, base) : base;
  const quote: Quote = {
    symbol: normal.symbol || symbol,
    currency: normal.currency,
    price: normal.price,
    change: normal.change,
    changePct: normal.changePct,
    volume: normal.volume,
    points: normal.points,
    priceHint: normal.priceHint,
    ...profile,
    source: result.source,
    fallback: result.source !== chain[0],
    partial: normal.partial ? true : undefined,
  };
  marketCache.set(cacheKey, { at: Date.now(), quote });
  return quote;
}

function chainFrom(raw: unknown): MarketSourceId[] {
  if (!Array.isArray(raw)) return enabledChain(undefined);
  const ids = raw.filter((id): id is MarketSourceId => typeof id === "string" && MARKET_SOURCE_IDS.includes(id as MarketSourceId));
  return ids.length ? [...new Set(ids)] : enabledChain(undefined);
}

const SYMBOL_LIMIT = 20;

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

export const getMarkets = createServerFn({ method: "POST" })
  .validator((input: { symbols: string[]; range: "5d" | "1mo" | "6mo"; sources?: string[] }) => {
    if (!input || !Array.isArray(input.symbols)) throw new Error("Missing symbols");
    const symbols = [...new Set(input.symbols.map((s) => String(s).trim().toUpperCase()))]
      .filter(Boolean)
      .slice(0, SYMBOL_LIMIT);
    for (const symbol of symbols) {
      if (!SYMBOL_PATTERN.test(symbol)) throw new Error(`Unsupported symbol ${symbol}`);
    }
    const range: "5d" | "1mo" | "6mo" = input.range === "5d" || input.range === "6mo" ? input.range : "1mo";
    return { symbols, range, sources: chainFrom(input.sources) };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const keys = (await hostStore()).marketKeys() as Partial<Record<MarketSourceId, string>>;
    const quotes = await mapPool(data.symbols, 5, async (symbol) => {
      try {
        return await loadQuote(symbol, data.range, data.sources, keys);
      } catch (error) {
        return {
          symbol,
          currency: "USD",
          price: 0,
          change: 0,
          changePct: 0,
          volume: null,
          points: [],
          error: error instanceof Error ? error.message : "Quote failed",
        } satisfies Quote;
      }
    });
    return { quotes };
  });

/** Last success / error per market source (in memory on the host since it started). */
export const marketSourceStatus = createServerFn({ method: "POST" }).handler(async () => {
  await assertHost();
  const { sourceHealth } = await marketFetch();
  return { health: sourceHealth() as Record<string, SourceHealth> };
});

/** One live request to a single source with its sample symbol. */
export const testMarketSource = createServerFn({ method: "POST" })
  .validator((input: { id: string; symbol?: string }) => {
    const id = String(input?.id ?? "");
    if (!MARKET_SOURCE_IDS.includes(id as MarketSourceId)) throw new Error("Unknown source");
    const symbol = input?.symbol ? String(input.symbol).trim().toUpperCase() : null;
    if (symbol && !SYMBOL_PATTERN.test(symbol)) throw new Error("Unsupported symbol");
    return { id: id as MarketSourceId, symbol };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const keys = (await hostStore()).marketKeys() as Partial<Record<MarketSourceId, string>>;
    const { testSource } = await marketFetch();
    return testSource(data.id, data.symbol, keys);
  });

const SYMBOL_RE = SYMBOL_PATTERN;

export const searchSymbols = createServerFn({ method: "POST" })
  .validator((input: { query: string }) => {
    const query = String(input?.query ?? "").trim().slice(0, 40);
    if (!query || !/^[\w\s.^=&-]{1,40}$/.test(query)) return { query: "" };
    return { query };
  })
  .handler(async ({ data }) => {
    await assertHost();
    if (!data.query) return { hits: [] as SymbolHit[] };
    const endpoint = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(data.query)}&quotesCount=8&newsCount=0`;
    const res = await fetch(endpoint, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return { hits: [] as SymbolHit[] };
    const json = (await res.json()) as {
      quotes?: Array<{ symbol?: string; shortname?: string; longname?: string; typeDisp?: string; quoteType?: string; exchDisp?: string }>;
    };
    const hits: SymbolHit[] = [];
    for (const row of json.quotes ?? []) {
      const symbol = (row.symbol ?? "").toUpperCase();
      if (!SYMBOL_RE.test(symbol)) continue;
      if (hits.some((item) => item.symbol === symbol)) continue;
      hits.push({
        symbol,
        name: (row.longname || row.shortname || symbol).replace(/\s+/g, " ").trim(),
        kind: row.typeDisp || row.quoteType || "",
        exchange: row.exchDisp || "",
      });
      if (hits.length >= 8) break;
    }
    return { hits };
  });

export const fetchArticle = createServerFn({ method: "POST" })
  .validator((input: { url: string }) => {
    const url = assertPublicHttps(String(input?.url ?? ""));
    return { url: url.toString() };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const blocked = {
      text: "",
      access: "unavailable" as const,
      note: "Full article not available. The link could not be opened.",
    };
    try {
      const res = await fetch(data.url, {
        redirect: "follow",
        signal: AbortSignal.timeout(12000),
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": "Mozilla/5.0",
        },
      });
      if (res.url) assertPublicHttps(res.url);
      const type = res.headers.get("content-type") ?? "";
      if (res.ok && type && !/text\/html|application\/xhtml|text\/plain/i.test(type)) {
        return { text: "", access: "unavailable" as const, note: "Full article not available. That address did not return an article." };
      }
      const html = await readLimited(res, 1_500_000);
      return articleFromHtml(html, res.status);
    } catch {
      return blocked;
    }
  });

function metaValue(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = new RegExp(`<meta\\b[^>]*?(?:property|name)\\s*=\\s*["']${escaped}["'][^>]*?content\\s*=\\s*["']([^"']*)["']`, "i");
  const flipped = new RegExp(`<meta\\b[^>]*?content\\s*=\\s*["']([^"']*)["'][^>]*?(?:property|name)\\s*=\\s*["']${escaped}["']`, "i");
  return decodeMeta(html.match(named)?.[1] ?? html.match(flipped)?.[1] ?? "");
}

function decodeMeta(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&/g, "&")
    .replace(/"/g, '"')
    .replace(/&#39;|'/g, "'")
    .replace(/</g, "<")
    .replace(/>/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function pageFields(html: string): { title: string; author: string; excerpt: string } {
  const head = html.slice(0, 200_000);
  const title = metaValue(head, "og:title") || decodeMeta(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const author = (metaValue(head, "author") || metaValue(head, "article:author")).replace(/^@/, "");
  const described = metaValue(head, "og:description") || metaValue(head, "description");
  const excerpt = described || htmlToArticle(html).slice(0, 500);
  return {
    title: title.slice(0, 240),
    author: author.slice(0, 80),
    excerpt: excerpt.slice(0, 500),
  };
}

async function readPageFields(url: string): Promise<{ title: string; author: string; excerpt: string }> {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
      headers: { Accept: "text/html,application/xhtml+xml,text/plain", "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return { title: "", author: "", excerpt: "" };
    if (res.url) assertPublicHttps(res.url);
    const type = res.headers.get("content-type") ?? "";
    if (type && !/text\/html|application\/xhtml|text\/plain/i.test(type)) return { title: "", author: "", excerpt: "" };
    return pageFields(await readLimited(res, 800_000));
  } catch {
    return { title: "", author: "", excerpt: "" };
  }
}

export const fetchLinkMeta = createServerFn({ method: "POST" })
  .validator((input: { url: string }) => {
    const url = assertPublicHttps(String(input?.url ?? ""));
    return { url: url.toString() };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const kind = classifyLink(data.url);
    let title = "";
    let author = "";
    const endpoint =
      kind === "youtube"
        ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(data.url)}`
        : kind === "x"
          ? `https://publish.twitter.com/oembed?url=${encodeURIComponent(data.url)}`
          : "";
    if (endpoint) {
      try {
        const res = await fetch(endpoint, {
          redirect: "follow",
          signal: AbortSignal.timeout(8000),
          headers: { Accept: "application/json" },
        });
        if (res.ok) {
          const json = (await res.json()) as { title?: unknown; author_name?: unknown };
          if (typeof json.title === "string") title = json.title.replace(/\s+/g, " ").trim().slice(0, 240);
          if (typeof json.author_name === "string") author = json.author_name.replace(/^@/, "").trim().slice(0, 80);
        }
      } catch {
        /* the page itself is the fallback */
      }
    }
    const page = await readPageFields(data.url);
    return {
      title: title || page.title,
      author: author || page.author,
      excerpt: page.excerpt,
    };
  });

// ---------------------------------------------------------------------------------------------
// Natural hazards (GEO page). Fetched on the host only, cached per source, fallback chain per type.

const hazardFetch = createServerOnlyFn(async () => import("@/lib/desk/hazard-fetch"));

function hazardKeys(all: Record<string, string>): Record<string, string> {
  return Object.fromEntries(HAZARD_KEY_IDS.filter((id) => all[id]).map((id) => [id, all[id]!]));
}

export const getHazards = createServerFn({ method: "POST" })
  .validator((input: { window?: string; kinds?: string[]; sources?: { id: string; enabled: boolean }[] }) => {
    const window = (HAZARD_WINDOWS as string[]).includes(String(input?.window)) ? (input.window as HazardWindow) : "24h";
    const kinds = Array.isArray(input?.kinds) ? HAZARD_KINDS.filter((k) => input.kinds!.includes(k)) : HAZARD_KINDS;
    const prefs = hazardSourcesOrDefault(input?.sources);
    return { window, kinds, chains: { quake: hazardChain(prefs, "quake"), volcano: hazardChain(prefs, "volcano"), storm: hazardChain(prefs, "storm") } };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const keys = hazardKeys((await hostStore()).marketKeys());
    const { loadHazards } = await hazardFetch();
    const results = await loadHazards(data.kinds, data.chains, data.window, keys);
    return { at: Date.now(), window: data.window, results };
  });

export const hazardSourceStatus = createServerFn({ method: "POST" }).handler(async () => {
  await assertHost();
  const { hazardHealth } = await hazardFetch();
  const all = (await hostStore()).marketKeyStatus();
  return { health: hazardHealth() as Record<string, HazardHealth>, keys: Object.fromEntries(HAZARD_KEY_IDS.map((id) => [id, Boolean(all[id])])) };
});

export const testHazard = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => {
    const id = String(input?.id ?? "");
    if (!HAZARD_SOURCE_IDS.includes(id as HazardSourceId)) throw new Error("Unknown source");
    return { id: id as HazardSourceId };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const keys = hazardKeys((await hostStore()).marketKeys());
    const { testHazardSource } = await hazardFetch();
    return testHazardSource(data.id, keys);
  });
