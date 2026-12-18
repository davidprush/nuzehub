/**
 * Modular Plan Stage B6: YTT schedule storage in the YTT state database (data/youtube/state.sqlite, schema 4 "schedules" table).
 *
 * Works on an open state database (the Stage B5 YoutubeStateStore, or anything with its .db) through a small structural type,
 * so this module does not import state-store.ts and B5 stays shadow-only. Only channel and playlist scopes are handled here.
 * Every write is one BEGIN IMMEDIATE transaction that touches exactly one (scope, key) row; every other channel and playlist,
 * and every other table, stays byte-identical. Defaults: a target with no row is off; a schedule saved without "enabled" is
 * saved off (or keeps its current switch on update). next_run is filled while a schedule is enabled (cleared when off) as
 * metadata for a later stage; nothing here starts a timer or runs anything.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import type { DatabaseSync } from "node:sqlite";
import {
  ScheduleError, SCHEDULE_SCOPES, checkScope, checkTarget, defaultSchedule, localTimezone, normalizeDraft, previewRuns, scheduleFromRow, toRowCols,
  type NormalizedSchedule, type ScheduleDraft, type ScheduleRowCols, type ScheduleScope, type YttSchedule,
} from "./schedule-config.ts";

/** The part of an open YTT state store this module needs (YoutubeStateStore fits). */
export type StateDbLike = { readonly db: DatabaseSync };

export type ScheduleStoreOptions = {
  /** Clock for updated / next_run (default the real clock). */
  now?: () => number;
  /** Time zone for drafts that name none (default the host's zone). */
  defaultTimezone?: string;
  /** Only allow schedules for channels / playlists YTT knows (default true). */
  requireKnownTarget?: boolean;
};

const isoZ = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
type Row = Record<string, unknown>;
const plain = (r: unknown): Row => ({ ...(r as Row) });

export class YttScheduleStore {
  private readonly db: DatabaseSync;
  private readonly clock: () => number;
  private readonly tz: string;
  private readonly known: boolean;

  constructor(state: StateDbLike, opts: ScheduleStoreOptions = {}) {
    this.db = state.db;
    this.clock = opts.now ?? Date.now;
    this.tz = opts.defaultTimezone ?? localTimezone();
    this.known = opts.requireKnownTarget !== false;
    const v = Number((this.db.prepare("PRAGMA user_version").get() as Row | undefined)?.user_version ?? 0);
    const t = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schedules'").get();
    if (v < 4 || !t) throw new ScheduleError("not-schema-4", "the YTT state database is schema " + v + "; schedules need schema 4 (open it once with the Stage B5 state store)");
  }

