/**
 * Modular Plan Stage B13 (YTT Stage 5): pure logic for the YTT Advanced view (saved searches, source health, queue detail).
 *
 * It only reshapes what the YouTube port already returned (loadSnapshot and loadSavedSearches, through client.ts and the
 * host): no I/O, no node:* imports, no brain, no Automate (AUT) code. Anything malformed (a saved-searches file that is not
 * a list, entries that are not objects, odd status fields) becomes a clean row, a count of skipped entries or an empty
 * state, never a crash. The component (src/components/desk/ytt-advanced.tsx) draws what these functions return.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { buildRail, cleanText, rowMeta, scopeItems, statusInfo, type StatusTone } from "./inbox.ts";
import type { Snapshot } from "./snapshot-core.ts";
import { normalizeRun, runSummary, safeNumber, safeText } from "./status.ts";
import type { FetcherHealth, TranscriptFilters } from "./types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---- saved searches ----

export type SavedSearchRow = { id: string; name: string; summary: string; filters: TranscriptFilters };
export type SavedSearchList = { rows: SavedSearchRow[]; skipped: number };

const FILTER_TEXT: Array<[keyof TranscriptFilters, string]> = [
  ["query", "text"], ["channel", "channel"], ["dateFrom", "from"], ["dateTo", "to"], ["source", "source"],
  ["language", "language"], ["origin", "origin"], ["platform", "platform"],
];

/** Only the filter fields the search form knows, each with the right type; everything else is dropped. */
export function cleanFilters(raw: unknown): TranscriptFilters {
  const f = isRecord(raw) ? raw : {};
  const out: TranscriptFilters = {};
  for (const [key] of FILTER_TEXT) {
    const text = cleanText(f[key]);
    if (text) (out as Record<string, unknown>)[key] = text;
  }
  const min = safeNumber(f.durationMinS);
  const max = safeNumber(f.durationMaxS);
  if (min !== null && min >= 0) out.durationMinS = min;
  if (max !== null && max >= 0) out.durationMaxS = max;
  if (Array.isArray(f.tags)) {
    const tags = f.tags.map(cleanText).filter(Boolean);
    if (tags.length) out.tags = tags;
  }
  if (f.sort === "relevance" || f.sort === "date") out.sort = f.sort;
  return out;
}

const mins = (s: number) => Math.round(s / 60) + " min";

/** "text: lagoon · channel: Harbor Notes · 5 min to 30 min · tags: tides, ports · newest first"; "all transcripts" when empty. */
export function filterSummary(filters: TranscriptFilters): string {
  const parts: string[] = [];
  for (const [key, label] of FILTER_TEXT) {
    const value = filters[key];
    if (typeof value === "string" && value) parts.push(label + ": " + value);
  }
  const { durationMinS: min, durationMaxS: max } = filters;
  if (min !== undefined && max !== undefined) parts.push(mins(min) + " to " + mins(max));
  else if (min !== undefined) parts.push("at least " + mins(min));
  else if (max !== undefined) parts.push("up to " + mins(max));
  if (filters.tags?.length) parts.push("tags: " + filters.tags.join(", "));
  if (filters.sort === "relevance") parts.push("best match first");
  return parts.length ? parts.join(" · ") : "all transcripts";
}

/** Whatever loadSavedSearches handed back (normally the parsed data/youtube-searches.json list) as rows; entries that are
 * not objects are skipped and counted, a missing name reads "Untitled search", ids stay unique. A non-list gives no rows. */
