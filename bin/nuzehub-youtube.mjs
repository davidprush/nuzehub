/**
 * nuzehub-youtube: the YouTube part of "nuzehub health --json" (Stage E1, ops-health/1 additive fields).
 *
 * Read-only and self-contained: it only reads counts from data/youtube/state.sqlite (the YTT state database) and the engine
 * setting from the process environment. It never creates, opens for writing, migrates or repairs anything: no database, no
 * -wal/-shm files (an immutable read-only connection is used whenever no live writer holds a WAL), no .env file, no network.
 * Everything it returns is a count, a boolean, a slug or a UTC timestamp; never a video id, a title, a URL, an error text, a
 * method name or a local path.
 *
 * Interface:  readYoutube(root, env?, nowMs?) -> YoutubeStatus (never throws)
 *             youtubeFields(status)           -> { counters, storage, last_run? } to merge into the ops-health/1 payload
 * See docs/STATUS-INTERFACE.md. Pure Node (node:sqlite is loaded only when a state database file exists).
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** Largest count ever reported (keeps every number short, so the payload size is bounded whatever the queue holds). */
export const COUNT_CAP = 999_999_999;

/** videos.status -> the four queue buckets of the status interface. */
export const QUEUE_BUCKETS = {
  pending: ["pending", "retry", "asr-queued"],
  running: ["asr-running"],
  failed: ["error", "no-captions", "restricted"],
  done: ["done"],
};

const clamp = (v) => {
  const n = typeof v === "bigint" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.min(Math.trunc(n), COUNT_CAP) : 0;
};

/** A UTC epoch in milliseconds (never capped like a count), limited to the year 2100. */
const epochMs = (v) => {
  const n = typeof v === "bigint" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.min(Math.trunc(n), 4_102_444_800_000) : 0;
};

/** The engine this process uses: always "native" since Stage B14 (the brain engine was removed; NUZEHUB_YT_ENGINE=brain or any
 * other value also runs native). The env argument is kept so callers do not change. */
export function engineFrom(env = process.env) {
  void env;
  return "native";
}

/** A status with nothing read yet. */
export function emptyStatus(engine, state = "not-initialized") {
  return {
    engine,
    state,
    initialized: state !== "not-initialized",
    queue: { pending: 0, running: 0, failed: 0, done: 0 },
    cooldown: { active: false, until_s: 0, methods: 0 },
    last_run: null,
  };
}

