/**
 * Modular Plan Stage B9: NuzeHub's native YouTube engine (NUZEHUB_YT_ENGINE=native, opt-in; the brain engine stays the default).
 *
 * One pass, the way Second Brain's "brain youtube sync" does it, built only from the earlier Phase B modules:
 *   discovery    B2 rss-discovery.ts (channel / playlist Atom feeds), every feed request through the B3 gate ("rss")
 *   politeness   B3 cooldown.ts CooldownController kept in the state database (spacing, hourly caps, exponential cool-downs);
 *                nothing is requested while a method cools down, and RUN NOW holds back exactly like 1.3.5 when YouTube has the
 *                transcript fetchers cooling down ("Paused by YouTube - ... No pass was started, so no attempts were used.")
 *   captions     B4 captions-chain.ts (yt-dlp when it is installed, innertube ANDROID -> IOS, watch page, bare timedtext)
 *   state        B5 state-store.ts (data/youtube/state.sqlite; queue, segments, runs, settings, cool-downs)
 *   notes        B5 note-writer.ts: Second Brain's vault layout under NUZEHUB_VAULT when it is set, else
 *                data/youtube/transcripts/; David's front matter, tags, privacy, "## Summary" and his own "## " sections are kept
 *
 * One pass at a time across processes (RUN NOW in the server functions and the host scheduler): a lease row in the state
 * database's meta table, taken in one transaction. Every database write is one transaction and every note write is atomic,
 * so a crash or kill leaves the last committed state. Never starts brain (or any process other than an installed yt-dlp).
 *
 * Settings (environment, then .env.local, then .env): NUZEHUB_VAULT (notes in the vault), NUZEHUB_YT_INNERTUBE_CLIENT
 * (ANDROID default, IOS or WEB), NUZEHUB_YT_TEST_ORIGIN (tests only: a loopback http origin that stands in for youtube.com).
 * Per-video settings come from the state database (global < playlist < channel): retrieval.languages, retrieval.fetcher_order,
 * retrieval.fetchers_enabled, retrieval.innertube_client, retrieval.max_retries, retrieval.paused, rate.*.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { YoutubeStateStore, type VideoRow } from "./state-store.ts";
import { CooldownController, classifyMessage, classifyPlayability, configFromRateSettings, inspectResponse, makeFailure, type CooldownConfig, type CooldownStore, type YtErrorClass, type YtFailure } from "./cooldown.ts";
import { CAPTION_METHODS, fetchKeyFor, runCaptionChain, type CaptionOutcome, type CaptionSettings, type FailurePolicy, type FetchLike as CaptionFetchLike, type YtDlpPort } from "./captions-chain.ts";
import { YtDlpAdapter } from "./captions-ytdlp.ts";
import { CHANNEL_ID_RE, PLAYLIST_ID_RE, VIDEO_ID_RE, fetchFeed, type FeedError, type FeedResult, type FeedSource, type FetchLike as FeedFetchLike } from "./rss-discovery.ts";
import { NoteWriter, resolveNotesLayout, SB_NOTES_DEFAULTS, type NotesLayout, type NotesPrefs } from "./note-writer.ts";
import type { NoteVideo } from "./note-format.ts";
import { pausedMessage, syncMessage, type Cooldown } from "./queue.ts";

export const NATIVE_ENGINE_SCHEMA = "nuzehub-youtube-native/1";
export const RSS_METHOD = "rss";
export const LOCK_KEY = "native_pass_lock";
export const LOCK_MAX_MS = 30 * 60_000;
export const DEFAULT_MAX_VIDEOS = 20;
export const DEFAULT_MAX_RETRIES = 5;
/** The caption methods' cool-down keys ("fetch:<method>", as Second Brain keys fetcher health). */
export const CAPTION_KEYS: readonly string[] = CAPTION_METHODS.map((m) => fetchKeyFor(m));

export type SettingReader = (name: string) => string | undefined;
export type Target = { scope: "channel" | "playlist"; key: string };