export function savedSearchRows(raw: unknown): SavedSearchList {
  if (!Array.isArray(raw)) return { rows: [], skipped: 0 };
  const rows: SavedSearchRow[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  raw.forEach((entry, index) => {
    if (!isRecord(entry)) { skipped++; return; }
    let id = cleanText(safeText(entry.id)) || "search-" + (index + 1);
    while (seen.has(id)) id += "-" + (index + 1);
    seen.add(id);
    const filters = cleanFilters(entry.filters);
    rows.push({ id, name: cleanText(safeText(entry.name)) || "Untitled search", summary: filterSummary(filters), filters });
  });
  return { rows, skipped };
}

// ---- source health ----

export type SourceHealthRow = {
  key: string;
  kind: "channel" | "playlist";
  label: string;
  total: number;
  queued: number;
  issues: number;
  state: string;
  tone: StatusTone;
};

/** One row per channel and playlist the rail shows: its transcripts, how many wait in the queue (queued or retrying), how
 * many could not be fetched (no captions, restricted, error), and one plain state word. */
export function sourceHealth(snapshot: Snapshot): SourceHealthRow[] {
  const rail = buildRail(snapshot);
  return [...rail.channels, ...rail.playlists].map((entry) => {
    const items = scopeItems(snapshot, entry.key);
    let queued = 0, issues = 0, done = 0;
    for (const item of items) {
      const status = item.status;
      if (status === "pending" || status === "retry") queued++;
      else if (status === "no-captions" || status === "restricted" || status === "error") issues++;
      else if (status === "done") done++;
    }
    const kind = entry.kind === "playlist" ? "playlist" : "channel";
    let state = "OK", tone: StatusTone = "ok";
    if (entry.paused) { state = "Paused"; tone = "wait"; }
    else if (items.length === 0) { state = "No transcripts yet"; tone = "wait"; }
    else if (issues > 0 && done === 0 && queued === 0) { state = "Needs attention"; tone = "warn"; }
    else if (queued > 0) { state = "Catching up"; tone = "wait"; }
    else if (issues > 0) { state = "Some missing"; tone = "warn"; }
    return { key: entry.key, kind, label: entry.label, total: items.length, queued, issues, state, tone };
  });
}

export type FetcherRow = { key: string; name: string; group: string; state: string; tone: StatusTone; failures: number | null; lastOk: string };

const GROUPS: Array<["fetchers" | "instances" | "sources", string]> = [["fetchers", "fetcher"], ["instances", "instance"], ["sources", "source"]];

/** The fetcher / instance / source health the engine reports in its status (sb-youtube-status/1), if any. */
export function fetcherHealth(status: unknown, when: (iso: string) => string = (iso) => iso): FetcherRow[] {
  const s = isRecord(status) ? status : {};
  const rows: FetcherRow[] = [];
  for (const [field, group] of GROUPS) {
    const table = s[field];
    if (!isRecord(table)) continue;
    for (const [name, raw] of Object.entries(table)) {
      const h: FetcherHealth = isRecord(raw) ? (raw as FetcherHealth) : {};
      const error = cleanText(safeText(h.last_error_class));
      const lastOk = cleanText(safeText(h.last_ok));
      const failures = safeNumber(h.failures);
      let state = "OK", tone: StatusTone = "ok";
      if (h.cooling_down === true) { state = "Cooling down"; tone = "wait"; }
      else if (error) { state = error; tone = "warn"; }
      else if (!lastOk) { state = "No report yet"; tone = "wait"; }
      rows.push({ key: field + ":" + name, name: cleanText(name) || name, group, state, tone, failures, lastOk: lastOk ? when(lastOk) : "—" });
    }
  }
  return rows;
}

// ---- queue detail ----

export type QueueRow = { item_id: string; title: string; channel: string; label: string; tone: StatusTone };
export type QueueDetail = {
  depth: number;
  running: string;
  backoff: string;
  lastRun: string;
  byStatus: Array<{ key: string; label: string; count: number; tone: StatusTone }>;
  waiting: QueueRow[];
  issues: QueueRow[];
};

const ORDER = ["pending", "retry", "error", "no-captions", "restricted", "done"];

/** The queue as words and rows: depth and state from the engine's status, a count per transcript status, and the inbox
 * transcripts still waiting (queued, retrying) or not fetched (error, no captions, restricted), newest first. */
export function queueDetail(snapshot: Snapshot, when?: (iso: string) => string): QueueDetail {
  const status = isRecord(snapshot.status) ? snapshot.status : {};
  const depth = safeNumber(status.queue_depth) ?? 0;
  const running = status.in_progress === true ? "Running" : status.paused === true ? "Paused" : "Idle";
  const backoff = cleanText(safeText(status.backoff)) || "—";
  const run = normalizeRun(status.last_run);
  const lastRun = run ? runSummary(run, when) : "No run yet";
  const counts = new Map<string, number>();
  const raw = isRecord(status.by_status) ? status.by_status : {};
  for (const [key, n] of Object.entries(raw)) {
    const num = safeNumber(n);
    if (num !== null && num > 0) counts.set(key, num);
  }
  if (counts.size === 0) for (const item of snapshot.items) counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
  const rank = (k: string) => { const i = ORDER.indexOf(k); return i < 0 ? ORDER.length : i; };
  const byStatus = [...counts.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([key, count]) => {
      const info = statusInfo({ status: key } as never);
      return { key, label: info.label, count, tone: info.tone };
    });
  const row = (item: Snapshot["items"][number]): QueueRow => {
    const meta = rowMeta(item);
    return { item_id: item.item_id, title: meta.title, channel: meta.channel, label: meta.statusLabel, tone: meta.statusTone };
  };
  const all = scopeItems(snapshot, "all");
  const waiting = all.filter((item) => item.status === "pending" || item.status === "retry").map(row);
  const issues = all.filter((item) => item.status === "error" || item.status === "no-captions" || item.status === "restricted").map(row);
  return { depth, running, backoff, lastRun, byStatus, waiting, issues };
}