  private row(scope: ScheduleScope, key: string): Row | null {
    const r = this.db.prepare("SELECT * FROM schedules WHERE scope = ? AND key = ?").get(scope, key);
    return r ? plain(r) : null;
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw e;
    }
  }

  /** Does YTT know this target? (a channel that is not removed, or any playlist row). */
  isKnownTarget(scope: ScheduleScope, key: string): boolean {
    const sql = scope === "channel" ? "SELECT 1 FROM channels WHERE channel_id = ? AND removed = 0" : "SELECT 1 FROM playlists WHERE playlist_id = ?";
    return Boolean(this.db.prepare(sql).get(key));
  }

  /** One target's schedule; the default (off, not configured) when it has none. */
  get(scope: ScheduleScope, key: string): YttSchedule {
    const sc = checkScope(scope);
    const k = checkTarget(key);
    const r = this.row(sc, k);
    return r ? scheduleFromRow(r) : defaultSchedule(sc, k);
  }

  /** Every configured channel / playlist schedule (scope, then key). */
  list(scope?: ScheduleScope): YttSchedule[] {
    const scopes = scope ? [checkScope(scope)] : [...SCHEDULE_SCOPES];
    const rows = this.db.prepare("SELECT * FROM schedules WHERE scope IN (" + scopes.map(() => "?").join(", ") + ") ORDER BY scope, key").all(...scopes);
    return rows.map((r) => scheduleFromRow(plain(r)));
  }

  /** Every known channel (not removed) and playlist with its schedule; unconfigured ones show the default (off). */
  targets(): YttSchedule[] {
    const out: YttSchedule[] = [];
    for (const r of this.db.prepare("SELECT channel_id AS k FROM channels WHERE removed = 0 ORDER BY channel_id").all()) out.push(this.get("channel", String((r as Row).k)));
    for (const r of this.db.prepare("SELECT playlist_id AS k FROM playlists ORDER BY playlist_id").all()) out.push(this.get("playlist", String((r as Row).k)));
    return out;
  }

  private nextRunFor(cols: ScheduleRowCols, n: NormalizedSchedule, lastRun: unknown): string | null {
    if (!cols.enabled) return null;
    const last = typeof lastRun === "string" ? Date.parse(lastRun) : NaN;
    return previewRuns(n, this.clock(), 1, Number.isFinite(last) ? last : null)[0] ?? null;
  }

  /** Create or replace one target's schedule. Omitting "enabled" saves it off (new) or keeps its switch (existing). */
  save(scope: ScheduleScope, key: string, draft: ScheduleDraft): YttSchedule {
    const sc = checkScope(scope);
    const k = checkTarget(key);
    if (this.known && !this.isKnownTarget(sc, k)) throw new ScheduleError("unknown-target", "YTT does not follow " + sc + " " + k, "key");
    return this.tx(() => {
      const prev = this.row(sc, k);
      const n = normalizeDraft(draft, { defaultTimezone: this.tz, keepEnabled: prev ? prev.enabled === 1 : false });
      const cols = toRowCols(n);
      const next = this.nextRunFor(cols, n, prev?.last_run);
      const now = isoZ(this.clock());
      if (prev) {
        this.db.prepare("UPDATE schedules SET enabled = ?, interval_s = ?, cron = ?, window_start = ?, window_end = ?, days = ?, timezone = ?, next_run = ?, updated = ? WHERE scope = ? AND key = ?")
          .run(cols.enabled, cols.interval_s, cols.cron, cols.window_start, cols.window_end, cols.days, cols.timezone, next, now, sc, k);
      } else {
        this.db.prepare("INSERT INTO schedules (scope, key, enabled, interval_s, cron, window_start, window_end, days, timezone, next_run, last_run, last_result, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)")
          .run(sc, k, cols.enabled, cols.interval_s, cols.cron, cols.window_start, cols.window_end, cols.days, cols.timezone, next, now);
      }
      return scheduleFromRow(this.row(sc, k) as Row);
    });
  }

  /** Switch a configured schedule on or off (an unconfigured target cannot be switched on: it has no schedule). */
  setEnabled(scope: ScheduleScope, key: string, on: boolean): YttSchedule {
    const sc = checkScope(scope);
    const k = checkTarget(key);
    if (typeof on !== "boolean") throw new ScheduleError("bad-enabled", "enabled must be true or false", "enabled");
    return this.tx(() => {
      const prev = this.row(sc, k);
      if (!prev) throw new ScheduleError("not-configured", sc + " " + k + " has no schedule yet; save one first", "key");
      const cur = scheduleFromRow(prev);
      if (on && cur.issue) throw new ScheduleError("corrupt-row", "cannot switch on a damaged schedule (" + cur.issue + "); save it again", "key");
      let next: string | null = null;
      if (on && cur.spec && cur.timezone) {
        const n: NormalizedSchedule = { enabled: true, timezone: cur.timezone, spec: cur.spec };
        next = this.nextRunFor(toRowCols(n), n, prev.last_run);
      }
      this.db.prepare("UPDATE schedules SET enabled = ?, next_run = ?, updated = ? WHERE scope = ? AND key = ?").run(on ? 1 : 0, next, isoZ(this.clock()), sc, k);
      return scheduleFromRow(this.row(sc, k) as Row);
    });
  }

  /** Remove one target's schedule (it goes back to the default: off). True when a row was removed. */
  remove(scope: ScheduleScope, key: string): boolean {
    const sc = checkScope(scope);
    const k = checkTarget(key);
    return this.tx(() => Number(this.db.prepare("DELETE FROM schedules WHERE scope = ? AND key = ?").run(sc, k).changes) > 0);
  }
}