export type NativeEngineOptions = {
  /** NuzeHub's data folder (the one data/instance.json lives in). */
  dataDir: string;
  /** The state database (default <dataDir>/youtube/state.sqlite). */
  dbPath?: string;
  /** Environment + .env.local + .env reader (default: process.env only). */
  setting?: SettingReader;
  now?: () => number;
  /** fetch for feeds and captions (default globalThis.fetch). */
  fetch?: typeof fetch;
  /** The optional yt-dlp adapter; undefined = auto-detect on PATH, null = never use yt-dlp. */
  ytdlp?: YtDlpPort | null;
  /** Cool-down overrides (tests); the database's rate.* settings come first, these win. */
  cooldown?: CooldownConfig;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Videos a pass fetches at most (default 20); a scheduled run of one target uses the same cap. */
  maxVideos?: number;
  log?: (line: string) => void;
};

export type PassOptions = {
  /** Only this channel (an id, @handle or title the store knows). */
  channel?: string;
  /** Only these sources (the host scheduler passes its one target). */
  targets?: Target[];
  /** Only these videos (grab); no discovery. */
  videoIds?: string[];
  limit?: number;
  signal?: AbortSignal;
  /** runs row kind (default "sync"); record=false leaves the runs table to the caller (the host scheduler has its own row). */
  kind?: string;
  record?: boolean;
  /** An open store to use (the host scheduler's); default: open and close one. */
  store?: YoutubeStateStore;
  /** Caption settings for this pass only (a grab's languages); nothing is saved. */
  captionOverrides?: CaptionSettings;
};

export type PassReport = {
  schema: typeof NATIVE_ENGINE_SCHEMA;
  /** "ran" | "paused" (retrieval.paused) | "cooling" (YouTube has the fetchers cooling down) | "busy" (another pass) */
  state: "ran" | "paused" | "cooling" | "busy";
  cooldown: Cooldown | null;
  channels: number;
  feeds: number;
  found: number;
  queued: number;
  errors: number;
  feedErrors: string[];
  transcripts: { written: number; errors: number; retry: number; no_captions: number; restricted: number; attempted: number };
  notesWritten: number;
  notes: string[];
  requests: number;
  runId: number | null;
  /** The RUN NOW line, formatted exactly as NuzeHub 1.3.5 formats Second Brain's sync report. */
  message: string;
};

/** The B3 classifiers as the caption chain's failure policy (same as the B4 test kit's b3Policy). */
export const NATIVE_POLICY: FailurePolicy = {
  makeFailure: (cls, init) => makeFailure(cls as YtErrorClass, init),
  inspectResponse: (res, opts) => inspectResponse(res, opts),
  classifyPlayability: (status, reason) => classifyPlayability(status, reason),
  classifyMessage: (text) => classifyMessage(text),
};

const isoZ = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** "~/x" -> $HOME/x; anything not absolute after that is refused by the note layout. */
export function expandHome(p: string): string {
  const v = p.trim();
  if (v === "~") return homedir();
  if (v.startsWith("~/")) return join(homedir(), v.slice(2));
  return v;
}

/** A loopback http(s) origin for tests, else null (never a public host). */
export function testOrigin(raw: string | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    const loop = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
    return loop && (u.protocol === "http:" || u.protocol === "https:") ? u.origin : null;
  } catch {
    return null;
  }
}

/** A channel id, a /channel/UC... URL, a playlist id or a ?list= URL -> a feed source; null when it is neither. */
export function parseSourceRef(ref: string): FeedSource | null {
  const t = String(ref ?? "").trim();
  if (CHANNEL_ID_RE.test(t)) return { kind: "channel", id: t };
  if (PLAYLIST_ID_RE.test(t)) return { kind: "playlist", id: t };
  try {
    const u = new URL(t);
    const list = u.searchParams.get("list");
    if (list && PLAYLIST_ID_RE.test(list)) return { kind: "playlist", id: list };
    const m = /\/channel\/(UC[0-9A-Za-z_-]{22})(?:\/|$)/.exec(u.pathname);
    if (m) return { kind: "channel", id: m[1] };
    const feed = u.searchParams.get("channel_id");
    if (feed && CHANNEL_ID_RE.test(feed)) return { kind: "channel", id: feed };
  } catch {
    /* not a URL */
  }
  return null;
}

