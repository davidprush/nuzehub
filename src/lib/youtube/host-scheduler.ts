/**
 * Modular Plan Stage B7: YTT's host-side scheduler, running inside NuzeHub's Node server process (vite preview / dev), so due
 * channel and playlist schedules run with no browser tab open. Shadow mode only in this stage, and it is the default:
 *
 *   shadow  each due run is recorded in the YTT state database (runs row kind "ytt-scheduled", dry_run 1, status "shadow"; the
 *           schedule's last_run / last_result / next_run) with what it WOULD fetch. It makes no network request, writes no note,
 *           never touches the vault or data/youtube/transcripts/, never starts brain or any other process.
 *   off     nothing starts (NUZEHUB_YTT_SCHEDULER=off, or any value this release does not know).
 *
 * Behaviour:
 *   - One run at a time (single flight in this process; a compare-and-set on next_run so two processes never take one slot).
 *   - Every due target goes through the Stage B3 CooldownController kept in the same database: while YouTube has the "rss"
 *     method cooling down, or the hourly cap is used up, the run is recorded as "skipped-cooldown" and nothing is executed.
 *   - Sleep / wake: a tick that comes much later than planned (the Mac slept) is counted as a wake; overdue schedules run once
 *     each, oldest first, and their next run is the first slot after now (skipped slots are only counted, see schedule-due.ts).
 *   - Fault isolation: a run that throws or times out is recorded as "error" for that target only; the others still run.
 *   - Crash safety: a slot is claimed (next_run moved on + a "running" runs row) in one transaction; a server killed mid-run
 *     leaves that row, and the next start marks it "interrupted" (its slot is not run twice). Nothing half-written is possible:
 *     shadow mode writes no files, and every database write is one transaction.
 *   - Quiet when idle: with no data/youtube/state.sqlite it only checks that the file exists, once per tick (default 60 s); it
 *     creates nothing. With a database and no schedule switched on it opens it read-only (immutable when closed, so not even
 *     -wal / -shm side files appear) and only again when the file changes or a planned run time comes.
 *
 * Stage B9: a third mode, native. With NUZEHUB_YT_ENGINE=native (environment, .env.local or .env) and NUZEHUB_YTT_SCHEDULER
 * unset, due runs go through NuzeHub's native engine (native-engine.ts, loaded only then): the target's feed is checked, new
 * videos are queued, their captions fetched through the cool-down gate and the transcript notes written (vault under
 * NUZEHUB_VAULT, else data/youtube/transcripts/). Same single flight, slot claiming, cool-down skip and crash recovery as
 * shadow; the runs row is dry_run 0, status "ok" (or error / skipped), with notes_written. NUZEHUB_YTT_SCHEDULER=shadow keeps
 * shadow mode even then, and =off switches it off. With NUZEHUB_YT_ENGINE unset (the default) nothing changes from Stage B7.
 *
 * Never imports AUT (automate), the brain adapter or anything that spawns; the native engine is imported only in native mode.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { YoutubeStateStore, STATE_SCHEMA_VERSION } from "./state-store.ts";
import { CooldownController, type CooldownConfig, type CooldownStore } from "./cooldown.ts";
import { evaluateAll, earliestWaiting, type DueEntry } from "./schedule-due.ts";
import type { ScheduleScope } from "./schedule-config.ts";
import { nativeSetExplicitly } from "./engine-select.ts";
import { readEnvSetting } from "../host/env-file.ts";

export const HOST_SCHEDULER_SCHEMA = "nuzehub-ytt-host-scheduler/1";
export const RUN_KIND = "ytt-scheduled";
export const DEFAULT_TICK_MS = 60_000;
export const DEFAULT_RUN_TIMEOUT_MS = 120_000;
/** The B3 method a scheduled check goes through (the RSS feed is the first thing a real run would request). */
export const SCHEDULE_METHOD = "rss";

export type SchedulerMode = "shadow" | "off" | "native";
export type Target = { scope: ScheduleScope; key: string };
export type RunStatus = "shadow" | "ok" | "skipped-cooldown" | "skipped" | "error" | "interrupted";
export type ExecuteResult = { status: "shadow" | "ok" | "error" | "skipped-cooldown" | "skipped"; detail: string; would?: string[]; notesWritten?: number };
/** store: the scheduler's open state database (Stage B9; the native executor runs on it). */
export type ExecuteContext = { signal: AbortSignal; cooldown: CooldownController; now: number; slot: string; missed: number; store?: YoutubeStateStore };
/** Runs one due target: shadowExecute (B7) or the native executor (B9); tests may pass their own through the options. */
export type Executor = (target: Target, ctx: ExecuteContext) => Promise<ExecuteResult> | ExecuteResult;

