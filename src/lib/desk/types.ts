import type { ParaFolder } from "@/lib/brain/types";

export type AiTaskId =
  | "brief"
  | "briefChat"
  | "news"
  | "newsNote"
  | "dayOrder"
  | "daySteps"
  | "ideasDraft"
  | "ideasVary"
  | "ideasSupport"
  | "markets"
  | "marketsNews"
  | "brainTags"
  | "brainDistill"
  | "brainCompose"
  | "brainAsk";

export type AiTaskSetting = {
  instruction: string;
  temperature: number | null;
  maxTokens: number | null;
  includeTopics: boolean;
  includeConcerns: boolean;
  includeFocus: boolean;
  includeHoldings: boolean;
};

export type StoredAi = {
  customSystem?: string;
  temperature?: number;
  maxTokens?: number;
  tasks?: Partial<Record<AiTaskId, Partial<AiTaskSetting>>>;
};

export type NewsPart = "source" | "pin" | "score" | "summary" | "match" | "actions" | "why" | "mention";
export type NewsViewMode = "compact" | "standard" | "detail" | "custom";
export type NewsView = {
  mode: NewsViewMode;
  parts: Record<NewsPart, boolean>;
};
export type SymbolPart = "name" | "price" | "change" | "bar" | "volume" | "chart" | "sector" | "scope" | "actions";
export type SymbolViewMode = "compact" | "standard" | "detail" | "custom";
export type SymbolView = {
  mode: SymbolViewMode;
  parts: Record<SymbolPart, boolean>;
};
export type Tone = "plain" | "direct" | "warm";
export type SummaryLength = "brief" | "standard" | "deep";
export type Recurrence = "once" | "daily" | "weekly";
export type TaskPriority = "none" | "low" | "normal" | "high";
export type ViewId = "ops" | "brief" | "chat" | "news" | "geo" | "pts" | "day" | "markets" | "ideas" | "brain" | "transcripts" | "history" | "automate" | "settings";
export type IdeaKind = "blog" | "vlog";
export type RangeKey = "5d" | "1mo" | "6mo";
export type Density = "comfortable" | "compact";
export type AccentName = "theme" | "blue" | "green" | "purple" | "orange" | "pink";
export type HomeBlock = "geo" | "feeds" | "rail";

export type Pin = { id: string; title: string; url: string };

export type Topic = { id: string; name: string; weight: number };
export type Source = { id: string; name: string; url: string; enabled: boolean };

export type NewsVote = {
  url: string;
  title: string;
  summary: string;
  vote: 1 | -1;
  at: string;
  why: string;
  source: string;
  publishedAt: string | null;
};

export type TimelineHeadline = {
  title: string;
  url: string;
  source: string;
  summary: string;
  why: string;
  publishedAt: string | null;
};

export type TimelineQuote = {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  currency: string;
};

export type TimelineEntry = {
  id: string;
  at: string;
  brief: string;
  headlines: TimelineHeadline[];
  markets: TimelineQuote[];
  /** Present when the entry was saved from Chat. */
  chat?: ChatTurn[];
};

export type LinkKind = "article" | "youtube" | "rumble" | "x" | "social";

export type SavedLink = {
  id: string;
  url: string;
  title: string;
  kind: LinkKind;
  note: string;
  author: string;
  at: string;
};

export type XAccount = {
  handle: string;
  name: string;
  linkedAt: string;
};

export type MapPin = {
  id: string;
  lon: number;
  lat: number;
  title: string;
  note: string;
  at: string;
};

export type MapPlacement = {
  url: string;
  countryId: string;
};

export type MapArticle = {
  url: string;
  title: string;
  countryId: string;
  lon: number;
  lat: number;
  source: string;
};

export type MapSnapshot = {
  id: string;
  at: string;
  pins: MapPin[];
  placements: MapPlacement[];
  articles: MapArticle[];
};

export type Task = {
  id: string;
  title: string;
  notes: string;
  recurrence: Recurrence;
  doneOn: string | null;
  createdAt: string;
  priority?: TaskPriority;
  due?: string | null;
};