/** A video id from a watch / youtu.be / shorts / live URL or a bare 11-character id; null otherwise. */
export function parseVideoRef(ref: string): string | null {
  const t = String(ref ?? "").trim();
  if (VIDEO_ID_RE.test(t)) return t;
  try {
    const u = new URL(t);
    const host = u.hostname.toLowerCase();
    const v = u.searchParams.get("v");
    if (v && VIDEO_ID_RE.test(v)) return v;
    const parts = u.pathname.split("/").filter(Boolean);
    if (host === "youtu.be" && parts[0] && VIDEO_ID_RE.test(parts[0])) return parts[0];
    if ((parts[0] === "shorts" || parts[0] === "live" || parts[0] === "embed") && parts[1] && VIDEO_ID_RE.test(parts[1])) return parts[1];
  } catch {
    /* not a URL */
  }
  return null;
}

const asList = (v: unknown): string[] | undefined => {
  if (Array.isArray(v)) return v.map((x) => String(x));
  if (typeof v === "string" && v.trim()) return v.split(",").map((x) => x.trim()).filter(Boolean);
  return undefined;
};
const asBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : undefined);
const asNum = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : undefined);

/** Feed result -> B3 failure (null when the feed answered). A missing channel / playlist is the target's, not the method's. */
export function feedFailure(r: FeedResult): YtFailure | null {
  if (r.ok) return null;
  const e: FeedError = r.error;
  const map: Record<string, YtErrorClass> = {
    "rate-limited": "rate-limited", auth: "auth", "not-found": "not-found", timeout: "timeout", unreachable: "unreachable", offline: "offline",
    "bad-payload": "bad-payload", "too-large": "bad-payload", "invalid-ref": "bad-payload", http: e.status >= 500 ? "transient" : "http-error",
  };
  const cls = map[e.kind] ?? "unknown";
  const scope = e.kind === "not-found" || e.kind === "invalid-ref" ? "video" : undefined;
  return makeFailure(cls, { message: "rss: " + e.message, status: e.status, scope });
}

export class NativeEngine {
  readonly dataDir: string;
  readonly dbPath: string;
  private readonly setting: SettingReader;
  private readonly clock: () => number;
  private readonly opts: NativeEngineOptions;

  constructor(opts: NativeEngineOptions) {
    this.opts = opts;
    this.dataDir = resolve(opts.dataDir);
    this.dbPath = resolve(opts.dbPath ?? join(this.dataDir, "youtube", "state.sqlite"));
    this.setting = opts.setting ?? ((name) => process.env[name]);
    this.clock = opts.now ?? Date.now;
  }

  hasDatabase(): boolean {
    return existsSync(this.dbPath);
  }

  /** Open (and create / migrate) the state database. */
  open(): YoutubeStateStore {
    return new YoutubeStateStore({ path: this.dbPath, now: this.clock });
  }

  /** The database when it exists, else null (reads never create it). */
  openIfPresent(): YoutubeStateStore | null {
    return this.hasDatabase() ? this.open() : null;
  }

  private prefs(store: YoutubeStateStore | null): Partial<NotesPrefs> {
    const g = store ? store.settingsFor("global") : {};
    const out: Partial<NotesPrefs> = {};
    if (typeof g["notes.root"] === "string") out.root = g["notes.root"] as string;
    if (typeof g["notes.one_off_folder"] === "string") out.one_off_folder = g["notes.one_off_folder"] as string;
    const gp = asBool(g["notes.group_playlists"]);
    if (gp !== undefined) out.group_playlists = gp;
    const cn = asBool(g["notes.channel_notes"]);
    if (cn !== undefined) out.channel_notes = cn;
    return out;
  }

  /** Where notes go: Second Brain's layout in NUZEHUB_VAULT when it is set, else data/youtube/transcripts/. */
  layout(store: YoutubeStateStore | null = null): NotesLayout {
    const vault = expandHome(this.setting("NUZEHUB_VAULT") ?? "");
    return resolveNotesLayout({ env: { NUZEHUB_VAULT: vault }, dataDir: this.dataDir, prefs: this.prefs(store) });
  }

