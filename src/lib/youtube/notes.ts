/** Parse Second Brain YouTube vault notes (front matter + timestamped transcript lines). Read-only. */
import { getPlatform } from "./platforms.ts";
import type { CaptionsKind, Origin, TranscriptItem, TranscriptSegment, VideoStatus } from "./types.ts";

const SEGMENT_RE =
  /^-\s*\[(\d{1,2}:\d{2}(?::\d{2})?)\]\((https?:[^)\s]+)\)\s*(.*?)(?:\s+\^(s\d{4}))?\s*$/;

export function splitFrontMatter(text: string): { meta: Record<string, unknown>; body: string } {
  const src = text.replace(/^\uFEFF/, "");
  if (!src.startsWith("---\n") && !src.startsWith("---\r\n")) return { meta: {}, body: src };
  const end = src.indexOf("\n---", 4);
  if (end < 0) return { meta: {}, body: src };
  const raw = src.slice(4, end).replace(/\r/g, "");
  const body = src.slice(end + 4).replace(/^\r?\n/, "");
  return { meta: parseSimpleYaml(raw), body };
}

function parseSimpleYaml(raw: string): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  for (const line of raw.split("\n")) {
    const m = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    meta[m[1]] = coerce(m[2]);
  }
  return meta;
}

function coerce(value: string): unknown {
  const v = value.trim();
  if (v === "" || v === "null" || v === "~") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (v.startsWith("[") && v.endsWith("]")) {
    try {
      return JSON.parse(v.replace(/'/g, '"'));
    } catch {
      return v
        .slice(1, -1)
        .split(",")
        .map((part) => part.trim().replace(/^['"]|['"]$/g, ""))
        .filter(Boolean);
    }
  }
  return v.replace(/^['"]|['"]$/g, "");
}

function str(meta: Record<string, unknown>, key: string, fallback = ""): string {
  const value = meta[key];
  return value == null ? fallback : String(value);
}

function tagsOf(meta: Record<string, unknown>): string[] {
  const value = meta.tags;
  if (Array.isArray(value)) return value.map((item) => String(item).toLowerCase());
  if (typeof value === "string" && value.trim()) return value.split(/[\s,]+/).map((item) => item.toLowerCase());
  return [];
}

function originOf(meta: Record<string, unknown>): Origin {
  const value = str(meta, "origin");
  if (value === "one-off" || value === "playlist" || value === "subscribed") return value;
  return tagsOf(meta).includes("one-off") ? "one-off" : "subscribed";
}

function parseClock(clock: string): number {
  const parts = clock.split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function parseSegments(body: string, watchUrl: string, platform = "youtube"): TranscriptSegment[] {
  const helper = getPlatform(platform);
  const segments: TranscriptSegment[] = [];
  for (const line of body.split(/\r?\n/)) {
    const m = SEGMENT_RE.exec(line.trim());
    if (!m) continue;
    const t = parseClock(m[1]);
    const idx = m[4] ? Number(m[4].slice(1)) : segments.length;
    const anchor = m[4] || `s${String(idx).padStart(4, "0")}`;
    const url = m[2] || helper.watchUrl(watchUrlId(watchUrl), t);
    segments.push({ idx, anchor, start_ms: t * 1000, end_ms: t * 1000, t, url, text: m[3].trim() });
  }
  return segments;
}

function watchUrlId(watchUrl: string): string {
  try {
    return new URL(watchUrl).searchParams.get("v") || "";
  } catch {
    return "";
  }
}

export function isYoutubeNote(meta: Record<string, unknown>, rel = ""): boolean {
  const item = str(meta, "item_id");
  const source = str(meta, "source");
  const platform = str(meta, "platform");
  if (item.startsWith("youtube:") || item.startsWith("rumble:")) return true;
  if (source === "youtube-transcripts") return true;
  if (platform === "youtube" || platform === "rumble") return Boolean(str(meta, "video_id") || str(meta, "watch_url"));
  if (/30 Resources\/YouTube\//.test(rel) && str(meta, "video_id")) return true;
  return false;
}

export function noteToItem(text: string, rel = ""): TranscriptItem | null {
  const { meta, body } = splitFrontMatter(text);
  if (!isYoutubeNote(meta, rel) && !str(meta, "video_id")) return null;
  // Channel MOCs have no watch_url / item_id.
  if (!str(meta, "video_id") && !str(meta, "item_id") && !str(meta, "watch_url")) return null;
  const platform = str(meta, "platform", "youtube") || "youtube";
  const videoId = str(meta, "video_id") || str(meta, "item_id").split(":").slice(1).join(":");
  if (!videoId) return null;
  const helper = getPlatform(platform);
  const watch = str(meta, "watch_url") || str(meta, "url") || helper.watchUrl(videoId);
  const segments = parseSegments(body, watch, platform);
  const origin = originOf(meta);
  const status: VideoStatus = segments.length ? "done" : "no-captions";
  const captionsRaw = str(meta, "captions");
  const captions: CaptionsKind = captionsRaw === "manual" || captionsRaw === "auto" ? captionsRaw : "";
  return {
    schema: "sb-youtube-transcript/1",
    item_id: str(meta, "item_id") || `${platform}:${videoId}`,
    platform,
    video_id: videoId,
    ulid: str(meta, "id") || undefined,
    title: str(meta, "title") || rel.replace(/^.*\//, "").replace(/\.md$/, ""),
    channel: str(meta, "channel"),
    channel_id: str(meta, "channel_id"),
    published: str(meta, "published") || undefined,
    duration: str(meta, "duration") || undefined,
    duration_s: typeof meta.duration_s === "number" ? meta.duration_s : parseDuration(str(meta, "duration")),
    watch_url: watch,
    status,
    transcript_source: str(meta, "transcript_source") || undefined,
    language: str(meta, "language") || undefined,
    captions,
    fetched: str(meta, "fetched") || undefined,
    origin,
    playlist: str(meta, "playlist") || undefined,
    playlist_id: str(meta, "playlist_id") || null,
    note_rel: rel || undefined,
    note_exists: true,
    privacy: str(meta, "privacy", "local") || "local",
    tags: tagsOf(meta),
    source: str(meta, "source") || "youtube-transcripts",
    segments,
  };
}

export function parseDuration(value: string): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const parts = value.split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

export function itemText(item: TranscriptItem): string {
  return item.segments.map((seg) => seg.text).join(" ");
}
