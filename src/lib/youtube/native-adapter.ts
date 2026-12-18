/**
 * Modular Plan Stage B9: the native adapter, the YouTube port (port.ts) over NuzeHub's own engine (native-engine.ts).
 * Since Stage B14 it is YTT's only adapter (the brain adapter and cli.ts were removed), whatever NUZEHUB_YT_ENGINE says.
 * It never starts brain.
 *
 *   loadSnapshot     the transcript notes (vault notes root under NUZEHUB_VAULT, else data/youtube/transcripts) + the state
 *                    database's channels, playlists, queue counts, last run, cool-down (Backoff) and settings
 *   loadTranscript   a note's lines, else the stored lines in the state database
 *   runAction        sync (RUN NOW; same result lines as 1.3.5), add / remove (channel id, /channel/ URL, playlist id or URL),
 *                    pause / resume / retry, set / unset, preset-last-50, refresh, grab (one video now). Imports and auth are
 *                    Second Brain features: they answer with a clear line and change nothing.
 *   saved searches   data/youtube-searches.json, exactly as the brain adapter kept them
 *
 * Host concerns (the data folder, the settings reader, the search file) are injected; access checks stay in the host.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NativeEngine, expandHome, parseSourceRef, parseVideoRef, type NativeEngineOptions } from "./native-engine.ts";
import type { YoutubeStateStore } from "./state-store.ts";
import { backoffText } from "./queue.ts";
import { defaultSettings, loadFixtureSnapshot, loadNotesFromVault, snapshotFromNotes, type Snapshot } from "./snapshot.ts";
import type { ChannelRow, PlaylistRow, RunRecord, SavedSearch, SettingRow, TranscriptItem, YoutubeStatus } from "./types.ts";
import type { YouTubeActionInput, YouTubeActionResult, YouTubePort } from "./port.ts";
import { anchorFor, watchUrl } from "./captions-parse.ts";

export type NativeAdapterDeps = NativeEngineOptions & {
  /** data/youtube-searches.json (host: under process.cwd()). */
  searchFile: string;
  /** Offline fixture folder (NUZEHUB_YOUTUBE_FIXTURES, as the removed brain adapter read it). */
  fixtureDir?: () => string | null;
};

export const NOT_IN_NATIVE = " is a Second Brain feature: NuzeHub's own YouTube engine does not offer it (nothing was changed).";

type Row = Record<string, unknown>;
const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** A YTT "set" value as the store keeps it: true/false, numbers, JSON lists, comma lists for list settings, else the text. */
export function parseSettingValue(key: string, raw: string): unknown {
  const v = String(raw ?? "").trim();
  if (v === "true" || v === "false") return v === "true";
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith("[") && v.endsWith("]")) {
    try {
      const j = JSON.parse(v);
      if (Array.isArray(j)) return j.map((x) => String(x));
    } catch {
      /* plain text */
    }
  }
  if (/(languages|order|fallback)$/.test(key)) return v.split(",").map((x) => x.trim()).filter(Boolean);
  return v;
}

function envFixtureDir(): string | null {
  const dir = process.env.NUZEHUB_YOUTUBE_FIXTURES;
  return dir && dir.trim() ? expandHome(dir.trim()) : null;
}

