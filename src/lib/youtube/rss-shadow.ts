/**
 * Modular Plan Stage B2: the shadow comparator. SHADOW MODE ONLY and strictly read-only.
 *
 * Reads the public feeds of some channels and playlists through the native RSS discovery (./rss-discovery.ts) and compares
 * what it finds with the video list Second Brain's `brain` already discovered for the same channels/playlists. It returns a
 * structured report; it writes nothing (no vault, no data/, no state store, no files at all: this module imports no node:*
 * modules) and nothing in NuzeHub calls it yet.
 *
 * What counts as a difference (verdict "diff"):
 *   - a video the feed has and brain does not ("onlyNative"), or the other way round ("onlyBrain");
 *   - a field that differs on a video both have: title, channelId, channelTitle, published (YYYY-MM-DD), kind, playlistId.
 * What does not: a brain video older than the oldest entry of a full feed ("onlyBrainBeyondFeed": RSS only shows about the
 * newest 15, brain also backfills with yt-dlp / the Data API); native shorts when includeShorts is false (brain drops them
 * the same way, "filteredShorts"); a brain field that is empty (unknown); a brain kind other than video/short (live, members,
 * ... come from other methods than RSS); the order of the lists (reported as "orderMatches" only).
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { discoverSources, sourceKey, dateOnly } from "./rss-discovery.ts";
import type { DiscoverOptions, FeedError, FeedResult, FeedSource, FeedVideo } from "./rss-discovery.ts";

export const SHADOW_SCHEMA = "nuzehub-rss-shadow/1";
/** YouTube's feeds show about the 15 newest entries. */
export const DEFAULT_FEED_WINDOW = 15;

/** A brain video in any of the shapes NuzeHub meets: discovery rows (video_id, channel_title, ...) or transcript items (channel, ...). */
export type BrainVideoLike = Record<string, unknown>;

export type BrainVideo = {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  /** YYYY-MM-DD or "". */
  published: string;
  kind: string;
  playlistId: string | null;
};

export type ShadowField = "title" | "channelId" | "channelTitle" | "published" | "kind" | "playlistId";
export type FieldDiff = { videoId: string; field: ShadowField; native: string | null; brain: string | null };

export type ShadowInput = {
  sources: FeedSource[];
  /** One flat list (split per source here) or lists already keyed by "channel:UC..." / "playlist:PL...". */
  brain: BrainVideoLike[] | Record<string, BrainVideoLike[]>;
  /** Like Second Brain's include_shorts. Default true (compare everything the feed lists). */
  includeShorts?: boolean;
  /** Entries a full feed holds before older brain videos are expected to be missing. Default 15. */
  feedWindow?: number;
  fetch?: DiscoverOptions;
  /** Replace the network step (tests, recorded runs). Must return one result per source, in order. */
  discover?: (sources: FeedSource[], options: DiscoverOptions) => Promise<FeedResult[]>;
};

export type SourceVerdict = "match" | "diff" | "error";

export type SourceComparison = {
  source: FeedSource;
  key: string;
  verdict: SourceVerdict;
  native: { ok: boolean; count: number; elapsedMs: number; status: number; url: string; error: FeedError | null; skippedEntries: number; duplicates: number };
  brainCount: number;
  matched: string[];
  onlyNative: string[];
  onlyBrain: string[];
  onlyBrainBeyondFeed: string[];
  filteredShorts: string[];
  metadataDiffs: FieldDiff[];
  /** null when fewer than two videos matched. Informational only. */
  orderMatches: boolean | null;
};

export type ShadowReport = {
  schema: typeof SHADOW_SCHEMA;
  readOnly: true;
  verdict: SourceVerdict;
  sources: SourceComparison[];
  totals: {
    sources: number;
    match: number;
    diff: number;
    error: number;
    matched: number;
    onlyNative: number;
    onlyBrain: number;
    onlyBrainBeyondFeed: number;
    filteredShorts: number;
    metadataDiffs: number;
    elapsedMs: number;
  };
};

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Bring a brain row to one shape; null when it has no usable video id. */
export function normalizeBrainVideo(raw: BrainVideoLike): BrainVideo | null {
  if (!raw || typeof raw !== "object") return null;
  const videoId = str(raw.video_id) || str(raw.videoId);
  if (!videoId) return null;
  const pl = str(raw.playlist_id) || str(raw.playlistId);
  return {
    videoId,
    title: str(raw.title),
    channelId: str(raw.channel_id) || str(raw.channelId),
    channelTitle: str(raw.channel_title) || str(raw.channelTitle) || str(raw.channel),
    published: dateOnly(str(raw.published)),
    kind: str(raw.kind),
    playlistId: pl || null,
  };
}

/** Normalise rows; first row per video id wins (the same video may legitimately appear once per source, so dedupe after splitting). */
function dedupe(list: BrainVideo[]): BrainVideo[] {
  const seen = new Set<string>();
  return list.filter((v) => (seen.has(v.videoId) ? false : (seen.add(v.videoId), true)));
}
function normalizeAll(list: BrainVideoLike[]): BrainVideo[] {
  const out: BrainVideo[] = [];
  for (const raw of list) {
    const v = normalizeBrainVideo(raw);
    if (v) out.push(v);
  }
  return out;
}

function brainFor(source: FeedSource, brain: ShadowInput["brain"]): BrainVideo[] {
  if (!Array.isArray(brain)) return dedupe(normalizeAll(brain[sourceKey(source)] ?? []));
  const all = normalizeAll(brain);
  return dedupe(source.kind === "playlist" ? all.filter((v) => v.playlistId === source.id) : all.filter((v) => v.channelId === source.id && !v.playlistId));
}

