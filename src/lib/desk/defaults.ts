import type { Prefs, Source, Task, Topic } from "@/lib/desk/types";
import { PREFERRED_MODEL } from "./model-advice.ts";

const TOPIC_CATALOG = 1;
/** 3 (1.2.11): The Washington Post moved from the dead arcio endpoint to feeds.washingtonpost.com. */
const SOURCE_CATALOG = 3;

const NEWS_TOPICS: Topic[] = [
  { id: "politics", name: "Politics", weight: 6 },
  { id: "geopolitics", name: "Geopolitics", weight: 6 },
  { id: "elections", name: "Elections", weight: 6 },
  { id: "economy", name: "Economy", weight: 6 },
  { id: "artificial-intelligence", name: "Artificial Intelligence", weight: 6 },
  { id: "security", name: "Security", weight: 6 },
  { id: "privacy", name: "Privacy", weight: 6 },
  { id: "weather", name: "Weather", weight: 6 },
  { id: "legal", name: "Legal", weight: 6 },
  { id: "religion", name: "Religion", weight: 6 },
];

const OLD_STARTER = new Set(["local-models", "apple-silicon", "homelab", "markets", "privacy"]);

function topicWeight(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 6;
  return Math.min(10, Math.max(1, Math.round(n * 10) / 10));
}

export function topicsOrDefault(topics: Topic[] | undefined): Topic[] {
  if (!topics?.length) return NEWS_TOPICS;
  const starter = topics.every((topic) => OLD_STARTER.has(topic.id));
  const legacy = topics.some((topic) => topic.id !== "privacy");
  if (starter && legacy) return NEWS_TOPICS;
  return topics.map((topic) => ({
    ...topic,
    weight: topicWeight(topic.weight),
  }));
}

/** Default feeds whose published URL later went stale. Only the exact old URL is replaced. */
export const WAPO_FEED = "https://feeds.washingtonpost.com/rss/world";
export const WAPO_RETIRED_FEED = "https://www.washingtonpost.com/arcio/rss/";

const SOURCE_URL_REPAIRS: Record<string, string> = {
  "https://feeds.a.dj.com/rss/RSSWorldNews.xml": "https://feeds.content.dowjones.io/public/rss/RSSWorldNews",
  // 1.2.11 fix 12: the arcio endpoint no longer answers (connection times out), which left the desk at 18/19 feeds.
  "https://www.washingtonpost.com/arcio/rss/": WAPO_FEED,
};

const ADDED_TOPIC_IDS = new Set(["legal", "religion"]);
const ADDED_SOURCE_IDS = new Set([
  "cnn",
  "fox-news",
  "msnbc",
  "washington-post",
  "techcrunch",
  "the-verge",
  "wired",
  "mit-tech-review",
  "bloomberg",
  "cnbc",
  "wsj",
  "reuters",
  "al-jazeera",
]);