  /** The folder the transcript notes are in (the vault's notes root, or data/youtube/transcripts). */
  notesDir(store: YoutubeStateStore | null = null): string {
    const l = this.layout(store);
    return l.mode === "vault" ? join(l.base, l.prefs.root || SB_NOTES_DEFAULTS.root) : l.base;
  }

  controller(store: YoutubeStateStore): CooldownController {
    const g = store.settingsFor("global");
    const rate: Record<string, number> = {};
    for (const k of ["min_interval_s", "jitter_s", "max_per_hour", "backoff_base_s", "backoff_max_s", "timeout_s"]) {
      const n = asNum(g["rate." + k]);
      if (n !== undefined) rate[k] = n;
    }
    const cfg: CooldownConfig = { ...configFromRateSettings(rate), methods: [...CAPTION_KEYS], ...(this.opts.cooldown ?? {}) };
    return new CooldownController(cfg, { store: store.cooldownStore() as unknown as CooldownStore, now: this.clock, sleep: this.opts.sleep, random: this.opts.random });
  }

  /** The 1.3.5 RUN NOW hold-back: the whole chain cools down, or every caption method does. */
  cooldownNow(store: YoutubeStateStore): Cooldown {
    const keys = this.ytdlp() ? CAPTION_KEYS : CAPTION_KEYS.filter((k) => k !== fetchKeyFor("yt-dlp"));
    const c = this.controller(store).chainCooldown(keys);
    return { cooling: c.cooling, until: c.until, why: c.why };
  }

  private origin(): string | null {
    return testOrigin(this.setting("NUZEHUB_YT_TEST_ORIGIN"));
  }

  captionSettings(store: YoutubeStateStore, v: Record<string, unknown>): CaptionSettings {
    const e = store.effectiveSettings(String(v.channel_id ?? ""), String(v.playlist_id ?? ""));
    const s: CaptionSettings = {};
    const langs = asList(e["retrieval.languages"]);
    if (langs?.length) s.languages = langs;
    const order = asList(e["retrieval.fetcher_order"]);
    if (order?.length) s.methods = order;
    const en = e["retrieval.fetchers_enabled"];
    if (en && typeof en === "object" && !Array.isArray(en)) {
      const out: Record<string, boolean> = {};
      for (const [k, val] of Object.entries(en as Record<string, unknown>)) {
        const b = asBool(val);
        if (b !== undefined) out[k] = b;
      }
      s.enabled = out;
    }
    const pm = asBool(e["retrieval.prefer_manual"]);
    if (pm !== undefined) s.preferManual = pm;
    const client = (this.setting("NUZEHUB_YT_INNERTUBE_CLIENT") ?? "").trim() || (typeof e["retrieval.innertube_client"] === "string" ? String(e["retrieval.innertube_client"]) : "");
    if (client) s.innertubeClient = client;
    const fb = asList(e["retrieval.innertube_fallback"]);
    if (fb) s.innertubeFallback = fb;
    const o = this.origin();
    if (o) s.origin = o;
    return s;
  }

  private ytdlp(): YtDlpPort | null {
    if (this.opts.ytdlp !== undefined) return this.opts.ytdlp;
    const a = new YtDlpAdapter({ binary: expandHome(this.setting("NUZEHUB_YTDLP") || "") || null });
    return a.available() ? a : null;
  }

  // --- one pass at a time (RUN NOW and the scheduler, any process) -------------------------------------------------------------
  private lock(store: YoutubeStateStore, token: string): boolean {
    const db = store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(LOCK_KEY) as { value?: unknown } | undefined;
      if (row && row.value) {
        let held: { token?: string; pid?: number; at?: number } = {};
        try {
          held = JSON.parse(String(row.value));
        } catch {
          held = {};
        }
        const fresh = typeof held.at === "number" && this.clock() - held.at < LOCK_MAX_MS;
        if (held.token !== token && fresh && pidAlive(Number(held.pid))) {
          db.exec("ROLLBACK");
          return false;
        }
      }
      db.prepare("INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(LOCK_KEY, JSON.stringify({ token, pid: process.pid, at: this.clock() }));
      db.exec("COMMIT");
      return true;
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw e;
    }
  }

