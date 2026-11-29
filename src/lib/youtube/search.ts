/** Advanced and quick search over transcript items. Pure, offline, fixture-friendly. */
import { itemText } from "./notes.ts";
import { firstMatchAnchor, matchQuery, parseQuery } from "./query.ts";
import type { SearchHit, TranscriptFilters, TranscriptItem } from "./types.ts";

function inDate(published: string | undefined, from?: string, to?: string): boolean {
  if (!published) return !from && !to;
  const day = published.slice(0, 10);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

function inDuration(seconds: number | undefined, min?: number, max?: number): boolean {
  if (min == null && max == null) return true;
  if (seconds == null) return false;
  if (min != null && seconds < min) return false;
  if (max != null && seconds > max) return false;
  return true;
}

function hasTags(have: string[] | undefined, wanted?: string[]): boolean {
  if (!wanted?.length) return true;
  const set = new Set((have ?? []).map((tag) => tag.toLowerCase()));
  return wanted.every((tag) => set.has(tag.toLowerCase()));
}

function scoreItem(item: TranscriptItem, query: string): number {
  if (!query.trim()) return 1;
  const title = item.title.toLowerCase();
  const q = query.trim().toLowerCase().replace(/\b(AND|OR|NOT)\b/g, "").replace(/["()]/g, " ").trim();
  if (!q) return 1;
  if (title === q) return 0;
  if (title.startsWith(q)) return 1;
  if (title.includes(q)) return 2;
  if (item.channel.toLowerCase().includes(q)) return 3;
  if (itemText(item).toLowerCase().includes(q)) return 4;
  return 5;
}

export function filterItems(items: TranscriptItem[], filters: TranscriptFilters): TranscriptItem[] {
  const node = parseQuery(filters.query ?? "");
  return items.filter((item) => {
    if (filters.channel) {
      const ch = filters.channel.toLowerCase();
      if (item.channel.toLowerCase() !== ch && item.channel_id.toLowerCase() !== ch) return false;
    }
    if (!inDate(item.published, filters.dateFrom, filters.dateTo)) return false;
    if (!inDuration(item.duration_s, filters.durationMinS, filters.durationMaxS)) return false;
    if (filters.source && (item.transcript_source || "") !== filters.source) return false;
    if (filters.language && (item.language || "") !== filters.language) return false;
    if (filters.origin && item.origin !== filters.origin) return false;
    if (filters.platform && item.platform !== filters.platform) return false;
    if (!hasTags(item.tags, filters.tags)) return false;
    return matchQuery(node, {
      title: item.title,
      transcript: itemText(item),
      channel: item.channel,
      tags: item.tags ?? [],
    });
  });
}

export function searchTranscripts(items: TranscriptItem[], filters: TranscriptFilters = {}): SearchHit[] {
  const filtered = filterItems(items, filters);
  const query = filters.query ?? "";
  const hits: SearchHit[] = filtered.map((item) => {
    const match = query.trim() ? firstMatchAnchor(query, item.segments, item.title) : null;
    return {
      item_id: item.item_id,
      video_id: item.video_id,
      title: item.title,
      channel: item.channel,
      published: item.published,
      anchor: match?.anchor,
      snippet: match?.snippet,
      watch_url: item.watch_url,
      platform: item.platform,
      score: scoreItem(item, query),
    };
  });
  const sort = filters.sort ?? (query.trim() ? "relevance" : "date");
  hits.sort((a, b) => {
    if (sort === "date") return (b.published || "").localeCompare(a.published || "") || a.title.localeCompare(b.title);
    return a.score - b.score || (b.published || "").localeCompare(a.published || "");
  });
  return hits;
}
