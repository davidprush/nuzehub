/**
 * Client-safe Transcripts snapshot shape and pure helpers.
 *
 * This module must never import node:* (or anything that does): the desk store
 * imports it in the browser bundle. The fs loaders live in ./snapshot.ts, which
 * only the host (youtube.server.ts) and tests import. See snapshot-core.test.ts.
 */
import type { ChannelRow, PlaylistRow, SettingRow, TranscriptItem, YoutubeStatus } from "./types.ts";
import { normalizeStatus, safeText } from "./status.ts";

export type Snapshot = {
  status: YoutubeStatus;
  channels: ChannelRow[];
  playlists: PlaylistRow[];
  items: TranscriptItem[];
  settings: SettingRow[];
  available: boolean;
  message?: string;
};

export const EMPTY_SNAPSHOT: Snapshot = {
  status: { schema: "sb-youtube-status/1", channels: 0, queue_depth: 0, whisper: false, oauth_connected: false },
  channels: [],
  playlists: [],
  items: [],
  settings: [],
  available: false,
};

export function snapshotFromNotes(items: TranscriptItem[], extra: Partial<Snapshot> = {}): Snapshot {
  const channels = new Map<string, ChannelRow>();
  for (const item of items) {
    if (!item.channel_id) continue;
    const source = item.origin === "one-off" ? "one-off" : "manual";
    const existing = channels.get(item.channel_id);
    if (existing) {
      if (!existing.sources.includes(source)) existing.sources.push(source);
    } else {
      channels.set(item.channel_id, {
        channel_id: item.channel_id,
        title: item.channel,
        platform: item.platform,
        sources: [source],
      });
    }
  }
  const byStatus: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  for (const item of items) {
    byStatus[item.status] = (byStatus[item.status] || 0) + 1;
    if (item.transcript_source) bySource[item.transcript_source] = (bySource[item.transcript_source] || 0) + 1;
  }
  return {
    // 1.2.16: whatever the CLI sent in extra.status is normalized here, so no object can reach a component as a child.
    status: normalizeStatus({
      schema: "sb-youtube-status/1",
      channels: channels.size,
      playlists: extra.playlists?.length ?? 0,
      notes_written: items.length,
      queue_depth: 0,
      by_status: byStatus,
      by_transcript_source: bySource,
      whisper: false,
      oauth_connected: false,
      paused: false,
      in_progress: false,
      ...extra.status,
    }),
    channels: [...channels.values()],
    playlists: extra.playlists ?? [],
    items,
    settings: extra.settings ?? defaultSettings(),
    available: true,
  };
}

export function defaultSettings(): SettingRow[] {
  return [
    { key: "retrieval.backfill", group: "aut", type: "choice:none|last_n|since|all", value: "last_n", default: "last_n", per_channel: true, help: "backfill depth" },
    { key: "retrieval.last_n", group: "aut", type: "int", value: 50, default: 50, per_channel: true, help: "videos per channel when backfill = last_n" },
    { key: "retrieval.whisper", group: "aut", type: "bool", value: false, default: false, per_channel: true, help: "local ASR fallback (off by default)" },
    { key: "retrieval.paused", group: "aut", type: "bool", value: false, default: false, per_channel: true, help: "pause all polling and backfill" },
    { key: "retrieval.languages", group: "aut", type: "list", value: ["en", "en-US", "en-GB"], default: ["en", "en-US", "en-GB"], per_channel: true, help: "caption languages, in order" },
    { key: "retrieval.poll_interval_h", group: "aut", type: "int", value: 6, default: 6, per_channel: false, help: "hours between polls" },
    { key: "rate.timeout_s", group: "cfg", type: "int", value: 30, default: 30, per_channel: false, help: "timeout for every network call" },
    // 1.2.7: the CFG rows that showed the layout faults (mirrors Second Brain's defaults).
    { key: "rate.backoff_max_s", group: "cfg", type: "int", value: 86400, default: 86400, per_channel: false, help: "longest wait after repeated rate-limit errors, in seconds" },
    { key: "sources.order", group: "cfg", type: "list", value: ["takeout", "manual", "opml", "ytsubs", "data-api"], default: ["takeout", "manual", "opml", "ytsubs", "data-api"], per_channel: false, help: "order the subscription sources are tried; earlier sources win on conflicts" },
    { key: "sources.manual.enabled", group: "cfg", type: "bool", value: true, default: true, per_channel: false, help: "manual channel list" },
    { key: "sources.manual.path", group: "cfg", type: "str", value: "", default: "", per_channel: false, help: "file with one channel URL per line (empty uses the Second Brain default)" },
    { key: "sources.takeout.enabled", group: "cfg", type: "bool", value: true, default: true, per_channel: false, help: "Google Takeout subscriptions.csv" },
    { key: "sources.data-api.enabled", group: "cfg", type: "bool", value: true, default: true, per_channel: false, help: "YouTube Data API" },
  ];
}

function plainList<T>(value: unknown, keep: (row: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const row of value) {
    if (row && typeof row === "object" && !Array.isArray(row)) {
      const kept = keep(row as Record<string, unknown>);
      if (kept) out.push(kept);
    }
  }
  return out;
}

function textList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(safeText).filter(Boolean) : [];
}

/**
 * 1.2.16: the API boundary for a whole snapshot (the browser runs every server answer and every persisted copy through it).
 * Unknown shapes become empty lists, dashes or the empty snapshot; the desk never receives an object where it draws text.
 */
export function normalizeSnapshot(raw: unknown): Snapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...EMPTY_SNAPSHOT };
  const s = raw as Record<string, unknown>;
  const channels = plainList<ChannelRow>(s.channels, (row) => {
    const channel_id = safeText(row.channel_id);
    if (!channel_id) return null;
    return {
      channel_id,
      title: safeText(row.title),
      url: safeText(row.url) || undefined,
      platform: safeText(row.platform) || "youtube",
      sources: textList(row.sources),
      paused: row.paused === true,
      removed: row.removed === true,
    };
  });
  const playlists = plainList<PlaylistRow>(s.playlists, (row) => {
    const playlist_id = safeText(row.playlist_id);
    if (!playlist_id) return null;
    return { ...(row as unknown as PlaylistRow), playlist_id, title: safeText(row.title), platform: safeText(row.platform) || "youtube", follow: row.follow === true };
  });
  const items = plainList<TranscriptItem>(s.items, (row) => {
    if (!safeText(row.video_id)) return null;
    const item = { ...(row as unknown as TranscriptItem) };
    item.video_id = safeText(row.video_id);
    item.item_id = safeText(row.item_id) || item.video_id;
    item.title = safeText(row.title);
    item.channel = safeText(row.channel);
    item.channel_id = safeText(row.channel_id);
    item.watch_url = safeText(row.watch_url);
    item.platform = safeText(row.platform) || "youtube";
    item.segments = plainList(row.segments, (seg) => ({ ...(seg as unknown as TranscriptItem["segments"][number]), text: safeText(seg.text), anchor: safeText(seg.anchor) }));
    return item;
  });
  const settings = plainList<SettingRow>(s.settings, (row) => (safeText(row.key) ? ({ ...(row as unknown as SettingRow), key: safeText(row.key) }) : null));
  return {
    status: normalizeStatus(s.status),
    channels,
    playlists,
    items,
    settings,
    available: s.available === true,
    message: typeof s.message === "string" ? s.message : undefined,
  };
}

export function emptySnapshot(message: string): Snapshot {
  return { ...EMPTY_SNAPSHOT, message };
}