function compareFields(n: FeedVideo, b: BrainVideo): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  const check = (field: ShadowField, native: string | null, brain: string | null) => {
    if (brain === null || brain === "") return; // brain does not know: not a difference
    if (native !== brain) diffs.push({ videoId: n.videoId, field, native, brain });
  };
  check("title", n.title, b.title);
  check("channelId", n.channelId, b.channelId);
  check("channelTitle", n.channelTitle, b.channelTitle);
  check("published", n.published, b.published);
  if (b.kind === "video" || b.kind === "short") check("kind", n.kind, b.kind);
  if (b.playlistId !== null) check("playlistId", n.playlistId, b.playlistId);
  return diffs;
}

function compareOne(result: FeedResult, brainAll: BrainVideo[], includeShorts: boolean, feedWindow: number): SourceComparison {
  const source = result.source;
  const base = { source, key: sourceKey(source), brainCount: brainAll.length };
  if (!result.ok) {
    return {
      ...base,
      verdict: "error",
      native: { ok: false, count: 0, elapsedMs: result.elapsedMs, status: result.error.status, url: result.url, error: result.error, skippedEntries: 0, duplicates: 0 },
      matched: [],
      onlyNative: [],
      onlyBrain: [],
      onlyBrainBeyondFeed: [],
      filteredShorts: [],
      metadataDiffs: [],
      orderMatches: null,
    };
  }
  const filteredShorts: string[] = [];
  const native: FeedVideo[] = [];
  for (const v of result.videos) {
    if (v.kind === "short" && !includeShorts) filteredShorts.push(v.videoId);
    else native.push(v);
  }
  const brainById = new Map(brainAll.map((v) => [v.videoId, v] as const));
  const nativeIds = new Set(native.map((v) => v.videoId));
  const shortIds = new Set(filteredShorts);
  const matched: string[] = [];
  const onlyNative: string[] = [];
  const metadataDiffs: FieldDiff[] = [];
  for (const v of native) {
    const b = brainById.get(v.videoId);
    if (!b) onlyNative.push(v.videoId);
    else {
      matched.push(v.videoId);
      metadataDiffs.push(...compareFields(v, b));
    }
  }
  const dates = result.videos.map((v) => v.published).filter((d) => d !== "");
  const oldest = dates.length ? dates.reduce((a, d) => (d < a ? d : a)) : "";
  const feedIsFull = result.videos.length >= feedWindow;
  const onlyBrain: string[] = [];
  const onlyBrainBeyondFeed: string[] = [];
  for (const b of brainAll) {
    if (nativeIds.has(b.videoId) || shortIds.has(b.videoId)) continue;
    if (feedIsFull && oldest !== "" && b.published !== "" && b.published < oldest) onlyBrainBeyondFeed.push(b.videoId);
    else onlyBrain.push(b.videoId);
  }
  const brainOrder = brainAll.map((v) => v.videoId).filter((id) => matched.includes(id));
  const orderMatches = matched.length < 2 ? null : brainOrder.every((id, i) => id === matched[i]);
  const clean = onlyNative.length === 0 && onlyBrain.length === 0 && metadataDiffs.length === 0;
  return {
    ...base,
    verdict: clean ? "match" : "diff",
    native: { ok: true, count: native.length, elapsedMs: result.elapsedMs, status: result.status, url: result.url, error: null, skippedEntries: result.skipped, duplicates: result.duplicates },
    matched,
    onlyNative,
    onlyBrain,
    onlyBrainBeyondFeed,
    filteredShorts,
    metadataDiffs,
    orderMatches,
  };
}

/** Compare already-fetched native results with brain's lists. Pure: no I/O. */
export function compareFeeds(results: FeedResult[], brain: ShadowInput["brain"], options: { includeShorts?: boolean; feedWindow?: number } = {}): ShadowReport {
  const includeShorts = options.includeShorts ?? true;
  const feedWindow = options.feedWindow ?? DEFAULT_FEED_WINDOW;
  const sources = results.map((r) => compareOne(r, brainFor(r.source, brain), includeShorts, feedWindow));
  const sum = (f: (c: SourceComparison) => number) => sources.reduce((a, c) => a + f(c), 0);
  const count = (v: SourceVerdict) => sources.filter((c) => c.verdict === v).length;
  const verdict: SourceVerdict = count("error") > 0 ? "error" : count("diff") > 0 ? "diff" : "match";
  return {
    schema: SHADOW_SCHEMA,
    readOnly: true,
    verdict,
    sources,
    totals: {
      sources: sources.length,
      match: count("match"),
      diff: count("diff"),
      error: count("error"),
      matched: sum((c) => c.matched.length),
      onlyNative: sum((c) => c.onlyNative.length),
      onlyBrain: sum((c) => c.onlyBrain.length),
      onlyBrainBeyondFeed: sum((c) => c.onlyBrainBeyondFeed.length),
      filteredShorts: sum((c) => c.filteredShorts.length),
      metadataDiffs: sum((c) => c.metadataDiffs.length),
      elapsedMs: sum((c) => c.native.elapsedMs),
    },
  };
}

/** Run the shadow check: fetch every source's feed (GET only) and compare with brain's list. Writes nothing. */
export async function runRssShadow(input: ShadowInput): Promise<ShadowReport> {
  const discover = input.discover ?? discoverSources;
  const results = await discover(input.sources, input.fetch ?? {});
  return compareFeeds(results, input.brain, { includeShorts: input.includeShorts, feedWindow: input.feedWindow });
}