  private unlock(store: YoutubeStateStore, token: string): void {
    try {
      const row = store.db.prepare("SELECT value FROM meta WHERE key = ?").get(LOCK_KEY) as { value?: unknown } | undefined;
      if (row && String(row.value).includes('"token":' + JSON.stringify(token))) store.db.prepare("DELETE FROM meta WHERE key = ?").run(LOCK_KEY);
    } catch {
      /* the lease runs out on its own */
    }
  }

  /** Is a pass running right now (any process)? */
  busy(store: YoutubeStateStore): boolean {
    const row = store.db.prepare("SELECT value FROM meta WHERE key = ?").get(LOCK_KEY) as { value?: unknown } | undefined;
    if (!row || !row.value) return false;
    try {
      const held = JSON.parse(String(row.value)) as { pid?: number; at?: number };
      return typeof held.at === "number" && this.clock() - held.at < LOCK_MAX_MS && pidAlive(Number(held.pid));
    } catch {
      return false;
    }
  }

  private sources(store: YoutubeStateStore, o: PassOptions): FeedSource[] {
    if (o.videoIds?.length) return [];
    if (o.targets?.length) return o.targets.map((t) => ({ kind: t.scope, id: t.key }));
    if (o.channel) {
      const c = store.findChannel(o.channel);
      if (c) return [{ kind: "channel", id: String(c.channel_id) }];
      const ref = parseSourceRef(o.channel);
      return ref ? [ref] : [];
    }
    const out: FeedSource[] = [];
    for (const c of store.channels()) if (!Number(c.paused ?? 0)) out.push({ kind: "channel", id: String(c.channel_id) });
    for (const p of store.playlists({ followedOnly: true })) out.push({ kind: "playlist", id: String(p.playlist_id) });
    return out;
  }