export function createNativeYouTubePort(deps: NativeAdapterDeps): YouTubePort {
  const engine = new NativeEngine(deps);
  const fixtureDir = deps.fixtureDir ?? envFixtureDir;
  const SEARCH_FILE = deps.searchFile;

  function notes(store: YoutubeStateStore | null): TranscriptItem[] {
    let dir: string;
    try {
      dir = engine.notesDir(store);
    } catch {
      return [];
    }
    return existsSync(dir) ? loadNotesFromVault(dir) : [];
  }

  function runRecord(r: Row | null): RunRecord | null {
    if (!r) return null;
    return { id: n(r.id), kind: text(r.kind), dry_run: Number(r.dry_run ?? 0) === 1, started: text(r.started) || null, finished: text(r.finished) || null, channels: n(r.channels), found: n(r.found), queued: n(r.queued), errors: n(r.errors) };
  }

  function settingsRows(store: YoutubeStateStore): SettingRow[] {
    const g = store.settingsFor("global");
    return defaultSettings().map((row) => (Object.hasOwn(g, row.key) ? { ...row, value: g[row.key] as SettingRow["value"] } : row));
  }

  function snapshotFrom(store: YoutubeStateStore | null, items: TranscriptItem[]): Snapshot {
    if (!store) return snapshotFromNotes(items);
    const counts = store.counts();
    const chans = store.channels({ includeRemoved: true });
    const watched = chans.filter((c) => c.watched === true);
    const pls = store.playlists();
    const cool = engine.cooldownNow(store);
    const g = store.settingsFor("global");
    const fetchers: NonNullable<YoutubeStatus["fetchers"]> = {};
    for (const [k, h] of Object.entries(engine.controller(store).toFetcherHealthMap())) fetchers[k.replace(/^fetch:/, "")] = h;
    const status: YoutubeStatus = {
      channels: watched.length,
      playlists: pls.filter((p) => Number(p.follow ?? 0) === 1).length,
      notes_written: items.length,
      queue_depth: (counts.pending ?? 0) + (counts.retry ?? 0),
      by_status: counts,
      by_transcript_source: store.byTranscriptSource(),
      last_run: runRecord(store.lastRun()),
      in_progress: engine.busy(store),
      backoff: backoffText(cool),
      paused: g["retrieval.paused"] === true,
      fetchers,
    };
    const playlists: PlaylistRow[] = pls.map((p) => ({ playlist_id: text(p.playlist_id), title: text(p.title), channel_id: text(p.channel_id) || undefined, follow: Number(p.follow ?? 0) === 1, origin: (text(p.origin) || undefined) as PlaylistRow["origin"], platform: text(p.platform) || "youtube" }));
    const snap = snapshotFromNotes(items, { status, playlists, settings: settingsRows(store) });
    const byId = new Map<string, ChannelRow>(snap.channels.map((c) => [c.channel_id, c]));
    for (const c of watched) {
      const id = text(c.channel_id);
      const prev = byId.get(id);
      byId.set(id, { channel_id: id, title: text(c.title) || prev?.title || id, url: text(c.url) || undefined, platform: text(c.platform) || "youtube", sources: Array.isArray(c.sources) ? (c.sources as string[]) : prev?.sources ?? [], paused: Number(c.paused ?? 0) === 1 });
    }
    snap.channels = [...byId.values()];
    return snap;
  }

  async function loadSnapshot(): Promise<Snapshot> {
    const fixtures = fixtureDir();
    if (fixtures) return loadFixtureSnapshot(fixtures);
    const store = engine.openIfPresent();
    try {
      return snapshotFrom(store, notes(store));
    } finally {
      store?.close();
    }
  }

  async function loadTranscript(id: string): Promise<TranscriptItem | null> {
    const snap = await loadSnapshot();
    const found = snap.items.find((item) => item.item_id === id || item.video_id === id);
    if (found?.segments.length || fixtureDir()) return found ?? null;
    const store = engine.openIfPresent();
    if (!store) return found ?? null;
    try {
      const vid = id.startsWith("youtube:") ? id.slice(8) : id;
      const row = store.video(vid);
      if (!row) return found ?? null;
      const segs = store.segments(vid);
      return {
        schema: "sb-youtube-transcript/1", item_id: "youtube:" + vid, platform: text(row.platform) || "youtube", video_id: vid, ulid: text(row.ulid) || undefined,
        title: text(row.title) || vid, channel: text(row.channel_title), channel_id: text(row.channel_id), published: text(row.published) || undefined,
        duration_s: n(row.duration_s) ?? undefined, watch_url: watchUrl(vid), status: (text(row.status) || "pending") as TranscriptItem["status"],
        transcript_source: text(row.transcript_source) || undefined, language: text(row.language) || undefined, captions: (text(row.captions_kind) || "") as TranscriptItem["captions"],
        fetched: text(row.fetched) || undefined, origin: (text(row.origin) || "subscribed") as TranscriptItem["origin"], playlist_id: text(row.playlist_id) || null,
        note_rel: text(row.note_rel) || undefined, note_exists: false,
        segments: segs.map((s) => ({ idx: s.idx, anchor: anchorFor(s.idx), start_ms: s.start_ms, end_ms: s.end_ms ?? s.start_ms, t: Math.floor(s.start_ms / 1000), url: watchUrl(vid, Math.floor(s.start_ms / 1000)), text: s.text })),
      };
    } finally {
      store.close();
    }
  }

  function withStore<T>(fn: (store: YoutubeStateStore) => T): T {
    const store = engine.open();
    try {
      return fn(store);
    } finally {
      store.close();
    }
  }

  async function act(action: YouTubeActionInput): Promise<{ ok: boolean; message: string }> {
    switch (action.type) {
      case "sync": {
        const r = await engine.pass({ channel: action.channel, limit: action.limit });
        return { ok: r.state !== "busy", message: r.message };
      }
      case "refresh":
        return { ok: true, message: "Refreshed." };
      case "add": {
        const ref = parseSourceRef(action.ref);
        if (!ref) return { ok: false, message: "The native engine needs a channel id (UC...), a /channel/ URL, a playlist id or a playlist URL; nothing was added." };
        return withStore((s) => {
          if (ref.kind === "channel") {
            const isNew = s.manualAdd(ref.id, { url: "https://www.youtube.com/channel/" + ref.id });
            return { ok: true, message: isNew ? "Added channel " + ref.id + "." : "Channel " + ref.id + " is already followed." };
          }
          s.upsertPlaylist(ref.id, { follow: true, origin: "playlist" });
          return { ok: true, message: "Following playlist " + ref.id + "." };
        });
      }
      case "remove": {
        return withStore((s) => {
          const c = s.findChannel(action.ref);
          if (c) return { ok: true, message: s.manualRemove(String(c.channel_id)) ? "Removed channel " + text(c.title || c.channel_id) + "." : "That channel was not followed." };
          const ref = parseSourceRef(action.ref);
          if (ref?.kind === "playlist") {
            s.upsertPlaylist(ref.id, { follow: false });
            return { ok: true, message: "Stopped following playlist " + ref.id + "." };
          }
          return { ok: false, message: "No followed channel or playlist matches that; nothing was removed." };
        });
      }
      case "pause":
      case "resume": {
        const on = action.type === "pause";
        return withStore((s) => {
          if (action.channel) {
            const c = s.findChannel(action.channel);
            if (!c) return { ok: false, message: "No followed channel matches that." };
            s.setChannelPaused(String(c.channel_id), on);
            return { ok: true, message: (on ? "Paused " : "Resumed ") + text(c.title || c.channel_id) + "." };
          }
          s.setSetting("global", "", "retrieval.paused", on);
          return { ok: true, message: on ? "Retrieval paused." : "Retrieval resumed." };
        });
      }
      case "retry": {
        return withStore((s) => {
          const c = action.channel ? s.findChannel(action.channel) : null;
          if (action.channel && !c) return { ok: false, message: "No followed channel matches that." };
          const k = s.retryFailed(c ? String(c.channel_id) : "");
          return { ok: true, message: k + " video" + (k === 1 ? "" : "s") + " queued to retry." };
        });
      }
      case "set": {
        return withStore((s) => {
          if (action.channel) {
            const c = s.findChannel(action.channel);
            if (!c) return { ok: false, message: "No followed channel matches that." };
            s.setSetting("channel", String(c.channel_id), action.key, parseSettingValue(action.key, action.value));
          } else s.setSetting("global", "", action.key, parseSettingValue(action.key, action.value));
          return { ok: true, message: action.key + " set." };
        });
      }
      case "unset": {
        return withStore((s) => {
          const c = s.findChannel(action.channel);
          if (!c) return { ok: false, message: "No followed channel matches that." };
          const id = String(c.channel_id);
          const keys = action.key ? [action.key] : Object.keys(s.settingsFor("channel", id));
          let k = 0;
          for (const key of keys) if (s.deleteSetting("channel", id, key)) k++;
          return { ok: true, message: k ? "Channel setting" + (k === 1 ? "" : "s") + " cleared." : "Nothing to clear." };
        });
      }
      case "preset-last-50":
        return withStore((s) => {
          s.setSetting("global", "", "retrieval.backfill", "last_n");
          s.setSetting("global", "", "retrieval.last_n", 50);
          return { ok: true, message: "retrieval.last_n set." };
        });
      case "grab": {
        const vid = parseVideoRef(action.url);
        const langsFor = action.languages ? (parseSettingValue("retrieval.languages", action.languages) as string[]) : null;
        if (!vid) {
          // Stage B12: one playlist (a playlist link): discovery of that playlist only, then its due videos, capped at first.
          const src = parseSourceRef(action.url);
          if (!src || src.kind !== "playlist") return { ok: false, message: "That is not a YouTube video or playlist link; nothing was grabbed." };
          const rp = await engine.pass({ targets: [{ scope: "playlist", key: src.id }], limit: action.first && action.first > 0 ? action.first : undefined, kind: "grab", captionOverrides: langsFor && langsFor.length ? { languages: langsFor } : undefined });
          return { ok: rp.state !== "busy", message: rp.message };
        }
        withStore((s) => s.addVideo({ video_id: vid }, { origin: "one-off", discoveredBy: "grab" }));
        const langs = action.languages ? (parseSettingValue("retrieval.languages", action.languages) as string[]) : null;
        const r = await engine.pass({ videoIds: [vid], captionOverrides: langs && langs.length ? { languages: langs } : undefined });
        return { ok: r.state !== "busy", message: r.message };
      }
      case "import-takeout":
      case "import-opml":
      case "import-list":
        return { ok: false, message: "Importing subscriptions" + NOT_IN_NATIVE };
      case "auth":
        return { ok: false, message: "YouTube sign-in" + NOT_IN_NATIVE };
      default:
        return { ok: false, message: "That action is not known." };
    }
  }

  async function runAction(action: YouTubeActionInput): Promise<YouTubeActionResult> {
    const fixtures = fixtureDir();
    if (fixtures) return { ok: true, message: "Fixture mode: " + action.type + " recorded (no network).", snapshot: loadFixtureSnapshot(fixtures) };
    let res: { ok: boolean; message: string };
    try {
      res = await act(action);
    } catch (e) {
      res = { ok: false, message: "The native YouTube engine could not do that: " + (e instanceof Error ? e.message : String(e)).slice(0, 200) };
    }
    return { ok: res.ok, message: res.message, snapshot: await loadSnapshot() };
  }

  function loadSavedSearches(): SavedSearch[] {
    try {
      if (!existsSync(SEARCH_FILE)) return [];
      const raw = JSON.parse(readFileSync(SEARCH_FILE, "utf8"));
      return Array.isArray(raw) ? (raw as SavedSearch[]) : [];
    } catch {
      return [];
    }
  }

  function saveSavedSearches(searches: SavedSearch[]): SavedSearch[] {
    mkdirSync(path.dirname(SEARCH_FILE), { recursive: true });
    writeFileSync(SEARCH_FILE, JSON.stringify(searches, null, 2), { mode: 0o600 });
    return searches;
  }

  return { id: "native", loadSnapshot, loadTranscript, runAction, loadSavedSearches, saveSavedSearches };
}