/** "2026-12-13T09:15:00-05:00" (or Z) -> "2026-12-13T14:15:00Z"; null when it is not a date. */
export function utcSeconds(text) {
  if (typeof text !== "string") return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** runs.status -> { slug (storage), ops (ops-health/1 last_run.status) }. */
export function runStatus(status, finished) {
  const s = typeof status === "string" ? status.trim().toLowerCase() : "";
  const slug = /^[a-z][a-z0-9-]{0,23}$/.test(s) ? s : s === "" ? (finished ? "ok" : "running") : "unknown";
  if (slug === "ok" || slug === "shadow" || slug === "done") return { slug, ops: "ok" };
  if (slug === "errors" || slug === "partial") return { slug, ops: "warn" };
  if (slug === "error" || slug === "failed") return { slug, ops: "down" };
  return { slug, ops: "unknown" };
}

function size(file) {
  try {
    const st = statSync(file);
    return st.isFile() ? st.size : -1;
  } catch {
    return 0;
  }
}

/**
 * How to open the database without creating files:
 *   no -wal content            immutable read-only (reads the main file; nothing else is touched)
 *   -wal content and -shm      normal read-only (the live writer's own files; nothing is created)
 *   -wal content, no -shm      cannot be read without creating -shm: "unreadable" this time
 */
export function openPlan(dbFile) {
  const wal = size(dbFile + "-wal");
  if (wal <= 0) return { mode: "immutable" };
  return size(dbFile + "-shm") > 0 ? { mode: "live" } : { mode: "blocked" };
}

function readCounts(db, nowMs) {
  const out = emptyStatus("brain", "ok");
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name)));
  if (!tables.has("videos")) return null;
  out.initialized = true;
  for (const r of db.prepare("SELECT status, COUNT(*) AS n FROM videos GROUP BY status").all()) {
    const st = String(r.status);
    for (const [bucket, list] of Object.entries(QUEUE_BUCKETS)) {
      if (list.includes(st)) out.queue[bucket] = Math.min(COUNT_CAP, out.queue[bucket] + clamp(r.n));
    }
  }
  if (tables.has("runs")) {
    const r = db.prepare("SELECT * FROM runs ORDER BY id DESC LIMIT 1").get();
    if (r) {
      const at = utcSeconds(typeof r.finished === "string" && r.finished ? r.finished : r.started);
      if (at) {
        const st = runStatus(r.status, Boolean(r.finished));
        out.last_run = {
          at,
          status: st.ops,
          slug: st.slug,
          found: clamp(r.found),
          queued: clamp(r.queued),
          errors: clamp(r.errors),
          notes: clamp(r.notes_written),
          dry_run: Number(r.dry_run) === 1,
        };
      }
    }
  }
  let methods = 0;
  let untilMs = 0;
  if (tables.has("cooldown_methods")) {
    const r = db.prepare("SELECT COUNT(*) AS n, MAX(cooldown_until) AS u FROM cooldown_methods WHERE cooldown_until > ?").get(nowMs);
    methods += clamp(r.n);
    untilMs = Math.max(untilMs, epochMs(r.u));
  }
  if (tables.has("cooldown_meta")) {
    const r = db.prepare("SELECT v FROM cooldown_meta WHERE k = 'chain'").get();
    if (r) {
      try {
        const until = JSON.parse(String(r.v)).cooldownUntil;
        if (typeof until === "number" && until > nowMs) {
          methods += 1;
          untilMs = Math.max(untilMs, epochMs(until));
        }
      } catch {
        /* an unreadable chain row counts as nothing */
      }
    }
  }
  if (tables.has("source_runs")) {
    const nowUtc = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");
    const r = db.prepare("SELECT COUNT(*) AS n, MAX(cooldown_until) AS u FROM source_runs WHERE cooldown_until IS NOT NULL AND cooldown_until > ?").get(nowUtc);
    methods += clamp(r.n);
    const u = typeof r.u === "string" ? Date.parse(r.u) : NaN;
    if (Number.isFinite(u)) untilMs = Math.max(untilMs, epochMs(u));
  }
  out.cooldown = { active: methods > 0, until_s: methods > 0 ? Math.floor(untilMs / 1000) : 0, methods: Math.min(methods, COUNT_CAP) };
  return out;
}

/** The YouTube status of the NuzeHub folder root. Never throws, never writes, never creates a file. */
export async function readYoutube(root, env = process.env, nowMs = Date.now()) {
  const engine = engineFrom(env);
  const dbFile = join(root, "data", "youtube", "state.sqlite");
  const bytes = size(dbFile);
  if (bytes === 0) return emptyStatus(engine);
  const unreadable = () => ({ ...emptyStatus(engine, "unreadable"), initialized: true });
  if (bytes < 0) return unreadable();
  let db = null;
  try {
    const plan = openPlan(dbFile);
    if (plan.mode === "blocked") return unreadable();
    const { DatabaseSync } = await import("node:sqlite");
    const target = plan.mode === "immutable" ? pathToFileURL(dbFile).href + "?immutable=1" : dbFile;
    db = new DatabaseSync(target, { readOnly: true });
    db.exec("PRAGMA query_only = 1");
    db.exec("PRAGMA busy_timeout = 250");
    const got = readCounts(db, nowMs);
    if (!got) return emptyStatus(engine);
    got.engine = engine;
    return got;
  } catch {
    return unreadable();
  } finally {
    try {
      db?.close();
    } catch {
      /* nothing to close */
    }
  }
}

/** The ops-health/1 fields for a YoutubeStatus: counters (integers and booleans), storage (slugs) and the optional last_run. */
export function youtubeFields(s) {
  const lr = s.last_run;
  const out = {
    counters: {
      yt_initialized: s.initialized,
      yt_queue_pending: s.queue.pending,
      yt_queue_running: s.queue.running,
      yt_queue_failed: s.queue.failed,
      yt_queue_done: s.queue.done,
      yt_cooldown_active: s.cooldown.active,
      yt_cooldown_methods: s.cooldown.methods,
      yt_cooldown_until: s.cooldown.until_s,
      yt_last_found: lr ? lr.found : 0,
      yt_last_queued: lr ? lr.queued : 0,
      yt_last_errors: lr ? lr.errors : 0,
      yt_last_notes: lr ? lr.notes : 0,
      yt_last_dry_run: lr ? lr.dry_run : false,
    },
    storage: { yt_engine: s.engine, yt_state: s.state, yt_last_status: lr ? lr.slug : "none" },
  };
  if (lr) out.last_run = { at: lr.at, status: lr.status };
  return out;
}