  /** One native pass: discovery, queue, captions, notes. Never throws for YouTube trouble; the report says what happened. */
  async pass(o: PassOptions = {}): Promise<PassReport> {
    const rep: PassReport = {
      schema: NATIVE_ENGINE_SCHEMA, state: "ran", cooldown: null, channels: 0, feeds: 0, found: 0, queued: 0, errors: 0, feedErrors: [],
      transcripts: { written: 0, errors: 0, retry: 0, no_captions: 0, restricted: 0, attempted: 0 }, notesWritten: 0, notes: [], requests: 0, runId: null, message: "",
    };
    const own = !o.store;
    const store = o.store ?? this.open();
    const token = Math.random().toString(36).slice(2) + "-" + process.pid;
    let locked = false;
    try {
      const g = store.settingsFor("global");
      if (asBool(g["retrieval.paused"]) === true) {
        rep.state = "paused";
        rep.message = syncMessage({ paused: true }) as string;
        return rep;
      }
      const cool = this.cooldownNow(store);
      if (cool.cooling) {
        rep.state = "cooling";
        rep.cooldown = cool;
        rep.message = pausedMessage(cool, this.clock());
        return rep;
      }
      if (!this.lock(store, token)) {
        rep.state = "busy";
        rep.message = "A YouTube pass is already running; try again when it has finished.";
        return rep;
      }
      locked = true;
      const record = o.record !== false;
      if (record) rep.runId = store.startRun(o.kind ?? "sync", false);
      const cd = this.controller(store);
      const origin = this.origin();
      const fetchImpl = this.opts.fetch;
      // 1. discovery
      const srcs = this.sources(store, o);
      rep.channels = srcs.filter((s) => s.kind === "channel").length;
      for (const src of srcs) {
        if (o.signal?.aborted) break;
        const d = cd.canRequest(RSS_METHOD);
        if (!d.allowed) {
          rep.feedErrors.push(src.kind + " " + src.id + ": rss " + (d.reason === "hourly_cap" ? "hourly cap reached" : "cooling down") + " until " + d.retryAt);
          break;
        }
        const g2 = await cd.guardRequest(RSS_METHOD, ({ signal }) => fetchFeed(src, { baseUrl: origin ?? undefined, signal, fetchImpl: fetchImpl as unknown as FeedFetchLike | undefined }), { inspect: (r) => feedFailure(r), timeoutMs: 25_000 });
        if (!g2.dispatched) break;
        rep.requests++;
        rep.feeds++;
        if (!g2.ok || !g2.value || !g2.value.ok) {
          const msg = !g2.ok ? g2.failure.message : "rss: no answer";
          rep.errors++;
          rep.feedErrors.push(src.kind + " " + src.id + ": " + msg.slice(0, 200));
          if (src.kind === "channel") store.markChannel(src.id, { last_error: msg.slice(0, 300) });
          store.sourceFailed("rss:" + src.id, "feed", !g2.ok ? g2.failure.class : "unknown");
          continue;
        }
        const feed = g2.value;
        if (src.kind === "channel") {
          store.upsertChannel(src.id, { title: feed.meta.title });
          store.markChannel(src.id, { last_polled: isoZ(this.clock()), last_discovery_method: "rss", last_error: null });
        } else {
          store.upsertPlaylist(src.id, { title: feed.meta.title, channelId: feed.meta.channelId || undefined });
        }
        store.sourceOk("rss:" + src.id, "feed", feed.videos.length);
        for (const v of feed.videos) {
          rep.found++;
          const isNew = store.addVideo(
            { video_id: v.videoId, channel_id: v.channelId || (src.kind === "channel" ? src.id : null), channel_title: v.channelTitle, playlist_id: src.kind === "playlist" ? src.id : null, title: v.title, published: v.published || null, kind: v.kind },
            { origin: src.kind === "playlist" ? "playlist" : "subscribed", discoveredBy: "rss" },
          );
          if (isNew) rep.queued++;
        }
      }
      // 2. transcripts
      const limit = Math.max(1, Math.trunc(o.limit ?? this.opts.maxVideos ?? DEFAULT_MAX_VIDEOS));
      const scope = new Set(srcs.map((s) => s.id));
      const paused = new Set(store.channels({ includeRemoved: true }).filter((c) => Number(c.paused ?? 0) === 1).map((c) => String(c.channel_id)));
      let due: VideoRow[] = o.videoIds?.length ? store.dueVideos({ videoIds: o.videoIds }) : store.dueVideos({ includeDone: false });
      if (!o.videoIds?.length && (o.targets?.length || o.channel)) due = due.filter((v) => scope.has(String(v.channel_id ?? "")) || scope.has(String(v.playlist_id ?? "")));
      if (!o.videoIds?.length) due = due.filter((v) => !paused.has(String(v.channel_id ?? "")));
      due = due.slice(0, limit);
      const layout = this.layout(store);
      const writer = new NoteWriter({ layout, store });
      const ytdlp = due.length ? this.ytdlp() : null;
      const maxRetries = Math.max(1, Math.trunc(asNum(g["retrieval.max_retries"]) ?? DEFAULT_MAX_RETRIES));
      for (const v of due) {
        if (o.signal?.aborted) break;
        const vid = String(v.video_id);
        const settings = { ...this.captionSettings(store, v), ...(o.captionOverrides ?? {}) };
        const out: CaptionOutcome = await runCaptionChain(vid, settings, { gate: cd, policy: NATIVE_POLICY, fetch: fetchImpl as unknown as CaptionFetchLike | undefined, ytdlp, now: this.clock });
        rep.requests += out.requests;
        if (out.kind === "cooling_down" && out.requests === 0) break; // every method cools down: no attempt is used (1.3.5 rule)
        rep.transcripts.attempted++;
        store.startAttempt(vid);
        if (out.status === "done") {
          try {
            const row = store.recordTranscript(vid, { meta: out.meta, segments: out.segments.map((s) => ({ start_ms: s.start_ms, end_ms: s.end_ms, text: s.text })), source: out.source ?? "", language: out.language ?? "", auto: out.captions === "auto" }, (r, fetched) => {
              const w = writer.write(r as unknown as NoteVideo, { fetched });
              return { rel: w.rel, ulid: w.ulid, hash: w.hash };
            });
            rep.transcripts.written++;
            rep.notesWritten++;
            if (row.note_rel) rep.notes.push(String(row.note_rel));
          } catch (e) {
            rep.transcripts.retry++;
            store.recordOutcome(vid, { status: "retry", errorClass: "note-write", error: "the note could not be written: " + (e instanceof Error ? e.message : String(e)).slice(0, 200), nextAttempt: isoZ(this.clock() + 15 * 60_000) });
          }
          continue;
        }
        if (out.status === "no-captions") {
          rep.transcripts.no_captions++;
          store.recordOutcome(vid, { status: "no-captions", error: out.error || null });
          continue;
        }
        if (out.status === "restricted") {
          rep.transcripts.restricted++;
          store.recordOutcome(vid, { status: "restricted", errorClass: out.kind, error: out.error || null });
          continue;
        }
        if (out.status === "error") {
          rep.transcripts.errors++;
          store.recordOutcome(vid, { status: "error", errorClass: out.kind, error: out.error || null });
          continue;
        }
        const attempts = Number(store.video(vid)?.attempts ?? 0) + 1;
        if (attempts >= maxRetries && !out.error.startsWith("waiting-for-vod")) {
          rep.transcripts.errors++;
          store.recordOutcome(vid, { status: "error", errorClass: out.kind, error: ("gave up after " + attempts + " attempts: " + out.error).slice(0, 500) });
          continue;
        }
        rep.transcripts.retry++;
        const wait = out.retryAtMs && out.retryAtMs > this.clock() ? out.retryAtMs - this.clock() : Math.min(24 * 3_600_000, 15 * 60_000 * 2 ** (attempts - 1));
        store.recordOutcome(vid, { status: "retry", errorClass: out.kind, error: out.error || null, nextAttempt: isoZ(this.clock() + wait) });
      }
      if (record && rep.runId !== null) {
        store.finishRun(rep.runId, { channels: rep.channels, found: rep.found, queued: rep.queued, errors: rep.errors + rep.transcripts.errors, notes_written: rep.notesWritten });
      }
      rep.message = syncMessage({ found: rep.found, queued: rep.queued, errors: rep.errors, transcripts: { written: rep.transcripts.written, errors: rep.transcripts.errors, retry: rep.transcripts.retry } }) as string;
      return rep;
    } finally {
      if (locked) this.unlock(store, token);
      if (own) store.close();
    }
  }
}