const DESK_SOURCES: Source[] = [
  { id: "guardian-world", name: "Guardian World", url: "https://www.theguardian.com/world/rss", enabled: true },
  { id: "bbc-world", name: "BBC World", url: "https://feeds.bbci.co.uk/news/world/rss.xml", enabled: true },
  { id: "bbc-tech", name: "BBC Technology", url: "https://feeds.bbci.co.uk/news/technology/rss.xml", enabled: true },
  { id: "npr", name: "NPR News", url: "https://feeds.npr.org/1001/rss.xml", enabled: true },
  { id: "ars", name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index", enabled: true },
  { id: "hn", name: "Hacker News", url: "https://hnrss.org/frontpage", enabled: true },
  { id: "cnn", name: "CNN", url: "https://news.google.com/rss/search?q=site:cnn.com&hl=en-US&gl=US&ceid=US:en", enabled: true },
  { id: "fox-news", name: "Fox News", url: "https://moxie.foxnews.com/google-publisher/latest.xml", enabled: true },
  { id: "msnbc", name: "MSNBC", url: "https://www.ms.now/feed", enabled: true },
  { id: "washington-post", name: "The Washington Post", url: WAPO_FEED, enabled: true },
  { id: "techcrunch", name: "TechCrunch", url: "https://techcrunch.com/feed/", enabled: true },
  { id: "the-verge", name: "The Verge", url: "https://www.theverge.com/rss/index.xml", enabled: true },
  { id: "wired", name: "Wired", url: "https://www.wired.com/feed/rss", enabled: true },
  { id: "mit-tech-review", name: "MIT Technology Review", url: "https://www.technologyreview.com/feed/", enabled: true },
  { id: "bloomberg", name: "Bloomberg", url: "https://www.bloomberg.com/feeds/markets/news.rss", enabled: true },
  { id: "cnbc", name: "CNBC", url: "https://www.cnbc.com/id/100003114/device/rss/rss.html", enabled: true },
  { id: "wsj", name: "The Wall Street Journal", url: "https://feeds.content.dowjones.io/public/rss/RSSWorldNews", enabled: true },
  { id: "reuters", name: "Reuters", url: "https://news.google.com/rss/search?q=site:reuters.com&hl=en-US&gl=US&ceid=US:en", enabled: true },
  { id: "al-jazeera", name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml", enabled: true },
];

export function withCatalogTopics(topics: Topic[], catalog: number | undefined): { topics: Topic[]; catalog: number } {
  if ((catalog ?? 0) >= TOPIC_CATALOG) return { topics, catalog: catalog ?? TOPIC_CATALOG };
  const ids = new Set(topics.map((topic) => topic.id));
  const names = new Set(topics.map((topic) => topic.name.toLowerCase()));
  const extra = NEWS_TOPICS.filter((topic) => ADDED_TOPIC_IDS.has(topic.id) && !ids.has(topic.id) && !names.has(topic.name.toLowerCase()));
  return { topics: [...topics, ...extra], catalog: TOPIC_CATALOG };
}

export function withCatalogSources(
  sources: Source[],
  briefSourceIds: string[] | undefined,
  catalog: number | undefined,
): { sources: Source[]; briefSourceIds: string[]; catalog: number } {
  const currentBrief = briefSourceIds ?? sources.filter((source) => source.enabled).map((source) => source.id);
  if ((catalog ?? 0) >= SOURCE_CATALOG) return { sources, briefSourceIds: currentBrief, catalog: catalog ?? SOURCE_CATALOG };
  let next = sources;
  const brief = new Set(currentBrief);
  if ((catalog ?? 0) < 1) {
    const ids = new Set(next.map((source) => source.id));
    const urls = new Set(next.map((source) => source.url));
    const names = new Set(next.map((source) => source.name.toLowerCase()));
    const extra = DESK_SOURCES.filter(
      (source) => ADDED_SOURCE_IDS.has(source.id) && !ids.has(source.id) && !urls.has(source.url) && !names.has(source.name.toLowerCase()),
    );
    next = [...next, ...extra];
    for (const source of extra) brief.add(source.id);
  }
  const taken = new Set(next.map((source) => source.url));
  next = next.map((source) => {
    const repaired = SOURCE_URL_REPAIRS[source.url];
    if (!repaired || taken.has(repaired)) return source;
    taken.delete(source.url);
    taken.add(repaired);
    return { ...source, url: repaired };
  });
  return { sources: next, briefSourceIds: [...brief], catalog: SOURCE_CATALOG };
}

export const DEFAULT_PREFS: Prefs = {
  topics: NEWS_TOPICS,
  concerns: [],
  sources: DESK_SOURCES,
  blockedHosts: [],
  boostKeywords: [],
  blockKeywords: [],
  tone: "plain",
  summaryLength: "standard",
  widgets: { news: true, day: true, markets: true, ideas: true, geo: true },
  llmBaseUrl: "http://127.0.0.1:11434/v1",
  llmModel: PREFERRED_MODEL,
  llmTimeoutSec: 600,
  holdingsNote: "",
  focalNote: "",
  displayName: "",
  density: "comfortable",
  accent: "theme",
  homeOrder: ["geo", "feeds", "rail"],
  pins: [],
  briefSourceIds: DESK_SOURCES.map((source) => source.id),
  showBriefSources: false,
  liveSearch: true,
  showNewsFilters: false,
  showNewsLayout: false,
  showSymbolLayout: false,
  showDayModel: false,
  showChatModel: false,
  showIdeasFilter: false,
  showHistoryLink: false,
  panelsStart: 1,
  topicCatalog: TOPIC_CATALOG,
  sourceCatalog: SOURCE_CATALOG,
  newsView: {
    mode: "standard",
    parts: {
      source: true,
      pin: true,
      score: true,
      summary: true,
      match: true,
      actions: true,
      why: true,
      mention: true,
    },
  },
  symbolView: {
    mode: "standard",
    parts: {
      name: true,
      price: true,
      change: true,
      bar: true,
      volume: true,
      chart: true,
      sector: true,
      scope: true,
      actions: true,
    },
  },
};

export { applyBriefHomeOrder, briefLayout, defaultBriefSections } from "./brief-order.ts";

export const SYMBOL_PATTERN = /^\^?[A-Z0-9.^=-]{1,32}$/;

const LEGACY_WATCHLIST = ["AAPL", "NVDA", "SPY", "QQQ", "BTC-USD"];

export const DEFAULT_WATCHLIST = ["NVDA", "AAPL", "MSFT", "GOOG", "AMZN", "TSM", "SPCX", "2222.SR", "META", "AVGO"];

export const MARKET_TAPE: { symbol: string; label: string }[] = [
  { symbol: "^GSPC", label: "S&P 500" },
  { symbol: "^DJI", label: "Dow 30" },
  { symbol: "^IXIC", label: "Nasdaq" },
  { symbol: "^RUT", label: "Russell 2000" },
  { symbol: "^TNX", label: "10-Year Bond" },
  { symbol: "^VIX", label: "VIX" },
  { symbol: "GC=F", label: "Gold" },
  { symbol: "BTC-USD", label: "Bitcoin USD" },
  { symbol: "CL=F", label: "Crude Oil" },
  { symbol: "FPACEBOUS-USD-TR.FGI", label: "US Private Equity" },
];

export function isLegacyWatchlist(symbols: string[]): boolean {
  if (symbols.length !== LEGACY_WATCHLIST.length) return false;
  const have = new Set(symbols.map((item) => item.toUpperCase()));
  return LEGACY_WATCHLIST.every((item) => have.has(item));
}

export function starterTasks(now = new Date().toISOString()): Task[] {
  return [
    { id: "starter-topics", title: "Name the topics this desk should favor", notes: "", recurrence: "once", doneOn: null, createdAt: now },
    { id: "starter-model", title: "Point the desk at the model on this Mac", notes: "", recurrence: "once", doneOn: null, createdAt: now },
  ];
}