export type FocusSession = {
  taskId: string | null;
  label: string;
  endsAt: number;
};

export type CalEvent = {
  id: string;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
};

export type Idea = {
  id: string;
  kind: IdeaKind;
  title: string;
  body: string;
  rating: -1 | 0 | 1;
  saved: boolean;
  createdAt: string;
  sourceUrl?: string;
};

export type NewsClipping = {
  id: string;
  title: string;
  url: string;
  source: string;
  text: string;
  at: string;
};

export type SymbolHit = {
  symbol: string;
  name: string;
  kind: string;
  exchange: string;
};

export type PriceAlert = {
  id: string;
  symbol: string;
  direction: "above" | "below";
  price: number;
};

export type AutomationActionKind = "breaking-news" | "refresh-news" | "write-brief" | "save-history" | "price-move" | "reminder" | "hazard-quake" | "hazard-volcano" | "hazard-storm" | "auto-archive";

export type AutomationAction = {
  id: string;
  kind: AutomationActionKind;
  /** Comma-separated words. Empty means this filter is not used. */
  keywords: string;
  topicIds: string[];
  sourceIds: string[];
  /** Only stories published inside this many hours. 0 means no age limit. */
  withinHours: number;
  /** Absolute percent move that counts for a price-move action. */
  thresholdPct: number;
  message: string;
  /** Hazard alerts: quake magnitude, storm wind (kt, 0 = any), or volcano level 1 minor / 2 moderate / 3 major. */
  minMagnitude?: number;
  /** Hazard alerts: empty = anywhere; words matched against the place ("japan, chile"); or "lat,lon,radiusKm". */
  region?: string;
  /** Auto-save: minimum News rank score (the "Score N.N" on News). */
  minScore?: number;
  /** Auto-save: Brain folder for new notes. Default resources (30 Resources in the vault). */
  para?: ParaFolder;
  /** Auto-save: ask the model for a short analysis when the full text could not be read. Off by default. */
  analyzeMissing?: boolean;
  /** Auto-save: most model analyses in one run. */
  maxAnalyses?: number;
  /** Auto-save: most article pages fetched (and saved) in one run. */
  maxSaves?: number;
};

export type AutomationMode = "interval" | "clock" | "once";

export type Automation = {
  id: string;
  name: string;
  enabled: boolean;
  mode: AutomationMode;
  everyMinutes: number;
  /** Local time HH:MM for clock mode. */
  time: string;
  /** Weekdays, 0 Sunday through 6 Saturday. Empty means every day. */
  days: number[];
  /** datetime-local value for once mode. */
  onceAt: string;
  /** Optional active window, HH:MM. Empty means no bound. */
  windowStart: string;
  windowEnd: string;
  notify: boolean;
  actions: AutomationAction[];
  lastRunAt: string | null;
  lastNote: string;
  seenUrls: string[];
};

export type AutomationNotice = {
  id: string;
  at: string;
  automationId: string;
  title: string;
  body: string;
};