export type HostSchedulerOptions = {
  /** NuzeHub's data folder (default <cwd>/data, the folder data/instance.json lives in). */
  dataDir?: string;
  /** The YTT state database (default <dataDir>/youtube/state.sqlite). */
  dbPath?: string;
  /** Environment to read NUZEHUB_YTT_SCHEDULER from (default process.env). */
  env?: Record<string, string | undefined>;
  /** NUZEHUB_YT_ENGINE as set (tests); default: the environment, then .env.local, then .env in the working folder. */
  engine?: string;
  /** Force a mode (tests); default from the environment, which defaults to shadow. */
  mode?: SchedulerMode;
  tickMs?: number;
  runTimeoutMs?: number;
  now?: () => number;
  executor?: Executor;
  cooldown?: CooldownConfig;
  log?: (line: string) => void;
  /** Listen for process exit / SIGINT / SIGTERM to stop cleanly (default true; tests that drive ticks pass false). */
  handleSignals?: boolean;
};

export type TickReport = {
  at: number;
  busy: boolean;
  wake: boolean;
  db: "absent" | "unchanged" | "read" | "newer-schema" | "not-schema-4" | "unreadable";
  due: number;
  ran: Array<{ scope: ScheduleScope; key: string; slot: string; missed: number; status: RunStatus; runId: number }>;
  planned: number;
  recovered: number;
};

export type SchedulerStatus = {
  schema: typeof HOST_SCHEDULER_SCHEMA;
  mode: SchedulerMode;
  modeReason: string;
  running: boolean;
  dbPath: string;
  dbPresent: boolean;
  ticks: number;
  wakes: number;
  runs: number;
  skippedCooldown: number;
  errors: number;
  busySkips: number;
  recovered: number;
  notesWritten: number;
  lastTickAt: number | null;
  nextWakeAt: number | null;
};

/** NUZEHUB_YTT_SCHEDULER: unset / "" / "shadow" = shadow (the default); "off" (or 0/false/no/disabled) = off; anything else = off.
 * Stage B9: unset / "" with NUZEHUB_YT_ENGINE=native (engine) = native; an explicit "shadow" stays shadow. */
export function resolveMode(env: Record<string, string | undefined> = process.env, engine?: string): { mode: SchedulerMode; reason: string } {
  const raw = env.NUZEHUB_YTT_SCHEDULER;
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "" && nativeSetExplicitly(engine)) return { mode: "native", reason: "NUZEHUB_YT_ENGINE=native" };
  if (v === "" || v === "shadow") return { mode: "shadow", reason: raw === undefined || v === "" ? "default" : "NUZEHUB_YTT_SCHEDULER=shadow" };
  if (["off", "0", "false", "no", "disabled", "disable"].includes(v)) return { mode: "off", reason: "NUZEHUB_YTT_SCHEDULER=" + v };
  return { mode: "off", reason: "NUZEHUB_YTT_SCHEDULER has a value this release does not know (only shadow or off), so it stays off" };
}

/** Stage B7's only executor: record what a real run would fetch. No network, no files, no processes. */
export const shadowExecute: Executor = (target) => {
  const feed = target.scope === "channel" ? "the RSS feed of channel " + target.key : "the RSS feed of playlist " + target.key;
  const would = ["check " + feed, "queue the new videos it lists", "fetch their captions through the cool-down gate", "write their transcript notes"];
  return { status: "shadow", detail: "shadow: would " + would.join(", then ") + "; nothing was fetched and no note was written", would };
};

/** Stage B9: the native executor. native-engine.ts is imported on the first native run only (never in shadow / off mode). */
export function nativeExecutor(opts: { dataDir: string; dbPath?: string; setting?: (name: string) => string | undefined }): Executor {
  let mod: Promise<typeof import("./native-engine.ts")> | null = null;
  return async (target, ctx) => {
    if (!ctx.store) return { status: "error", detail: "error: the native run needs the scheduler's state database" };
    mod ??= import("./native-engine.ts");
    const m = await mod;
    return m.runScheduledTarget({ dataDir: opts.dataDir, dbPath: opts.dbPath, setting: opts.setting }, ctx.store, target, ctx.signal);
  };
}

