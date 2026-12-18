/**
 * Modular Plan Stage B5: NuzeHub's native YouTube state store on the built-in node:sqlite DatabaseSync (zero dependencies).
 *
 * Default file: data/youtube/state.sqlite (relative to the working folder, or <dataDir>/youtube/state.sqlite).
 * Schema 1-3 are Second Brain 1.6.8 brainlib/youtube/state.py's MIGRATIONS, byte for byte (same tables, columns, indexes,
 * PRAGMA user_version and meta.schema_version), so a Second Brain state file opens and upgrades in place. Schema 4 is
 * NuzeHub's own: per-channel / per-playlist / global settings, schedules (Stage B6), queue timestamps and error class on
 * videos, paused channels, run status, and the cool-down tables of the Stage B3 model (same columns as
 * cooldown-sqlite-store.ts), so one database holds the whole engine state.
 *
 * Every public write is one transaction (BEGIN IMMEDIATE ... COMMIT; nested calls use SAVEPOINTs), so a crash or kill in the
 * middle leaves the last committed state, never half of a write. WAL journal, synchronous FULL, foreign keys on. The
 * database is plain SQLite: the sqlite3 CLI and Python's sqlite3 module read it without NuzeHub running.
 *
 * Shadow only (Stage B5): nothing in NuzeHub imports this module yet. MIT, David P. Rush <davidprush@gmail.com>
 */
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const STATE_SCHEMA_VERSION = 4;
/** Second Brain 1.6.8 state.py SCHEMA_VERSION; schema 1-3 here are its MIGRATIONS unchanged. */
export const SB_SCHEMA_VERSION = 3;
export const STATE_APP = "nuzehub-youtube-state";
export const STATUSES = ["pending", "done", "no-captions", "restricted", "error", "retry", "asr-queued", "asr-running"] as const;
export type StateStatus = (typeof STATUSES)[number];
export const SCOPES = ["global", "channel", "playlist"] as const;
export type SettingScope = (typeof SCOPES)[number];

export function defaultStatePath(dataDir = "data"): string {
  return join(dataDir, "youtube", "state.sqlite");
}

/** Migration n upgrades n-1 to n inside one transaction (state.py's MIGRATIONS for 1-3). */
export const MIGRATIONS: Record<number, readonly string[]> = {
  1: [
    "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE TABLE channels (\n             channel_id TEXT PRIMARY KEY, platform TEXT NOT NULL DEFAULT 'youtube', title TEXT NOT NULL DEFAULT '',\n             handle TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', removed INTEGER NOT NULL DEFAULT 0,\n             added TEXT NOT NULL, updated TEXT NOT NULL, last_polled TEXT, last_backfill TEXT,\n             last_discovery_method TEXT, last_error TEXT)",
    "CREATE TABLE channel_sources (\n             channel_id TEXT NOT NULL REFERENCES channels(channel_id) ON DELETE CASCADE, source TEXT NOT NULL,\n             first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, PRIMARY KEY (channel_id, source))",
    "CREATE TABLE playlists (\n             playlist_id TEXT PRIMARY KEY, platform TEXT NOT NULL DEFAULT 'youtube', title TEXT NOT NULL DEFAULT '',\n             channel_id TEXT, follow INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL, added TEXT NOT NULL,\n             updated TEXT NOT NULL, last_polled TEXT)",
    "CREATE TABLE videos (\n             video_id TEXT PRIMARY KEY, platform TEXT NOT NULL DEFAULT 'youtube', channel_id TEXT,\n             channel_title TEXT NOT NULL DEFAULT '', playlist_id TEXT, title TEXT NOT NULL DEFAULT '', published TEXT,\n             duration_s INTEGER, kind TEXT NOT NULL DEFAULT 'video', origin TEXT NOT NULL DEFAULT 'subscribed',\n             status TEXT NOT NULL DEFAULT 'pending', transcript_source TEXT, language TEXT, note_rel TEXT, ulid TEXT,\n             attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, next_attempt TEXT, discovered_by TEXT NOT NULL,\n             discovered TEXT NOT NULL, updated TEXT NOT NULL)",
    "CREATE INDEX videos_channel ON videos(channel_id, published)",
    "CREATE INDEX videos_status ON videos(status, next_attempt)",
    "CREATE TABLE segments (\n             video_id TEXT NOT NULL REFERENCES videos(video_id) ON DELETE CASCADE, idx INTEGER NOT NULL,\n             start_ms INTEGER NOT NULL, end_ms INTEGER, text TEXT NOT NULL, PRIMARY KEY (video_id, idx))",
    "CREATE TABLE source_runs (\n             name TEXT PRIMARY KEY, kind TEXT NOT NULL, last_attempt TEXT, last_ok TEXT, last_error_class TEXT,\n             last_count INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, cooldown_until TEXT)",
    "CREATE TABLE runs (\n             id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, dry_run INTEGER NOT NULL, started TEXT NOT NULL,\n             finished TEXT, channels INTEGER NOT NULL DEFAULT 0, found INTEGER NOT NULL DEFAULT 0,\n             queued INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0)",
  ],
  2: [
    "ALTER TABLE videos ADD COLUMN captions_kind TEXT",
    "ALTER TABLE videos ADD COLUMN fetched TEXT",
    "ALTER TABLE videos ADD COLUMN note_hash TEXT",
    "CREATE TABLE folders (\n             scope TEXT NOT NULL, key TEXT NOT NULL, folder TEXT NOT NULL, created TEXT NOT NULL,\n             PRIMARY KEY (scope, key), UNIQUE (scope, folder))",
    "CREATE INDEX videos_note ON videos(note_rel)",
  ],
  3: [
    "ALTER TABLE videos ADD COLUMN asr_opt INTEGER",
    "ALTER TABLE videos ADD COLUMN asr_host TEXT",
    "ALTER TABLE videos ADD COLUMN asr_lease TEXT",
    "ALTER TABLE videos ADD COLUMN asr_lease_id TEXT",
    "ALTER TABLE videos ADD COLUMN asr_engine TEXT",
    "ALTER TABLE videos ADD COLUMN asr_model TEXT",
    "CREATE INDEX videos_asr ON videos(status, asr_lease)",
  ],
  4: [
    "ALTER TABLE channels ADD COLUMN paused INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE videos ADD COLUMN last_error_class TEXT",
    "ALTER TABLE videos ADD COLUMN queued_at TEXT",
    "ALTER TABLE videos ADD COLUMN started_at TEXT",
    "ALTER TABLE videos ADD COLUMN finished_at TEXT",
    "ALTER TABLE runs ADD COLUMN status TEXT",
    "ALTER TABLE runs ADD COLUMN error TEXT",
    "ALTER TABLE runs ADD COLUMN notes_written INTEGER NOT NULL DEFAULT 0",
    "CREATE TABLE settings (scope TEXT NOT NULL CHECK (scope IN ('global', 'channel', 'playlist')), key TEXT NOT NULL DEFAULT '',\n" +
      "  name TEXT NOT NULL, value TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY (scope, key, name))",
    "CREATE TABLE schedules (scope TEXT NOT NULL CHECK (scope IN ('global', 'channel', 'playlist')), key TEXT NOT NULL DEFAULT '',\n" +
      "  enabled INTEGER NOT NULL DEFAULT 1, interval_s INTEGER, cron TEXT, window_start TEXT, window_end TEXT, days TEXT, timezone TEXT,\n" +
      "  next_run TEXT, last_run TEXT, last_result TEXT, updated TEXT NOT NULL, PRIMARY KEY (scope, key))",
    "CREATE INDEX schedules_due ON schedules(enabled, next_run)",
    "CREATE TABLE cooldown_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
    "CREATE TABLE cooldown_methods (name TEXT PRIMARY KEY, failures INTEGER NOT NULL, last_error_class TEXT, last_error_detail TEXT,\n" +
      "  last_ok_at INTEGER, last_attempt_at INTEGER, cooldown_until INTEGER, pace_at INTEGER, pace_gap_ms INTEGER NOT NULL)",
    "CREATE TABLE cooldown_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, method TEXT NOT NULL, at INTEGER NOT NULL)",
    "CREATE INDEX cooldown_requests_at ON cooldown_requests(at)",
  ],
};

