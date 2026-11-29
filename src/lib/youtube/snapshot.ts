/** Load a read-only Transcripts snapshot from fixtures or by scanning vault notes. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { noteToItem } from "./notes.ts";
import type { ChannelRow, PlaylistRow, SettingRow, TranscriptItem, YoutubeStatus } from "./types.ts";

export type Snapshot = {
  status: YoutubeStatus;
  channels: ChannelRow[];
  playlists: PlaylistRow[];
  items: TranscriptItem[];
  settings: SettingRow[];
  available: boolean;
  message?: string;
};

const EMPTY: Snapshot = {
  status: { schema: "sb-youtube-status/1", channels: 0, queue_depth: 0, whisper: false, oauth_connected: false },
  channels: [],
  playlists: [],
  items: [],
  settings: [],
  available: false,
};

function walk(root: string, rel = ""): string[] {
  const dir = rel ? join(root, rel) : root;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const child = rel ? `${rel}/${name}` : name;
    const full = join(root, child);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) out.push(...walk(root, child));
    else if (name.endsWith(".md")) out.push(child);
  }
  return out;
}

export function loadNotesFromVault(dir: string): TranscriptItem[] {
  return walk(dir)
    .map((rel) => {
      try {
        return noteToItem(readFileSync(join(dir, rel), "utf8"), rel.replace(/\\/g, "/"));
      } catch {
        return null;
      }
    })
    .filter((item): item is TranscriptItem => Boolean(item));
}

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
    status: {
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
    },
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
    { key: "sources.takeout.enabled", group: "cfg", type: "bool", value: true, default: true, per_channel: false, help: "Google Takeout subscriptions.csv" },
    { key: "sources.data-api.enabled", group: "cfg", type: "bool", value: true, default: true, per_channel: false, help: "YouTube Data API" },
  ];
}

export function loadFixtureSnapshot(dir: string): Snapshot {
  const tryNotes = (folder: string): TranscriptItem[] => {
    try {
      return loadNotesFromVault(folder);
    } catch {
      return [];
    }
  };
  let items = tryNotes(join(dir, "notes"));
  if (!items.length) items = tryNotes(dir);
  let extra: Partial<Snapshot> = {};
  try {
    extra = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8")) as Partial<Snapshot>;
  } catch {
    /* optional sidecar */
  }
  if (!items.length && !extra.items?.length) return { ...EMPTY, message: "No fixture notes found." };
  return snapshotFromNotes(extra.items?.length ? extra.items : items, extra);
}

export function emptySnapshot(message: string): Snapshot {
  return { ...EMPTY, message };
}