/** What the host scheduler's native executor hands back (host-scheduler.ts ExecuteResult). */
export type ScheduledResult = { status: "ok" | "error" | "skipped-cooldown" | "skipped"; detail: string; notesWritten: number; notes?: string[] };

/** The host scheduler's native run of one due target (it has already claimed the slot and checked the "rss" cool-down). */
export async function runScheduledTarget(opts: NativeEngineOptions, store: YoutubeStateStore, target: Target, signal?: AbortSignal): Promise<ScheduledResult> {
  const engine = new NativeEngine(opts);
  const r = await engine.pass({ store, targets: [target], signal, record: false, kind: "ytt-scheduled" });
  if (r.state === "paused") return { status: "skipped", detail: "skipped: " + r.message, notesWritten: 0 };
  if (r.state === "cooling") return { status: "skipped-cooldown", detail: "skipped: " + r.message, notesWritten: 0 };
  if (r.state === "busy") return { status: "skipped", detail: "skipped: another YouTube pass (RUN NOW) was running; nothing was run", notesWritten: 0 };
  const detail = "native: " + r.message + (r.feedErrors.length ? " (" + r.feedErrors.join("; ").slice(0, 300) + ")" : "") + "; " + r.notesWritten + " note(s) written";
  return { status: r.errors > 0 || r.transcripts.errors > 0 ? "error" : "ok", detail, notesWritten: r.notesWritten, notes: r.notes };
}