export class StateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StateError";
  }
}

type Row = Record<string, unknown>;
type Val = string | number | null;
const plain = (r: unknown): Row => ({ ...(r as Row) });
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "bigint" ? Number(v) : null);
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const bind = (v: unknown): Val => {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  return String(v);
};
const pad = (n: number, w = 2): string => String(n).padStart(w, "0");

/** Second Brain now_iso(): local time with offset, seconds precision ("2026-12-12T17:30:00-05:00"). */
export function nowIso(d: Date = new Date()): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const a = Math.abs(off);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" +
    pad(d.getSeconds()) + sign + pad(Math.floor(a / 60)) + ":" + pad(a % 60);
}
/** Second Brain utc_iso(offset_s): "%Y-%m-%dT%H:%M:%SZ" (used for comparisons such as cool-downs and next_attempt). */
export function utcIso(offsetS = 0, now: number = Date.now()): string {
  const d = new Date(Math.floor((now + offsetS * 1000) / 1000) * 1000);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export type VideoInput = {
  video_id: string;
  platform?: string;
  channel_id?: string | null;
  channel_title?: string;
  playlist_id?: string | null;
  title?: string;
  published?: string | null;
  duration_s?: number | null;
  kind?: string;
};
export type SegmentInput = { start_ms: number; end_ms?: number | null; text: string };
export type VideoRow = Row & { video_id: string; status: string };

export type StoreOptions = {
  /** Database file; default data/youtube/state.sqlite (or <dataDir>/youtube/state.sqlite). ":memory:" for tests. */
  path?: string;
  dataDir?: string;
  readonly?: boolean;
  /** Schema to migrate to (tests use 3 to compare with Second Brain); default STATE_SCHEMA_VERSION. */
  targetVersion?: number;
  /** Clock for timestamps (default the real clock). */
  now?: () => number;
};

/** The shape the B3 cool-down controller's CooldownStore has (kept local so this module does not import cooldown.ts). */
export type CooldownMethodLike = {
  failures: number;
  lastErrorClass: string | null;
  lastErrorDetail: string | null;
  lastOkAt: number | null;
  lastAttemptAt: number | null;
  cooldownUntil: number | null;
  paceAt: number | null;
  paceGapMs: number;
};
export const COOLDOWN_STATE_SCHEMA = "nuzehub-youtube-cooldown/1";
export type CooldownStateLike = {
  schema: typeof COOLDOWN_STATE_SCHEMA;
  methods: Record<string, CooldownMethodLike>;
  requests: Array<[string, number]>;
  pace: { at: number; gapMs: number } | null;
  chain: { consecutiveLimits: number; cooldownUntil: number | null; lastErrorClass: string | null; lastOkAt: number | null };
  updatedAt: number;
};
export type CooldownStoreLike = {
  readonly kind: string;
  load(): { state: CooldownStateLike | null; issue: string | null };
  save(state: CooldownStateLike): void;
};

export type ScheduleInput = {
  enabled?: boolean;
  interval_s?: number | null;
  cron?: string | null;
  window_start?: string | null;
  window_end?: string | null;
  days?: string | null;
  timezone?: string | null;
  next_run?: string | null;
  last_run?: string | null;
  last_result?: string | null;
};

export type Outcome = {
  status: StateStatus;
  errorClass?: string | null;
  error?: string | null;
  /** UTC "%Y-%m-%dT%H:%M:%SZ" for retry rows. */
  nextAttempt?: string | null;
};

export type TranscriptResult = {
  meta?: { title?: string; channel_id?: string; channel_title?: string; published?: string; duration_s?: number | null };
  segments: readonly SegmentInput[];
  source: string;
  language: string;
  auto: boolean;
};

const VIDEO_COLS = new Set([
  "status", "transcript_source", "language", "note_rel", "ulid", "attempts", "last_error", "next_attempt", "captions_kind", "fetched", "note_hash",
  "title", "channel_id", "channel_title", "published", "duration_s", "asr_opt", "asr_host", "asr_lease", "asr_lease_id", "asr_engine", "asr_model",
]);
const VIDEO_COLS_V4 = ["last_error_class", "queued_at", "started_at", "finished_at"];

export class YoutubeStateStore {
  readonly path: string;
  readonly db: DatabaseSync;
  /** "corrupt" when an unreadable file was set aside as <path>.corrupt-<time> and a clean database created. */
  readonly openIssue: string | null = null;
  private readonly clock: () => number;
  private readonly target: number;
  private sp = 0;

  constructor(opts: StoreOptions = {}) {
    this.path = opts.path ?? defaultStatePath(opts.dataDir ?? "data");
    this.clock = opts.now ?? Date.now;
    this.target = opts.targetVersion ?? STATE_SCHEMA_VERSION;
    if (opts.readonly) {
      if (!existsSync(this.path)) throw new StateError("no state database yet at " + this.path);
      this.db = new DatabaseSync(this.path, { readOnly: true });
      this.db.exec("PRAGMA foreign_keys = ON");
      if (this.version() !== this.target) {
        const v = this.version();
        this.db.close();
        throw new StateError("state schema " + v + " != " + this.target);
      }
      return;
    }
    if (this.path === ":memory:") {
      this.db = new DatabaseSync(":memory:");
      this.init();
      return;
    }
    const dir = dirname(this.path);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (basename(dir) === "youtube") {
      try {
        chmodSync(dir, 0o700);
      } catch {
        /* not ours to change */
      }
    }
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(this.path);
      this.db = db;
      this.init();
    } catch (e) {
      try {
        db?.close();
      } catch {
        /* ignore */
      }
      if (e instanceof StateError || !existsSync(this.path)) throw e;
      this.setAside();
      this.db = new DatabaseSync(this.path);
      this.init();
      this.openIssue = "corrupt";
    }
    try {
      chmodSync(this.path, 0o600);
    } catch {
      /* ignore */
    }
  }

  private init(): void {
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec("PRAGMA foreign_keys = ON");
    if (this.path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA synchronous = FULL");
    }
    // a damaged file shows up on the first real read
    this.db.prepare("SELECT COUNT(*) AS c FROM sqlite_master").get();
    this.migrate(this.target);
  }

  private setAside(): void {
    const stamp = ".corrupt-" + this.clock();
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        if (existsSync(this.path + suffix)) renameSync(this.path + suffix, this.path + stamp + suffix);
      } catch {
        /* best effort */
      }
    }
  }

  // --- schema -------------------------------------------------------------------------------------------------------------
  version(): number {
    return num((this.db.prepare("PRAGMA user_version").get() as Row).user_version) ?? 0;
  }

  migrate(target: number = STATE_SCHEMA_VERSION): number {
    let v = this.version();
    if (v > STATE_SCHEMA_VERSION || v > target) throw new StateError(this.path + " has schema " + v + ", newer than this NuzeHub (" + target + "); upgrade first");
    while (v < target) {
      const nxt = v + 1;
      this.tx(() => {
        for (const stmt of MIGRATIONS[nxt]) this.db.exec(stmt);
        this.db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)").run(String(nxt));
        if (nxt > SB_SCHEMA_VERSION) this.db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('app', ?)").run(STATE_APP);
        this.db.exec("PRAGMA user_version = " + nxt);
      });
      v = nxt;
    }
    return v;
  }

  /** Run fn as one transaction (a SAVEPOINT when already inside one). Any throw rolls the whole of fn back. */
  tx<T>(fn: () => T): T {
    if (this.db.isTransaction) {
      const name = "sp" + ++this.sp;
      this.db.exec("SAVEPOINT " + name);
      try {
        const out = fn();
        this.db.exec("RELEASE " + name);
        return out;
      } catch (e) {
        this.db.exec("ROLLBACK TO " + name);
        this.db.exec("RELEASE " + name);
        throw e;
      }
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      try {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
      } catch {
        /* already gone */
      }
      throw e;
    }
  }
  /** Alias of tx() for callers that group several writes (B7 pipeline). */
  transaction<T>(fn: () => T): T {
    return this.tx(fn);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }

  integrityCheck(): string {
    return String((this.db.prepare("PRAGMA integrity_check").get() as Row).integrity_check);
  }

  private now(): string {
    return nowIso(new Date(this.clock()));
  }
  private utc(offsetS = 0): string {
    return utcIso(offsetS, this.clock());
  }
  private run(sql: string, ...args: unknown[]): { changes: number; lastInsertRowid: number } {
    const r = this.db.prepare(sql).run(...args.map(bind));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }
  private all(sql: string, ...args: unknown[]): Row[] {
    return (this.db.prepare(sql).all(...args.map(bind)) as unknown[]).map(plain);
  }
  private get(sql: string, ...args: unknown[]): Row | null {
    const r = this.db.prepare(sql).get(...args.map(bind));
    return r ? plain(r) : null;
  }

  // --- channels (state.py) ----------------------------------------------------------------------------------------------
  upsertChannel(channelId: string, kw: { title?: string; handle?: string; url?: string; platform?: string } = {}): void {
    const t = this.now();
    this.tx(() =>
      this.run(
        "INSERT INTO channels(channel_id, platform, title, handle, url, added, updated)\n" +
          "VALUES (?, ?, ?, ?, ?, ?, ?)\n" +
          "ON CONFLICT(channel_id) DO UPDATE SET\n" +
          "  title = CASE WHEN excluded.title != '' THEN excluded.title ELSE channels.title END,\n" +
          "  handle = CASE WHEN excluded.handle != '' THEN excluded.handle ELSE channels.handle END,\n" +
          "  url = CASE WHEN excluded.url != '' THEN excluded.url ELSE channels.url END,\n" +
          "  updated = excluded.updated",
        channelId, kw.platform ?? "youtube", kw.title ?? "", kw.handle ?? "", kw.url ?? "", t, t,
      ),
    );
  }

  linkSource(channelId: string, source: string): void {
    const t = this.now();
    this.tx(() =>
      this.run(
        "INSERT INTO channel_sources(channel_id, source, first_seen, last_seen) VALUES (?, ?, ?, ?)\n" +
          "ON CONFLICT(channel_id, source) DO UPDATE SET last_seen = excluded.last_seen",
        channelId, source, t, t,
      ),
    );
  }

  /** A full snapshot from source succeeded: drop that source's link for channels it no longer lists. */
  unlinkMissing(source: string, keep: Iterable<string>): number {
    const keepSet = new Set(keep);
    return this.tx(() => {
      const gone = this.all("SELECT channel_id FROM channel_sources WHERE source = ?", source).map((r) => String(r.channel_id)).filter((c) => !keepSet.has(c));
      for (const c of gone) this.run("DELETE FROM channel_sources WHERE channel_id = ? AND source = ?", c, source);
      return gone.length;
    });
  }

  manualAdd(channelId: string, kw: { title?: string; handle?: string; url?: string; platform?: string } = {}): boolean {
    return this.tx(() => {
      const was = this.watchedIds().includes(channelId);
      this.upsertChannel(channelId, kw);
      this.run("UPDATE channels SET removed = 0 WHERE channel_id = ?", channelId);
      this.linkSource(channelId, "manual");
      return !was;
    });
  }

  manualRemove(channelId: string): boolean {
    return this.tx(() => {
      const cur = this.run("UPDATE channels SET removed = 1, updated = ? WHERE channel_id = ? AND removed = 0", this.now(), channelId);
      this.run("DELETE FROM channel_sources WHERE channel_id = ? AND source = 'manual'", channelId);
      return cur.changes > 0;
    });
  }

  channels(opts: { includeRemoved?: boolean } = {}): Row[] {
    const q = "SELECT c.*, GROUP_CONCAT(s.source, ',') AS sources FROM channels c\n" +
      "LEFT JOIN channel_sources s ON s.channel_id = c.channel_id GROUP BY c.channel_id ORDER BY lower(c.title)";
    const out: Row[] = [];
    for (const d of this.all(q)) {
      const src = d.sources ? String(d.sources).split(",").sort(cmpCodePoints) : [];
      d.sources = src;
      d.watched = src.length > 0 && !d.removed;
      if (opts.includeRemoved || d.watched) out.push(d);
    }
    return out;
  }

  watchedIds(): string[] {
    return this.channels().map((c) => String(c.channel_id));
  }

  findChannel(text: string): Row | null {
    const t = text.trim();
    for (const c of this.channels({ includeRemoved: true })) {
      const handle = String(c.handle ?? "");
      if (t === c.channel_id || t === handle || t.toLowerCase() === String(c.title).toLowerCase() || (t.startsWith("@") && t.toLowerCase() === handle.toLowerCase())) return c;
    }
    return null;
  }

  markChannel(channelId: string, cols: Record<string, unknown>): void {
    const allowed = ["last_polled", "last_backfill", "last_discovery_method", "last_error", "title"];
    const keys = Object.keys(cols).filter((k) => allowed.includes(k));
    if (!keys.length) return;
    this.tx(() => this.run("UPDATE channels SET " + keys.map((k) => k + " = ?").join(", ") + " WHERE channel_id = ?", ...keys.map((k) => cols[k]), channelId));
  }

  /** NuzeHub (schema 4): pause / resume one channel (kept apart from the remove flag). */
  setChannelPaused(channelId: string, paused: boolean): boolean {
    return this.tx(() => this.run("UPDATE channels SET paused = ?, updated = ? WHERE channel_id = ?", paused ? 1 : 0, this.now(), channelId).changes > 0);
  }

  // --- playlists ----------------------------------------------------------------------------------------------------------
  upsertPlaylist(playlistId: string, kw: { title?: string; channelId?: string; follow?: boolean | null; origin?: string; platform?: string } = {}): void {
    const t = this.now();
    const follow = kw.follow === undefined ? null : kw.follow;
    this.tx(() =>
      this.run(
        "INSERT INTO playlists(playlist_id, platform, title, channel_id, follow, origin, added, updated)\n" +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?)\n" +
          "ON CONFLICT(playlist_id) DO UPDATE SET\n" +
          "  title = CASE WHEN excluded.title != '' THEN excluded.title ELSE playlists.title END,\n" +
          "  follow = CASE WHEN ? IS NULL THEN playlists.follow ELSE excluded.follow END,\n" +
          "  updated = excluded.updated",
        playlistId, kw.platform ?? "youtube", kw.title ?? "", kw.channelId || null, follow ? 1 : 0, kw.origin ?? "one-off", t, t, follow === null ? null : follow ? 1 : 0,
      ),
    );
  }

  playlists(opts: { followedOnly?: boolean } = {}): Row[] {
    return this.all("SELECT * FROM playlists" + (opts.followedOnly ? " WHERE follow = 1" : "") + " ORDER BY added");
  }

  playlistTitle(playlistId: string): string {
    const r = this.get("SELECT title FROM playlists WHERE playlist_id = ?", playlistId);
    return r && r.title ? String(r.title) : "";
  }

  // --- videos (the queue) ------------------------------------------------------------------------------------------------
  hasVideo(videoId: string): boolean {
    return this.get("SELECT 1 AS x FROM videos WHERE video_id = ?", videoId) !== null;
  }

  /** Insert one discovered video. Idempotent: an existing row keeps its status, note and ULID. True when the row is new. */
  addVideo(v: VideoInput, opts: { origin: string; discoveredBy: string; status?: string; lastError?: string }): boolean {
    const status = opts.status ?? "pending";
    if (!(STATUSES as readonly string[]).includes(status)) throw new StateError("bad status " + status);
    const t = this.now();
    return this.tx(() => {
      const cur = this.run(
        "INSERT OR IGNORE INTO videos(video_id, platform, channel_id, channel_title, playlist_id, title, published,\n" +
          "  duration_s, kind, origin, status, last_error, discovered_by, discovered, updated)\n" +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        v.video_id, v.platform ?? "youtube", v.channel_id || null, v.channel_title ?? "", v.playlist_id || null, v.title ?? "", v.published || null,
        v.duration_s ?? null, v.kind ?? "video", opts.origin, status, opts.lastError || null, opts.discoveredBy, t, t,
      );
      if (cur.changes) {
        if (this.version() >= 4) this.run("UPDATE videos SET queued_at = ? WHERE video_id = ?", t, v.video_id);
        return true;
      }
      this.run(
        "UPDATE videos SET\n" +
          "  title = CASE WHEN title = '' THEN ? ELSE title END,\n" +
          "  channel_id = COALESCE(channel_id, ?), channel_title = CASE WHEN channel_title = '' THEN ? ELSE channel_title END,\n" +
          "  published = COALESCE(published, ?), duration_s = COALESCE(duration_s, ?),\n" +
          "  origin = CASE WHEN origin = 'one-off' AND ? = 'subscribed' THEN 'subscribed' ELSE origin END\n" +
          "WHERE video_id = ?",
        v.title ?? "", v.channel_id || null, v.channel_title ?? "", v.published || null, v.duration_s ?? null, opts.origin, v.video_id,
      );
      return false;
    });
  }

  videos(opts: { channelId?: string; status?: string; limit?: number } = {}): VideoRow[] {
    let q = "SELECT * FROM videos WHERE 1 = 1";
    const args: unknown[] = [];
    if (opts.channelId) {
      q += " AND channel_id = ?";
      args.push(opts.channelId);
    }
    if (opts.status) {
      q += " AND status = ?";
      args.push(opts.status);
    }
    q += " ORDER BY COALESCE(published, '') DESC, video_id";
    if (opts.limit) q += " LIMIT " + Math.trunc(opts.limit);
    return this.all(q, ...args) as VideoRow[];
  }

  counts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const s of STATUSES) out[s] = 0;
    for (const r of this.all("SELECT status, COUNT(*) AS n FROM videos GROUP BY status")) out[String(r.status)] = Number(r.n);
    return out;
  }

  setAsrOpt(videoIds: readonly string[], on: boolean | null): void {
    this.tx(() => {
      for (const v of videoIds) this.run("UPDATE videos SET asr_opt = ?, updated = ? WHERE video_id = ?", on === null ? null : on ? 1 : 0, this.now(), v);
    });
  }

  retryFailed(channelId = ""): number {
    let q = "UPDATE videos SET status = 'pending', attempts = 0, next_attempt = NULL, updated = ? WHERE status IN ('error', 'retry')";
    const args: unknown[] = [this.now()];
    if (channelId) {
      q += " AND channel_id = ?";
      args.push(channelId);
    }
    return this.tx(() => this.run(q, ...args).changes);
  }

  video(videoId: string): VideoRow | null {
    return this.get("SELECT * FROM videos WHERE video_id = ?", videoId) as VideoRow | null;
  }

  /** The work list: pending rows, retry rows whose next_attempt has come and (includeDone) done rows. Explicit ids in order.
   * limit is a NuzeHub addition (state.py accepts it but does not apply it); 0 = all. */
  dueVideos(opts: { limit?: number; videoIds?: readonly string[]; includeDone?: boolean } = {}): VideoRow[] {
    const ids = opts.videoIds ?? [];
    if (ids.length) {
      const rows = this.all("SELECT * FROM videos WHERE video_id IN (" + ids.map(() => "?").join(",") + ")", ...ids);
      const order = new Map(ids.map((v, i) => [v, i] as const));
      return rows.sort((a, b) => (order.get(String(a.video_id)) ?? 0) - (order.get(String(b.video_id)) ?? 0)) as VideoRow[];
    }
    const includeDone = opts.includeDone ?? true;
    const q = "SELECT * FROM videos WHERE status = 'pending' OR (status = 'retry' AND (next_attempt IS NULL OR next_attempt <= ?))" +
      (includeDone ? " OR status = 'done'" : "") + " ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, COALESCE(published, '') DESC, video_id" +
      (opts.limit ? " LIMIT " + Math.trunc(opts.limit) : "");
    return this.all(q, this.utc()) as VideoRow[];
  }

  updateVideo(videoId: string, cols: Record<string, unknown>): void {
    const allowed = new Set([...VIDEO_COLS, ...(this.version() >= 4 ? VIDEO_COLS_V4 : [])]);
    const bad = Object.keys(cols).filter((k) => !allowed.has(k)).sort();
    if (bad.length) throw new StateError("unknown video columns " + JSON.stringify(bad));
    if ("status" in cols && !(STATUSES as readonly string[]).includes(String(cols.status))) throw new StateError("bad status " + String(cols.status));
    const keys = Object.keys(cols);
    const vals = keys.map((k) => cols[k]);
    keys.push("updated");
    vals.push(this.now());
    this.tx(() => this.run("UPDATE videos SET " + keys.map((k) => k + " = ?").join(", ") + " WHERE video_id = ?", ...vals, videoId));
  }

  /** Fill title / channel / date / duration that discovery did not know (never overwrites a known value). */
  fillVideoMeta(videoId: string, meta: { title?: string; channel_id?: string; channel_title?: string; published?: string; duration_s?: number | null }): void {
    this.tx(() =>
      this.run(
        "UPDATE videos SET\n" +
          "  title = CASE WHEN title = '' THEN ? ELSE title END,\n" +
          "  channel_id = COALESCE(channel_id, NULLIF(?, '')),\n" +
          "  channel_title = CASE WHEN channel_title = '' THEN ? ELSE channel_title END,\n" +
          "  published = COALESCE(published, NULLIF(?, '')), duration_s = COALESCE(duration_s, ?)\n" +
          "WHERE video_id = ?",
        meta.title || "", meta.channel_id || "", meta.channel_title || "", meta.published || "", meta.duration_s ?? null, videoId,
      ),
    );
  }

  /** Replace the stored lines of one video, atomically (B4 TranscriptSegment rows fit: start_ms / end_ms / text). */
  saveSegments(videoId: string, segments: readonly SegmentInput[]): void {
    this.tx(() => {
      this.run("DELETE FROM segments WHERE video_id = ?", videoId);
      const put = this.db.prepare("INSERT INTO segments(video_id, idx, start_ms, end_ms, text) VALUES (?, ?, ?, ?, ?)");
      segments.forEach((s, i) => put.run(videoId, i, Math.trunc(Number(s.start_ms)), s.end_ms ?? null, String(s.text)));
    });
  }

  segments(videoId: string): Array<{ idx: number; start_ms: number; end_ms: number | null; text: string }> {
    return this.all("SELECT idx, start_ms, end_ms, text FROM segments WHERE video_id = ? ORDER BY idx", videoId).map((r) => ({
      idx: Number(r.idx), start_ms: Number(r.start_ms), end_ms: num(r.end_ms), text: String(r.text),
    }));
  }

  /** Stable vault folder for (scope, key): want if free in that scope, else alt (the id-suffixed name). */
  folder(scope: string, key: string, want: string, alt: string): string {
    return this.tx(() => {
      const r = this.get("SELECT folder FROM folders WHERE scope = ? AND key = ?", scope, key);
      if (r) return String(r.folder);
      const taken = this.get("SELECT 1 AS x FROM folders WHERE scope = ? AND lower(folder) = lower(?)", scope, want);
      const name = taken ? alt : want;
      this.run("INSERT INTO folders(scope, key, folder, created) VALUES (?, ?, ?, ?)", scope, key, name, this.now());
      return name;
    });
  }

  byTranscriptSource(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of this.all("SELECT transcript_source, COUNT(*) AS n FROM videos WHERE status = 'done' AND transcript_source IS NOT NULL GROUP BY transcript_source")) out[String(r.transcript_source)] = Number(r.n);
    return out;
  }

  // --- source health (state.py source_runs) -------------------------------------------------------------------------------
  sourceOk(name: string, kind: string, count: number): void {
    const t = this.now();
    this.tx(() =>
      this.run(
        "INSERT INTO source_runs(name, kind, last_attempt, last_ok, last_count, failures)\n" +
          "VALUES (?, ?, ?, ?, ?, 0)\n" +
          "ON CONFLICT(name) DO UPDATE SET last_attempt = excluded.last_attempt, last_ok = excluded.last_ok,\n" +
          "  last_count = excluded.last_count, failures = 0, last_error_class = NULL, cooldown_until = NULL",
        name, kind, t, t, count,
      ),
    );
  }

  sourceFailed(name: string, kind: string, errorClass: string, cooldownUntil = ""): number {
    const t = this.now();
    return this.tx(() => {
      this.run(
        "INSERT INTO source_runs(name, kind, last_attempt, last_error_class, failures, cooldown_until)\n" +
          "VALUES (?, ?, ?, ?, 1, ?)\n" +
          "ON CONFLICT(name) DO UPDATE SET last_attempt = excluded.last_attempt,\n" +
          "  last_error_class = excluded.last_error_class, failures = source_runs.failures + 1,\n" +
          "  cooldown_until = COALESCE(excluded.cooldown_until, source_runs.cooldown_until)",
        name, kind, t, errorClass, cooldownUntil || null,
      );
      return Number(this.get("SELECT failures FROM source_runs WHERE name = ?", name)?.failures ?? 0);
    });
  }

  sourceHealth(): Record<string, Row> {
    const out: Record<string, Row> = {};
    for (const r of this.all("SELECT * FROM source_runs ORDER BY kind, name")) out[String(r.name)] = r;
    return out;
  }

  coolingDown(name: string): boolean {
    const r = this.get("SELECT cooldown_until FROM source_runs WHERE name = ?", name);
    return Boolean(r && r.cooldown_until && String(r.cooldown_until) > this.utc());
  }

  // --- runs ---------------------------------------------------------------------------------------------------------------
  startRun(kind: string, dryRun: boolean): number {
    return this.tx(() => {
      const id = this.run("INSERT INTO runs(kind, dry_run, started) VALUES (?, ?, ?)", kind, dryRun ? 1 : 0, this.now()).lastInsertRowid;
      if (this.version() >= 4) this.run("UPDATE runs SET status = 'running' WHERE id = ?", id);
      return id;
    });
  }

  finishRun(runId: number, counts: { channels?: number; found?: number; queued?: number; errors?: number; notes_written?: number; status?: string; error?: string } = {}): void {
    this.tx(() => {
      this.run("UPDATE runs SET finished = ?, channels = ?, found = ?, queued = ?, errors = ? WHERE id = ?",
        this.now(), counts.channels ?? 0, counts.found ?? 0, counts.queued ?? 0, counts.errors ?? 0, runId);
      if (this.version() >= 4) {
        this.run("UPDATE runs SET status = ?, error = ?, notes_written = ? WHERE id = ?", counts.status ?? ((counts.errors ?? 0) > 0 ? "errors" : "ok"),
          counts.error ?? null, counts.notes_written ?? 0, runId);
      }
    });
  }

  lastRun(): Row | null {
    return this.get("SELECT * FROM runs ORDER BY id DESC LIMIT 1");
  }

  runs(limit = 20): Row[] {
    return this.all("SELECT * FROM runs ORDER BY id DESC LIMIT ?", Math.max(1, Math.trunc(limit)));
  }

  // --- NuzeHub queue helpers (schema 4) ------------------------------------------------------------------------------------
  /** Mark a video as being worked on now (started_at). */
  startAttempt(videoId: string): void {
    this.tx(() => this.run("UPDATE videos SET started_at = ?, updated = ? WHERE video_id = ?", this.now(), this.now(), videoId));
  }

  /** One chain outcome that is not a transcript (no-captions, restricted, error, retry): attempts + 1, error info, finished_at. */
  recordOutcome(videoId: string, o: Outcome): number {
    if (!(STATUSES as readonly string[]).includes(o.status)) throw new StateError("bad status " + o.status);
    return this.tx(() => {
      const row = this.video(videoId);
      if (!row) throw new StateError("no video " + videoId);
      const attempts = Number(row.attempts ?? 0) + 1;
      const t = this.now();
      this.run("UPDATE videos SET status = ?, attempts = ?, last_error = ?, last_error_class = ?, next_attempt = ?, finished_at = ?, updated = ? WHERE video_id = ?",
        o.status, attempts, o.error ?? null, o.errorClass ?? null, o.status === "retry" ? o.nextAttempt ?? null : null, t, t, videoId);
      return attempts;
    });
  }

  /** Second Brain transcripts.py _one() for a usable transcript, as ONE transaction: fill meta, save lines, update the row,
   * write the note (writeNote gets the fresh row), then mark done with note_rel / ulid / note_hash. If writeNote throws,
   * nothing of this call is kept. */
  recordTranscript(videoId: string, res: TranscriptResult, writeNote?: (row: VideoRow, fetched: string) => { rel: string; ulid: string; hash: string }): VideoRow {
    return this.tx(() => {
      const before = this.video(videoId);
      if (!before) throw new StateError("no video " + videoId);
      const attempts = Number(before.attempts ?? 0) + 1;
      const t = this.now();
      if (res.meta) this.fillVideoMeta(videoId, res.meta);
      this.saveSegments(videoId, res.segments);
      this.updateVideo(videoId, { transcript_source: res.source, language: res.language, captions_kind: res.auto ? "auto" : "manual", fetched: t, attempts, last_error: null, next_attempt: null });
      if (writeNote) {
        const out = writeNote(this.video(videoId) as VideoRow, t);
        this.updateVideo(videoId, { status: "done", note_rel: out.rel, ulid: out.ulid, note_hash: out.hash });
      } else {
        this.updateVideo(videoId, { status: "done" });
      }
      if (this.version() >= 4) this.run("UPDATE videos SET last_error_class = NULL, finished_at = ? WHERE video_id = ?", t, videoId);
      return this.video(videoId) as VideoRow;
    });
  }

  // --- settings (schema 4): global < playlist < channel -----------------------------------------------------------------------
  setSetting(scope: SettingScope, key: string, name: string, value: unknown): void {
    if (!(SCOPES as readonly string[]).includes(scope)) throw new StateError("bad scope " + scope);
    const k = scope === "global" ? "" : key;
    if (scope !== "global" && !k) throw new StateError(scope + " settings need an id");
    this.tx(() =>
      this.run("INSERT INTO settings(scope, key, name, value, updated) VALUES (?, ?, ?, ?, ?)\n" +
        "ON CONFLICT(scope, key, name) DO UPDATE SET value = excluded.value, updated = excluded.updated", scope, k, name, JSON.stringify(value ?? null), this.now()),
    );
  }
  deleteSetting(scope: SettingScope, key: string, name: string): boolean {
    return this.tx(() => this.run("DELETE FROM settings WHERE scope = ? AND key = ? AND name = ?", scope, scope === "global" ? "" : key, name).changes > 0);
  }
  settingsFor(scope: SettingScope, key = ""): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const r of this.all("SELECT name, value FROM settings WHERE scope = ? AND key = ? ORDER BY name", scope, scope === "global" ? "" : key)) out[String(r.name)] = JSON.parse(String(r.value));
    return out;
  }
  /** What applies to one video: global, then its playlist, then its channel (the most specific wins). */
  effectiveSettings(channelId = "", playlistId = ""): Record<string, unknown> {
    return { ...this.settingsFor("global"), ...(playlistId ? this.settingsFor("playlist", playlistId) : {}), ...(channelId ? this.settingsFor("channel", channelId) : {}) };
  }

  // --- schedules (schema 4, used by Stage B6) -----------------------------------------------------------------------------
  upsertSchedule(scope: SettingScope, key: string, s: ScheduleInput): void {
    if (!(SCOPES as readonly string[]).includes(scope)) throw new StateError("bad scope " + scope);
    const k = scope === "global" ? "" : key;
    const cols = ["enabled", "interval_s", "cron", "window_start", "window_end", "days", "timezone", "next_run", "last_run", "last_result"] as const;
    const given = cols.filter((c) => s[c] !== undefined);
    this.tx(() => {
      this.run("INSERT OR IGNORE INTO schedules(scope, key, updated) VALUES (?, ?, ?)", scope, k, this.now());
      this.run("UPDATE schedules SET " + [...given.map((c) => c + " = ?"), "updated = ?"].join(", ") + " WHERE scope = ? AND key = ?",
        ...given.map((c) => s[c]), this.now(), scope, k);
    });
  }
  schedule(scope: SettingScope, key = ""): Row | null {
    return this.get("SELECT * FROM schedules WHERE scope = ? AND key = ?", scope, scope === "global" ? "" : key);
  }
  /** Enabled schedules whose next_run (UTC "...Z") has come, or that never ran. */
  dueSchedules(): Row[] {
    return this.all("SELECT * FROM schedules WHERE enabled = 1 AND (next_run IS NULL OR next_run <= ?) ORDER BY COALESCE(next_run, ''), scope, key", this.utc());
  }

  // --- the B3 cool-down state in this database (schema 4) ---------------------------------------------------------------------
  /** A CooldownStore for the Stage B3 CooldownController that keeps its state in this database (cooldown_* tables). */
  cooldownStore(): CooldownStoreLike {
    const self = this;
    return {
      kind: "sqlite-state",
      load() {
        try {
          const meta = new Map<string, string>();
          for (const r of self.all("SELECT k, v FROM cooldown_meta")) meta.set(String(r.k), String(r.v));
          const mRows = self.all("SELECT * FROM cooldown_methods ORDER BY name");
          const rRows = self.all("SELECT method, at FROM cooldown_requests ORDER BY at, id");
          if (!mRows.length && !rRows.length && !meta.size) return { state: null, issue: null };
          const st: CooldownStateLike = {
            schema: COOLDOWN_STATE_SCHEMA,
            methods: {},
            requests: rRows.map((r) => [String(r.method), num(r.at) ?? 0] as [string, number]),
            pace: null,
            chain: { consecutiveLimits: 0, cooldownUntil: null, lastErrorClass: null, lastOkAt: null },
            updatedAt: Number(meta.get("updated_at") ?? self.clock()),
          };
          for (const r of mRows) {
            st.methods[String(r.name)] = {
              failures: num(r.failures) ?? 0, lastErrorClass: strOrNull(r.last_error_class), lastErrorDetail: strOrNull(r.last_error_detail),
              lastOkAt: num(r.last_ok_at), lastAttemptAt: num(r.last_attempt_at), cooldownUntil: num(r.cooldown_until), paceAt: num(r.pace_at), paceGapMs: num(r.pace_gap_ms) ?? 0,
            };
          }
          const pace = meta.get("pace");
          st.pace = pace ? (JSON.parse(pace) as CooldownStateLike["pace"]) : null;
          const chain = meta.get("chain");
          if (chain) st.chain = JSON.parse(chain) as CooldownStateLike["chain"];
          return { state: st, issue: null };
        } catch {
          return { state: null, issue: "load-failed" };
        }
      },
      save(state: CooldownStateLike) {
        self.tx(() => {
          self.db.exec("DELETE FROM cooldown_methods; DELETE FROM cooldown_requests; DELETE FROM cooldown_meta;");
          const pm = self.db.prepare("INSERT INTO cooldown_methods (name, failures, last_error_class, last_error_detail, last_ok_at, last_attempt_at, cooldown_until, pace_at, pace_gap_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
          for (const [name, m] of Object.entries(state.methods)) pm.run(name, m.failures, m.lastErrorClass, m.lastErrorDetail, m.lastOkAt, m.lastAttemptAt, m.cooldownUntil, m.paceAt, m.paceGapMs);
          const pr = self.db.prepare("INSERT INTO cooldown_requests (method, at) VALUES (?, ?)");
          for (const [method, at] of state.requests) pr.run(method, at);
          const pt = self.db.prepare("INSERT INTO cooldown_meta (k, v) VALUES (?, ?)");
          pt.run("schema", state.schema);
          pt.run("pace", JSON.stringify(state.pace));
          pt.run("chain", JSON.stringify(state.chain));
          pt.run("updated_at", String(state.updatedAt));
        });
      },
    };
  }
}

function cmpCodePoints(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i].codePointAt(0) ?? 0) - (y[i].codePointAt(0) ?? 0);
    if (d) return d;
  }
  return x.length - y.length;
}
