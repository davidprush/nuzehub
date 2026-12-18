/**
 * Modular Plan Stage B10 (YTT Stage 2): pure logic for the Transcripts inbox shell (rail | list | reader).
 *
 * It only reshapes the Snapshot the YouTube port already returned (loadSnapshot): no I/O, no node:* imports, no brain,
 * no Automate (AUT) code. The component (src/components/desk/ytt-inbox.tsx) draws what these functions return.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import type { Snapshot } from "./snapshot-core.ts";
import type { TranscriptItem } from "./types.ts";

/** "all", "ch:<channel_id>" or "pl:<playlist_id>". */
export type InboxScope = string;
export const ALL_SCOPE: InboxScope = "all";

export const channelScope = (channelId: string): InboxScope => "ch:" + channelId;
export const playlistScope = (playlistId: string): InboxScope => "pl:" + playlistId;

export type RailEntry = {
  key: InboxScope;
  kind: "all" | "channel" | "playlist";
  label: string;
  count: number;
  paused?: boolean;
};

export type Rail = { all: RailEntry; channels: RailEntry[]; playlists: RailEntry[] };

/** One line of text: collapsed whitespace, trimmed. */
export function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

const byLabel = (a: RailEntry, b: RailEntry) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }) || a.key.localeCompare(b.key);

/** The left rail: "All" plus every channel and playlist with its transcript count. Removed channels are not listed. */
export function buildRail(snapshot: Snapshot): Rail {
  const perChannel = new Map<string, number>();
  const perPlaylist = new Map<string, number>();
  for (const item of snapshot.items) {
    if (item.channel_id) perChannel.set(item.channel_id, (perChannel.get(item.channel_id) ?? 0) + 1);
    if (item.playlist_id) perPlaylist.set(item.playlist_id, (perPlaylist.get(item.playlist_id) ?? 0) + 1);
  }
  const channels: RailEntry[] = snapshot.channels
    .filter((channel) => !channel.removed)
    .map((channel) => ({
      key: channelScope(channel.channel_id),
      kind: "channel" as const,
      label: cleanText(channel.title) || channel.channel_id,
      count: perChannel.get(channel.channel_id) ?? 0,
      paused: channel.paused === true,
    }))
    .sort(byLabel);
  const playlists: RailEntry[] = snapshot.playlists
    .map((playlist) => ({
      key: playlistScope(playlist.playlist_id),
      kind: "playlist" as const,
      label: cleanText(playlist.title) || playlist.playlist_id,
      count: perPlaylist.get(playlist.playlist_id) ?? 0,
    }))
    .sort(byLabel);
  return { all: { key: ALL_SCOPE, kind: "all", label: "All", count: snapshot.items.length }, channels, playlists };
}

/** Every key the rail can select, in the order it is drawn. */
export function railKeys(rail: Rail): InboxScope[] {
  return [rail.all.key, ...rail.channels.map((e) => e.key), ...rail.playlists.map((e) => e.key)];
}

/** A scope the snapshot no longer has (a removed channel, a reload with other data) falls back to "All". */
export function resolveScope(snapshot: Snapshot, scope: InboxScope): InboxScope {
  return railKeys(buildRail(snapshot)).includes(scope) ? scope : ALL_SCOPE;
}

const sortStamp = (item: TranscriptItem): string => cleanText(item.published) || cleanText(item.fetched) || "";

/** The middle list: the items of one scope, newest first (ties by title), so the order never jumps between renders. */
export function scopeItems(snapshot: Snapshot, scope: InboxScope): TranscriptItem[] {
  let rows = snapshot.items;
  if (scope.startsWith("ch:")) rows = rows.filter((item) => item.channel_id === scope.slice(3));
  else if (scope.startsWith("pl:")) rows = rows.filter((item) => item.playlist_id === scope.slice(3));
  return [...rows].sort((a, b) => sortStamp(b).localeCompare(sortStamp(a)) || cleanText(a.title).localeCompare(cleanText(b.title)) || a.item_id.localeCompare(b.item_id));
}

/** The selected row: the chosen id when it is in this scope, else the first row, else none. */
export function activeItem(rows: TranscriptItem[], itemId: string | null): TranscriptItem | null {
  return rows.find((row) => row.item_id === itemId) ?? rows[0] ?? null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-10" or "2026-11-10T08:00:00Z" -> "Nov 10, 2026"; anything else is shown as written. */
export function shortDate(value: unknown): string {
  const text = cleanText(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (!m) return text;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return text;
  return MONTHS[month - 1] + " " + Number(m[3]) + ", " + m[1];
}

export type StatusTone = "ok" | "warn" | "wait";

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  done: { label: "Transcript", tone: "ok" },
  pending: { label: "Queued", tone: "wait" },
  retry: { label: "Retrying", tone: "wait" },
  "no-captions": { label: "No captions", tone: "warn" },
  restricted: { label: "Restricted", tone: "warn" },
  error: { label: "Error", tone: "warn" },
};

export function statusInfo(item: TranscriptItem): { label: string; tone: StatusTone } {
  return STATUS[item.status] ?? { label: cleanText(item.status) || "Unknown", tone: "wait" };
}

/** What a list row and the reader header show, from one place. */
export function rowMeta(item: TranscriptItem) {
  const status = statusInfo(item);
  return {
    title: cleanText(item.title) || cleanText(item.video_id) || "Untitled",
    channel: cleanText(item.channel) || "Unknown channel",
    date: shortDate(item.published),
    duration: cleanText(item.duration),
    statusLabel: status.label,
    statusTone: status.tone,
    source: cleanText(item.transcript_source),
    language: cleanText(item.language),
    origin: cleanText(item.origin),
    lines: item.segments.length,
  };
}

/** Arrow/Home/End movement through a list of keys; null when the key is not a movement key or there is nothing to move to. */
export function nextKey(keys: string[], current: string | null, pressed: string): string | null {
  if (keys.length === 0) return null;
  const at = current === null ? -1 : keys.indexOf(current);
  if (pressed === "Home") return keys[0];
  if (pressed === "End") return keys[keys.length - 1];
  if (pressed === "ArrowDown") return keys[Math.min(keys.length - 1, at + 1)];
  if (pressed === "ArrowUp") return keys[Math.max(0, at <= 0 ? 0 : at - 1)];
  return null;
}