export type Prefs = {
  topics: Topic[];
  concerns: string[];
  sources: Source[];
  blockedHosts: string[];
  boostKeywords: string[];
  blockKeywords: string[];
  tone: Tone;
  summaryLength: SummaryLength;
  widgets: { news: boolean; day: boolean; markets: boolean; ideas: boolean; geo: boolean };
  llmBaseUrl: string;
  llmModel: string;
  llmTimeoutSec: number;
  holdingsNote: string;
  focalNote: string;
  displayName: string;
  density: Density;
  accent: AccentName;
  homeOrder: HomeBlock[];
  pins: Pin[];
  briefSourceIds: string[];
  /** When true, the panel is open. Omitted or false means hidden. */
  showBriefSources: boolean;
  /** When false, the brief does not call the live news index. Omitted means on. */
  liveSearch?: boolean;
  /** When true, the News time and topic filters are open. Omitted means hidden. */
  showNewsFilters?: boolean;
  /** When true, the News article-view controls are open. Omitted means hidden. */
  showNewsLayout?: boolean;
  /** When true, the Markets symbol-view controls are open. Omitted means hidden. */
  showSymbolLayout?: boolean;
  /** When true, the Day model instructions are open. Omitted means hidden. */
  showDayModel?: boolean;
  /** When true, the Chat model instructions are open. Omitted means hidden. */
  showChatModel?: boolean;
  /** When true, the Ideas sort and kind filters are open. Omitted means hidden. */
  showIdeasFilter?: boolean;
  /** When true, the History save-a-link form is open. Omitted means hidden. */
  showHistoryLink?: boolean;
  /** Once this is 1, the first collapsed-panel pass has already run. */
  panelsStart?: number;
  /** Drag order of section ids, keyed by page. Omitted ids keep their default place. */
  sectionOrder?: Partial<Record<string, string[]>>;
  /** Once this reaches TOPIC_CATALOG, new default topics are not added back. */
  topicCatalog?: number;
  /** Once this reaches SOURCE_CATALOG, new default feeds are not added back. */
  sourceCatalog?: number;
  /** Which pieces of a News card are on, and which preset last set them. */
  newsView?: NewsView;
  /** Which pieces of a Markets symbol card are on, and which preset last set them. */
  symbolView?: SymbolView;
  ai?: StoredAi;
  /** Once this is 1, the one-time switch to the HUD theme has run. Switching back in Settings sticks. */
  hudCatalog?: number;
  /** Globe layers and render quality. Omitted fields fall back to GLOBE_DEFAULTS. */
  globe?: Partial<GlobePrefs>;
  /** Market data sources in fallback order. Omitted or unknown entries fall back to DEFAULT_MARKET_SOURCES (market-sources.ts). */
  marketSources?: { id: string; enabled: boolean }[];
  /**
   * Optional cloud model providers in fallback order (after the local engines). All off by default;
   * a provider is only used once enabled here AND a key is saved on the host. See cloud-llm.ts.
   */
  aiProviders?: { id: string; enabled: boolean; model: string }[];
};

export type GlobeLayerId = "heat" | "points" | "pins" | "arcs" | "rings" | "exchanges" | "terminator" | "graticule";
export type GlobeQuality = "photo" | "tactical" | "flat";
export type GlobePrefs = {
  layers: Record<GlobeLayerId, boolean>;
  quality: GlobeQuality;
  autoRotate: boolean;
};

export type Story = {
  id: string;
  title: string;
  url: string;
  feedUrl: string;
  summary: string;
  publishedAt: string | null;
};

export type FeedError = { url: string; message: string };

export type Quote = {
  symbol: string;
  currency: string;
  price: number;
  change: number;
  changePct: number;
  volume: number | null;
  points: { t: number; close: number }[];
  priceHint?: number;
  name?: string | null;
  kind?: string | null;
  exchange?: string | null;
  sector?: string | null;
  industry?: string | null;
  scope?: string | null;
  error?: string;
  /** Market source that served this quote (see market-sources.ts). */
  source?: string | null;
  /** True when a later source in the chain served it because an earlier one failed or could not map it. */
  fallback?: boolean;
  /** True when the source gave a price but little or no chart history. */
  partial?: boolean;
};

export type ModelStatus = {
  state: "idle" | "checking" | "online" | "offline";
  detail: string;
  checkedAt: number | null;
  models: string[];
};

export type PreferenceAspect = "freshness" | "sources" | "markets" | "topics" | "other";

export type PreferenceExample = {
  id: string;
  at: string;
  task: "brief" | "briefChat";
  aspect: PreferenceAspect;
  verdict: "up" | "down";
  note: string;
  prompt: string;
  output: string;
};

export type SavedBrief = { text: string; at: string } | null;
export type ChatTurn = { role: "user" | "assistant"; content: string };

export type ChatLog = {
  id: string;
  title: string;
  at: string;
  turns: ChatTurn[];
};