const isoZ = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
type Row = Record<string, unknown>;
const plain = (r: unknown): Row => ({ ...(r as Row) });

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function sig(path: string): string {
  const part = (p: string): string => {
    try {
      const s = statSync(p);
      return s.size + "@" + s.mtimeMs;
    } catch {
      return "-";
    }
  };
  return part(path) + "|" + part(path + "-wal");
}

type Peek = { kind: "absent" | "newer-schema" | "not-schema-4" | "unreadable" } | { kind: "read"; entries: DueEntry[]; stale: Array<{ id: number; owner: Row | null }> };

/** Read the schedules (and stale running rows) without writing: immutable when the database is closed, read-only otherwise. */
function peek(path: string, now: number, boot: string): Peek {
  if (!existsSync(path)) return { kind: "absent" };
  let db: DatabaseSync | null = null;
  try {
    if (existsSync(path + "-wal")) db = new DatabaseSync(path, { readOnly: true });
    else {
      const url = pathToFileURL(path);
      url.searchParams.set("immutable", "1");
      db = new DatabaseSync(url, { readOnly: true });
    }
    const v = Number((db.prepare("PRAGMA user_version").get() as Row | undefined)?.user_version ?? 0);
    if (v > STATE_SCHEMA_VERSION) return { kind: "newer-schema" };
    const has = (t: string): boolean => Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
    if (v < 4 || !has("schedules") || !has("runs")) return { kind: "not-schema-4" };
    const rows = (db.prepare("SELECT * FROM schedules WHERE scope IN ('channel', 'playlist') ORDER BY scope, key").all() as Row[]).map(plain);
    const stale: Array<{ id: number; owner: Row | null }> = [];
    for (const r of db.prepare("SELECT id, error FROM runs WHERE kind = ? AND status = 'running'").all(RUN_KIND) as Row[]) {
      let owner: Row | null = null;
      try {
        owner = JSON.parse(String(r.error ?? "null")) as Row | null;
      } catch {
        owner = null;
      }
      const mine = owner && Number(owner.pid) === process.pid && owner.boot === boot;
      if (!mine && !(owner && Number(owner.pid) !== process.pid && pidAlive(Number(owner.pid)))) stale.push({ id: Number(r.id), owner });
    }
    return { kind: "read", entries: evaluateAll(rows, now), stale };
  } catch {
    return { kind: "unreadable" };
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}

export class HostScheduler {
  readonly mode: SchedulerMode;
  readonly modeReason: string;
  readonly dbPath: string;
  private readonly tickMs: number;
  private readonly runTimeoutMs: number;
  private readonly clock: () => number;
  private readonly exec: Executor;
  private readonly cdCfg: CooldownConfig;
  private readonly log: (line: string) => void;
  private readonly signals: boolean;
  private readonly boot = Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<TickReport> | null = null;
  private started = false;
  private stopped = false;
  private lastSig: string | null = null;
  private nextWakeAt: number | null = null;
  private lastTickAt: number | null = null;
  private recoveryPending = true;
  private open: { store: YoutubeStateStore; runId: number | null; target: Target | null; abort: AbortController } | null = null;
  private loggedDb = "";
  private readonly counters = { ticks: 0, wakes: 0, runs: 0, skippedCooldown: 0, errors: 0, busySkips: 0, recovered: 0, notesWritten: 0 };
  private readonly onExit = (): void => this.stop();
  private readonly onSignal = (sig: NodeJS.Signals): void => {
    this.stop();
    process.removeListener(sig, this.onSignal);
    // keep the default action when nobody else handles the signal (vite preview handles SIGTERM itself)
    if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
  };

  constructor(opts: HostSchedulerOptions = {}) {
    const env = opts.env ?? process.env;
    const m = opts.mode ? { mode: opts.mode, reason: "option" } : resolveMode(env, opts.engine ?? readEnvSetting("NUZEHUB_YT_ENGINE", process.cwd(), env));
    this.mode = m.mode;
    this.modeReason = m.reason;
    const dataDir = resolve(opts.dataDir ?? join(process.cwd(), "data"));
    this.dbPath = resolve(opts.dbPath ?? join(dataDir, "youtube", "state.sqlite"));
    this.tickMs = Math.max(50, Math.trunc(opts.tickMs ?? DEFAULT_TICK_MS));
    this.runTimeoutMs = Math.max(10, Math.trunc(opts.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS));
    this.clock = opts.now ?? Date.now;
    this.exec = opts.executor ?? (this.mode === "native" ? nativeExecutor({ dataDir, dbPath: this.dbPath, setting: (name) => readEnvSetting(name, process.cwd(), env) }) : shadowExecute);
    this.cdCfg = { methods: [SCHEDULE_METHOD], ...(opts.cooldown ?? {}) };
    this.log = opts.log ?? ((line: string) => console.log(line));
    this.signals = opts.handleSignals !== false;
  }

  /** Start the loop (idempotent). Off mode logs one line and starts nothing. */
  start(): this {
    if (this.started || this.stopped) return this;
    this.started = true;
    if (this.mode === "off") {
      this.log("[nuzehub] YTT scheduler: off (" + this.modeReason + "); nothing runs on a schedule");
      return this;
    }
    if (this.mode === "native") this.log("[nuzehub] YTT scheduler: native mode (" + this.modeReason + ") - runs due channel/playlist schedules with no browser open through NuzeHub's native YouTube engine and writes their transcript notes; schedules stay off until one is switched on");
    else this.log("[nuzehub] YTT scheduler: shadow mode (" + this.modeReason + ") - runs due channel/playlist schedules with no browser open, records what it would fetch, writes no notes; schedules stay off until one is switched on");
    if (this.signals) {
      process.once("exit", this.onExit);
      process.on("SIGINT", this.onSignal);
      process.on("SIGTERM", this.onSignal);
    }
    this.arm(0);
    return this;
  }

  private arm(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick().finally(() => this.arm(this.tickMs));
    }, delay);
    this.timer.unref?.();
  }

  /** Stop the loop now (synchronous). A run in progress is marked interrupted and the database is closed. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.signals) {
      process.removeListener("exit", this.onExit);
      process.removeListener("SIGINT", this.onSignal);
      process.removeListener("SIGTERM", this.onSignal);
    }
    const o = this.open;
    this.open = null;
    if (o) {
      o.abort.abort();
      try {
        if (o.runId !== null) this.finish(o.store, o.runId, o.target, "interrupted", "interrupted: the server stopped during this run (its slot is not run again)");
      } catch {
        /* best effort: the next start marks it interrupted */
      }
      try {
        o.store.close();
      } catch {
        /* ignore */
      }
    }
    if (this.started && this.mode !== "off") this.log("[nuzehub] YTT scheduler: stopped");
  }

  /** Resolves when no tick is running. */
  async whenIdle(): Promise<void> {
    while (this.inflight) await this.inflight.catch(() => undefined);
  }

  status(): SchedulerStatus {
    return {
      schema: HOST_SCHEDULER_SCHEMA, mode: this.mode, modeReason: this.modeReason, running: this.started && !this.stopped && this.mode !== "off",
      dbPath: this.dbPath, dbPresent: existsSync(this.dbPath), ...this.counters, lastTickAt: this.lastTickAt, nextWakeAt: this.nextWakeAt,
    };
  }

  /** One pass. Single flight: a tick that starts while another runs returns busy and does nothing. */
  tick(): Promise<TickReport> {
    if (this.inflight) {
      this.counters.busySkips++;
      return Promise.resolve({ at: this.clock(), busy: true, wake: false, db: "unchanged", due: 0, ran: [], planned: 0, recovered: 0 });
    }
    const p = this.pass().finally(() => {
      if (this.inflight === p) this.inflight = null;
    });
    this.inflight = p;
    return p;
  }

  private async pass(): Promise<TickReport> {
    const now = this.clock();
    const rep: TickReport = { at: now, busy: false, wake: false, db: "unchanged", due: 0, ran: [], planned: 0, recovered: 0 };
    if (this.mode === "off" || this.stopped) return rep;
    this.counters.ticks++;
    if (this.lastTickAt !== null && now - this.lastTickAt > this.tickMs * 3 + 5_000) {
      rep.wake = true;
      this.counters.wakes++;
      this.log("[nuzehub] YTT scheduler: woke after " + Math.round((now - this.lastTickAt) / 1000) + " s (sleep or a paused process); catching up due schedules once each");
    }
    this.lastTickAt = now;
    const s = sig(this.dbPath);
    if (!rep.wake && !this.recoveryPending && s === this.lastSig && (this.nextWakeAt === null || now < this.nextWakeAt)) return rep;
    const pk = peek(this.dbPath, now, this.boot);
    rep.db = pk.kind;
    if (pk.kind !== "read") {
      this.lastSig = s;
      this.nextWakeAt = null;
      if (pk.kind !== "absent" && this.loggedDb !== pk.kind) this.log("[nuzehub] YTT scheduler: the YTT state database is " + pk.kind + "; nothing runs");
      this.loggedDb = pk.kind;
      return rep;
    }
    this.loggedDb = "";
    const due = pk.entries.filter((e) => e.verdict.state === "due");
    const unplanned = pk.entries.filter((e) => e.verdict.state === "unplanned");
    rep.due = due.length;
    if (!due.length && !unplanned.length && !pk.stale.length) {
      this.recoveryPending = false;
      this.lastSig = s;
      this.nextWakeAt = earliestWaiting(pk.entries);
      return rep;
    }
    const store = new YoutubeStateStore({ path: this.dbPath, now: this.clock });
    const abort = new AbortController();
    this.open = { store, runId: null, target: null, abort };
    try {
      for (const st of pk.stale) {
        if (this.finishIfRunning(store, st.id, st.owner)) rep.recovered++;
      }
      this.counters.recovered += rep.recovered;
      if (rep.recovered) this.log("[nuzehub] YTT scheduler: marked " + rep.recovered + " run(s) left by a stopped server as interrupted");
      this.recoveryPending = false;
      for (const e of unplanned) {
        if (e.verdict.state !== "unplanned") continue;
        const r = store.db.prepare("UPDATE schedules SET next_run = ? WHERE scope = ? AND key = ? AND enabled = 1 AND next_run IS NULL").run(e.verdict.nextRun, e.schedule.scope, e.schedule.key);
        rep.planned += Number(r.changes);
      }
      const cooldown = new CooldownController(this.cdCfg, { store: store.cooldownStore() as unknown as CooldownStore, now: this.clock });
      for (const e of due) {
        if (this.stopped) break;
        if (e.verdict.state !== "due") continue;
        const r = await this.runOne(store, cooldown, e, rep.wake, abort);
        if (r) rep.ran.push(r);
      }
    } finally {
      if (this.open && this.open.store === store) {
        this.open = null;
        try {
          store.close();
        } catch {
          /* ignore */
        }
      }
      this.lastSig = null;
    }
    return rep;
  }

  private claim(store: YoutubeStateStore, e: DueEntry, wake: boolean): number | null {
    const v = e.verdict;
    if (v.state !== "due") return null;
    const { scope, key } = e.schedule;
    const db = store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const nowIso = isoZ(this.clock());
      const r = db.prepare("UPDATE schedules SET next_run = ?, last_run = ? WHERE scope = ? AND key = ? AND enabled = 1 AND next_run = ?").run(v.nextRun, nowIso, scope, key, v.slot);
      if (Number(r.changes) !== 1) {
        db.exec("ROLLBACK");
        return null;
      }
      const owner = JSON.stringify({ pid: process.pid, boot: this.boot, scope, key, slot: v.slot, missed: v.missed, wake });
      const ins = db.prepare("INSERT INTO runs (kind, dry_run, started, channels, status, error) VALUES (?, ?, ?, ?, 'running', ?)").run(RUN_KIND, this.mode === "shadow" ? 1 : 0, nowIso, 1, owner);
      db.exec("COMMIT");
      return Number(ins.lastInsertRowid);
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw err;
    }
  }

  private finish(store: YoutubeStateStore, runId: number, target: Target | null, status: RunStatus, detail: string, extra: Row = {}): void {
    const db = store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      const at = isoZ(this.clock());
      const notes = Number(extra.notesWritten ?? 0) || 0;
      db.prepare("UPDATE runs SET finished = ?, status = ?, error = ?, errors = ?, notes_written = ? WHERE id = ?").run(at, status, detail.slice(0, 2000), status === "error" ? 1 : 0, notes, runId);
      const t = target;
      if (t) db.prepare("UPDATE schedules SET last_result = ? WHERE scope = ? AND key = ?").run(JSON.stringify({ at, runId, status, mode: this.mode, notesWritten: 0, detail: detail.slice(0, 500), ...extra }), t.scope, t.key);
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw err;
    }
  }

  private finishIfRunning(store: YoutubeStateStore, runId: number, owner: Row | null): boolean {
    const row = store.db.prepare("SELECT status FROM runs WHERE id = ?").get(runId) as Row | undefined;
    if (!row || row.status !== "running") return false;
    const target = owner && (owner.scope === "channel" || owner.scope === "playlist") && typeof owner.key === "string" ? { scope: owner.scope as ScheduleScope, key: owner.key } : null;
    this.finish(store, runId, target, "interrupted", "interrupted: the server stopped during this run (recovered at the next start; the slot was not run again)", { slot: owner?.slot ?? null });
    return true;
  }

  private async runOne(store: YoutubeStateStore, cooldown: CooldownController, e: DueEntry, wake: boolean, abort: AbortController): Promise<TickReport["ran"][number] | null> {
    const v = e.verdict;
    if (v.state !== "due") return null;
    const target: Target = { scope: e.schedule.scope, key: e.schedule.key };
    const runId = this.claim(store, e, wake);
    if (runId === null) return null;
    if (this.open) {
      this.open.runId = runId;
      this.open.target = target;
    }
    const base = { slot: v.slot, missed: v.missed, wake, nextRun: v.nextRun };
    let status: RunStatus;
    let detail: string;
    let extra: Row = base;
    let notes = 0;
    const followed = target.scope === "channel"
      ? (store.db.prepare("SELECT paused FROM channels WHERE channel_id = ? AND removed = 0").get(target.key) as Row | undefined)
      : (store.db.prepare("SELECT 1 AS ok FROM playlists WHERE playlist_id = ?").get(target.key) as Row | undefined);
    if (!followed) {
      status = "skipped";
      detail = "skipped: YTT does not follow this " + target.scope + " (any more); nothing was run";
    } else if (target.scope === "channel" && Number(followed.paused ?? 0) === 1) {
      status = "skipped";
      detail = "skipped: this channel is paused in YTT; nothing was run";
    } else {
      cooldown.reload();
      const d = cooldown.canRequest(SCHEDULE_METHOD);
      if (!d.allowed) {
        status = "skipped-cooldown";
        detail = "skipped: YouTube " + (d.reason === "hourly_cap" ? "hourly request cap reached" : "has the RSS method cooling down") + " until " + d.retryAt + "; no request was made";
        extra = { ...base, reason: d.reason, retryAt: d.retryAt };
        this.counters.skippedCooldown++;
      } else {
        try {
          const res = await Promise.race([
            Promise.resolve().then(() => this.exec(target, { signal: abort.signal, cooldown, now: this.clock(), slot: v.slot, missed: v.missed, store })),
            new Promise<never>((_, rej) => {
              const t = setTimeout(() => rej(new Error("timed out after " + this.runTimeoutMs + " ms")), this.runTimeoutMs);
              t.unref?.();
              abort.signal.addEventListener("abort", () => clearTimeout(t), { once: true });
            }),
          ]);
          status = res.status === "shadow" || res.status === "ok" || res.status === "skipped" || res.status === "skipped-cooldown" ? res.status : "error";
          detail = String(res.detail ?? "");
          if (res.would) extra = { ...base, would: res.would };
          if (typeof res.notesWritten === "number" && res.notesWritten > 0) {
            notes = res.notesWritten;
            extra = { ...extra, notesWritten: notes };
          }
          if (status === "skipped-cooldown") this.counters.skippedCooldown++;
        } catch (err) {
          status = "error";
          detail = "error: " + (err instanceof Error ? err.message : String(err)).slice(0, 300);
        }
      }
    }
    if (this.stopped) return { ...target, slot: v.slot, missed: v.missed, status: "interrupted", runId };
    if (this.open) {
      this.open.runId = null;
      this.open.target = null;
    }
    this.finish(store, runId, target, status, detail, extra);
    this.counters.runs++;
    this.counters.notesWritten += notes;
    if (status === "error") this.counters.errors++;
    this.log("[nuzehub] YTT scheduler (" + this.mode + "): " + target.scope + " " + target.key + " slot " + v.slot + (v.missed ? " (+" + v.missed + " missed)" : "") + " -> " + status + (notes ? "; " + notes + " note(s) written" : "; no notes written"));
    return { ...target, slot: v.slot, missed: v.missed, status, runId };
  }
}

/** Create and start the host scheduler (what NuzeHub's server calls at boot). */
export function startHostScheduler(opts: HostSchedulerOptions = {}): HostScheduler {
  return new HostScheduler(opts).start();
}
