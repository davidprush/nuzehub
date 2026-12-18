/** Stage B5: state-store.ts — Second Brain 1.6.8 state.py parity (DDL, 81 operations, tables), schema 4, transactions,
 * crash consistency under SIGKILL, sqlite3 CLI + Python interop, the B3 cool-down model. Every test uses a private temp
 * folder (or :memory:) that it removes. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, SB_SCHEMA_VERSION, STATE_SCHEMA_VERSION, STATUSES, StateError, YoutubeStateStore, defaultStatePath, nowIso, utcIso } from "./state-store.ts";
import { runChild } from "../../../fixtures/youtube-store/kill-kit.ts";
import { CooldownController, SqliteCooldownStore, emptyState, type CooldownStore } from "../../../fixtures/youtube-store/b3-gate.ts";

const FX = new URL("../../../fixtures/youtube-store/", import.meta.url);
const json = (p: string): any => JSON.parse(readFileSync(new URL(p, FX), "utf8"));
const OPS = json("state-ops.json").ops as Array<[string, any[], Record<string, any>]>;
const SBS = json("expected/state.sb.json");
const DDL = json("expected/ddl.sb.json");
const scratch = (tag: string): string => mkdtempSync(join(tmpdir(), "b5-" + tag + "-"));

const TS_KEYS = new Set(["added", "updated", "discovered", "first_seen", "last_seen", "last_attempt", "last_ok", "started", "finished", "created"]);
/** Schema-4 columns, per table (dropped when comparing with Second Brain's schema-3 rows). */
const V4: Record<string, Set<string>> = { channels: new Set(["paused"]), videos: new Set(["last_error_class", "queued_at", "started_at", "finished_at"]), runs: new Set(["status", "error", "notes_written"]) };
const NONE = new Set<string>();
const OP_TABLE: Record<string, string> = { channels: "channels", find_channel: "channels", videos: "videos", video: "videos", due_videos: "videos", last_run: "runs" };
function norm(x: any, drop: Set<string> = NONE): any {
  if (x === undefined) return null;
  if (Array.isArray(x)) return x.map((v) => norm(v, drop));
  if (x && typeof x === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(x)) {
      if (drop.has(k)) continue;
      out[k] = TS_KEYS.has(k) && v !== null ? "T" : norm(v, drop);
    }
    return out;
  }
  return x;
}

function call(st: YoutubeStateStore, name: string, a: any[], kw: Record<string, any>): unknown {
  switch (name) {
    case "upsert_channel": return st.upsertChannel(a[0], kw);
    case "link_source": return st.linkSource(a[0], a[1]);
    case "channels": return st.channels({ includeRemoved: kw.include_removed });
    case "manual_add": return st.manualAdd(a[0], kw);
    case "manual_remove": return st.manualRemove(a[0]);
    case "watched_ids": return st.watchedIds();
    case "find_channel": return st.findChannel(a[0]);
    case "unlink_missing": return st.unlinkMissing(a[0], a[1]);
    case "mark_channel": return st.markChannel(a[0], kw);
    case "upsert_playlist": return st.upsertPlaylist(a[0], { title: kw.title, channelId: kw.channel_id, follow: kw.follow, origin: kw.origin });
    case "playlists": return st.playlists({ followedOnly: kw.followed_only });
    case "add_video": return st.addVideo(a[0], { origin: kw.origin, discoveredBy: kw.discovered_by, status: kw.status, lastError: kw.last_error });
    case "has_video": return st.hasVideo(a[0]);
    case "videos": return st.videos({ channelId: kw.channel_id, status: kw.status, limit: kw.limit });
    case "counts": return st.counts();
    case "update_video": return st.updateVideo(a[0], kw);
    case "by_transcript_source": return st.byTranscriptSource();
    case "retry_failed": return st.retryFailed(a[0] ?? "");
    case "due_videos": return st.dueVideos({ includeDone: kw.include_done, videoIds: kw.video_ids });
    case "fill_video_meta": return st.fillVideoMeta(a[0], a[1]);
    case "video": return st.video(a[0]);
    case "save_segments": return st.saveSegments(a[0], a[1].map(([s, e, t]: [number, number | null, string]) => ({ start_ms: s, end_ms: e, text: t })));
    case "segments": return st.segments(a[0]);
    case "folder": return st.folder(a[0], a[1], a[2], a[3]);
    case "source_ok": return st.sourceOk(a[0], a[1], a[2]);
    case "source_failed": return st.sourceFailed(a[0], a[1], a[2], a[3]);
    case "cooling_down": return st.coolingDown(a[0]);
    case "source_health": return st.sourceHealth();
    case "start_run": return st.startRun(a[0], a[1]);
    case "finish_run": return st.finishRun(a[0], kw);
    case "last_run": return st.lastRun();
    case "set_asr_opt": return st.setAsrOpt(a[0], a[1]);
    default: throw new Error("unmapped op " + name);
  }
}
const ORDER: Record<string, string> = { meta: "key", channels: "channel_id", channel_sources: "channel_id, source", playlists: "playlist_id", videos: "video_id", segments: "video_id, idx", source_runs: "name", runs: "id", folders: "scope, key" };
function tables(st: YoutubeStateStore, dropV4: boolean): Record<string, any[]> {
  const out: Record<string, any[]> = {};
  for (const [t, o] of Object.entries(ORDER)) {
    let rows = st.db.prepare("SELECT * FROM " + t + " ORDER BY " + o).all() as any[];
    if (t === "meta" && dropV4) rows = rows.filter((r) => r.key !== "app").map((r) => (r.key === "schema_version" ? { ...r, value: String(SB_SCHEMA_VERSION) } : r));
    out[t] = norm(rows.map((r) => ({ ...r })), dropV4 ? V4[t] ?? NONE : NONE);
  }
  return out;
}
function runOps(st: YoutubeStateStore, dropV4: boolean): { same: number; got: any[] } {
  const got: any[] = [];
  let same = 0;
  OPS.forEach(([name, a, kw], i) => {
    let r: any;
    try {
      r = { op: name, ok: norm(call(st, name, structuredClone(a), structuredClone(kw)), dropV4 && OP_TABLE[name] ? V4[OP_TABLE[name]] : NONE) };
    } catch (e) {
      if (!(e instanceof StateError)) throw e;
      r = { op: name, error: "StateError" };
    }
    got.push(r);
    assert.deepEqual(r, SBS.ops[i], "op " + i + " " + name + " " + JSON.stringify(a));
    same++;
  });
  return { same, got };
}

test("schema 1-3 are Second Brain's: sqlite_master (every table, index and its SQL), user_version, WAL and foreign keys identical", () => {
  const tmp = scratch("st-ddl");
  try {
    const st = new YoutubeStateStore({ path: join(tmp, "youtube", "state.sqlite"), targetVersion: 3 });
    const ddl = (st.db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").all() as any[]).map((r) => [r.type, r.name, r.tbl_name, r.sql]);
    assert.deepEqual(ddl, DDL.sqlite_master);
    assert.deepEqual({ user_version: st.version(), journal_mode: (st.db.prepare("PRAGMA journal_mode").get() as any).journal_mode, foreign_keys: (st.db.prepare("PRAGMA foreign_keys").get() as any).foreign_keys }, DDL.info);
    assert.equal(SB_SCHEMA_VERSION, DDL.schema_version);
    assert.deepEqual([...STATUSES], DDL.statuses);
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Second Brain parity at schema 3: all " + OPS.length + " state.py operations return the same, and every table ends identical", () => {
  const tmp = scratch("st-ops3");
  try {
    const st = new YoutubeStateStore({ path: join(tmp, "s.sqlite"), targetVersion: 3 });
    assert.equal(runOps(st, false).same, 81);
    assert.deepEqual(tables(st, false), SBS.tables);
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Second Brain parity at schema 4 (NuzeHub's own): the same 81 operations and tables, the new columns aside", () => {
  const st = new YoutubeStateStore({ path: ":memory:" });
  assert.equal(st.version(), STATE_SCHEMA_VERSION);
  assert.equal(runOps(st, true).same, 81);
  assert.deepEqual(tables(st, true), SBS.tables);
  const v1 = st.video("v1")!;
  assert.ok(typeof v1.queued_at === "string");
  assert.equal((st.lastRun() as any).status, "running");
  assert.deepEqual(st.runs(5).map((r: any) => [r.id, r.status, r.errors]), [[2, "running", 0], [1, "errors", 1]]);
  st.close();
});

test("a state file Second Brain 1.6.8 made (schema 3) opens and upgrades in place to schema 4 with every row kept", () => {
  const tmp = scratch("st-up");
  try {
    const p = join(tmp, "youtube", "state.sqlite");
    mkdirSync(join(tmp, "youtube"));
    copyFileSync(new URL("sb-v3-state.sqlite", FX), p);
    const ro = new YoutubeStateStore({ path: p, readonly: true, targetVersion: 3 });
    assert.equal(ro.video("v1")!.title, "One");
    ro.close();
    const st = new YoutubeStateStore({ path: p });
    assert.equal(st.version(), 4);
    assert.equal(st.integrityCheck(), "ok");
    assert.deepEqual(tables(st, true), SBS.tables);
    const meta = Object.fromEntries((st.db.prepare("SELECT key, value FROM meta").all() as any[]).map((r) => [r.key, r.value]));
    assert.deepEqual(meta, { schema_version: "4", app: "nuzehub-youtube-state" });
    assert.equal((st.db.prepare("SELECT COUNT(*) AS n FROM channels WHERE paused = 0").get() as any).n, 3);
    st.close();
    assert.throws(() => new YoutubeStateStore({ path: p, readonly: true, targetVersion: 3 }), StateError, "schema 4 is not schema 3");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("schema guard: a database from a newer NuzeHub is refused and left untouched; migrations are idempotent", () => {
  const tmp = scratch("st-new");
  try {
    const p = join(tmp, "s.sqlite");
    new YoutubeStateStore({ path: p }).close();
    const raw = new DatabaseSync(p);
    raw.exec("PRAGMA user_version = 9");
    raw.close();
    const before = readFileSync(p);
    assert.throws(() => new YoutubeStateStore({ path: p }), /newer than this NuzeHub/);
    assert.ok(readFileSync(p).equals(before));
    assert.deepEqual(readdirSync(tmp).filter((f) => f.includes("corrupt")), []);
    const p2 = join(tmp, "t.sqlite");
    const a = new YoutubeStateStore({ path: p2 });
    a.addVideo({ video_id: "keep" }, { origin: "subscribed", discoveredBy: "x" });
    a.close();
    const b = new YoutubeStateStore({ path: p2 });
    assert.equal(b.migrate(), 4);
    assert.ok(b.hasVideo("keep"));
    b.close();
    assert.equal(Object.keys(MIGRATIONS).length, 4);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a damaged file (not a database) is set aside as <path>.corrupt-<time> and a clean database is created", () => {
  const tmp = scratch("st-bad");
  try {
    const p = join(tmp, "youtube", "state.sqlite");
    mkdirSync(join(tmp, "youtube"));
    writeFileSync(p, "this is not a database ".repeat(400));
    const st = new YoutubeStateStore({ path: p, now: () => 1234 });
    assert.equal(st.openIssue, "corrupt");
    assert.equal(st.version(), 4);
    assert.ok(existsSync(p + ".corrupt-1234"));
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("default path is data/youtube/state.sqlite relative to the working folder (scratch cwd); folder 0700, file 0600", () => {
  const tmp = scratch("st-def");
  const cwd = process.cwd();
  try {
    process.chdir(tmp);
    assert.equal(defaultStatePath(), join("data", "youtube", "state.sqlite"));
    const st = new YoutubeStateStore();
    assert.equal(st.path, join("data", "youtube", "state.sqlite"));
    st.close();
    assert.equal(statSync(join(tmp, "data", "youtube")).mode & 0o777, 0o700);
    assert.equal(statSync(join(tmp, "data", "youtube", "state.sqlite")).mode & 0o777, 0o600);
  } finally {
    process.chdir(cwd);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("timestamps: now_iso is local time with offset (seconds), utc_iso is ...Z like Second Brain", () => {
  assert.match(nowIso(new Date(Date.UTC(2026, 11, 12, 22, 30, 5))), /^2026-12-1[23]T\d{2}:\d{2}:05[+-]\d{2}:\d{2}$/);
  assert.equal(utcIso(60, Date.UTC(2026, 11, 12, 22, 30, 5, 999)), "2026-12-12T22:31:05Z");
});

// --- transactions -------------------------------------------------------------------------------------------------------------
test("transactions: a throw inside tx() rolls back every write in it; nested tx() is a savepoint; upserts are idempotent", () => {
  const st = new YoutubeStateStore({ path: ":memory:" });
  st.addVideo({ video_id: "tx1", title: "t" }, { origin: "subscribed", discoveredBy: "x" });
  assert.throws(() => st.tx(() => {
    st.saveSegments("tx1", [{ start_ms: 0, text: "a" }]);
    st.updateVideo("tx1", { title: "changed" });
    st.setSetting("global", "", "fetch_per_run", 9);
    throw new Error("boom");
  }), /boom/);
  assert.deepEqual([st.segments("tx1").length, st.video("tx1")!.title, st.settingsFor("global")], [0, "t", {}]);
  st.tx(() => {
    st.updateVideo("tx1", { title: "outer" });
    assert.throws(() => st.tx(() => {
      st.updateVideo("tx1", { title: "inner" });
      throw new Error("inner fails");
    }));
    assert.equal(st.video("tx1")!.title, "outer");
  });
  assert.equal(st.video("tx1")!.title, "outer");
  for (let i = 0; i < 3; i++) {
    st.upsertChannel("UCi", { title: "Same" });
    st.linkSource("UCi", "manual");
    st.upsertPlaylist("PLi", { title: "P", follow: true });
    assert.equal(st.addVideo({ video_id: "tx1" }, { origin: "one-off", discoveredBy: "x" }), false);
    st.setSetting("channel", "UCi", "languages", ["en"]);
  }
  assert.deepEqual([st.channels().length, st.playlists().length, st.videos().length, Object.keys(st.settingsFor("channel", "UCi")).length], [1, 1, 1, 1]);
  assert.equal((st.db.prepare("SELECT COUNT(*) AS n FROM channel_sources").get() as any).n, 1);
  st.close();
});

test("recordTranscript (Second Brain _one): lines + row + note in one transaction; a failing note write keeps nothing", () => {
  const st = new YoutubeStateStore({ path: ":memory:" });
  st.addVideo({ video_id: "rt1" }, { origin: "subscribed", discoveredBy: "x" });
  const res = { meta: { title: "Filled", channel_title: "C" }, segments: [{ start_ms: 0, end_ms: 900, text: "hi" }], source: "innertube", language: "en", auto: true };
  assert.throws(() => st.recordTranscript("rt1", res, () => { throw new Error("note write failed"); }), /note write failed/);
  const v0 = st.video("rt1")!;
  assert.deepEqual([v0.status, v0.title, v0.attempts, st.segments("rt1").length], ["pending", "", 0, 0]);
  const v = st.recordTranscript("rt1", res, (row, fetched) => {
    assert.equal(row.title, "Filled");
    assert.equal(row.fetched, fetched);
    return { rel: "C/Filled.md", ulid: "01JB5TEST00000000000000099", hash: "abc" };
  });
  assert.deepEqual([v.status, v.title, v.attempts, v.captions_kind, v.note_rel, v.transcript_source, st.segments("rt1").length], ["done", "Filled", 1, "auto", "C/Filled.md", "innertube", 1]);
  assert.ok(typeof v.finished_at === "string");
  st.close();
});

test("queue: recordOutcome counts attempts, keeps error class + message, next_attempt only for retry; dueVideos honours it", () => {
  const st = new YoutubeStateStore({ path: ":memory:", now: () => Date.UTC(2026, 11, 12, 12, 0, 0) });
  st.addVideo({ video_id: "q1", published: "2026-01-01" }, { origin: "subscribed", discoveredBy: "x" });
  st.addVideo({ video_id: "q2", published: "2026-01-02" }, { origin: "subscribed", discoveredBy: "x" });
  st.startAttempt("q1");
  assert.equal(st.recordOutcome("q1", { status: "retry", errorClass: "rate_limited", error: "HTTP 429", nextAttempt: "2026-12-12T13:00:00Z" }), 1);
  assert.equal(st.recordOutcome("q2", { status: "no-captions", errorClass: "no_captions", nextAttempt: "2027-01-01T00:00:00Z" }), 1);
  const q1 = st.video("q1")!;
  assert.deepEqual([q1.status, q1.attempts, q1.last_error, q1.last_error_class, q1.next_attempt, typeof q1.started_at, typeof q1.finished_at], ["retry", 1, "HTTP 429", "rate_limited", "2026-12-12T13:00:00Z", "string", "string"]);
  assert.equal(st.video("q2")!.next_attempt, null);
  assert.deepEqual(st.dueVideos({ includeDone: false }).map((v) => v.video_id), []);
  assert.equal(st.recordOutcome("q1", { status: "retry", errorClass: "timeout", nextAttempt: "2026-12-12T11:59:59Z" }), 2);
  assert.deepEqual(st.dueVideos({ includeDone: false, limit: 5 }).map((v) => v.video_id), ["q1"]);
  assert.throws(() => st.recordOutcome("q1", { status: "nope" as never }), StateError);
  assert.throws(() => st.recordOutcome("zz", { status: "error" }), StateError);
  st.close();
});

test("settings: global < playlist < channel; schedules for Stage B6 (upsert, due by next_run, disabled never due)", () => {
  const st = new YoutubeStateStore({ path: ":memory:", now: () => Date.UTC(2026, 11, 12, 12, 0, 0) });
  st.setSetting("global", "", "languages", ["en"]);
  st.setSetting("global", "", "fetch_per_run", 50);
  st.setSetting("playlist", "PL1", "fetch_per_run", 10);
  st.setSetting("channel", "UC1", "languages", ["de", "en"]);
  assert.deepEqual(st.effectiveSettings("UC1", "PL1"), { languages: ["de", "en"], fetch_per_run: 10 });
  assert.deepEqual(st.effectiveSettings("UC2"), { languages: ["en"], fetch_per_run: 50 });
  assert.equal(st.deleteSetting("playlist", "PL1", "fetch_per_run"), true);
  assert.throws(() => st.setSetting("channel", "", "x", 1), StateError);
  assert.throws(() => st.setSetting("bogus" as never, "k", "x", 1), StateError);
  st.upsertSchedule("global", "", { interval_s: 3600, next_run: "2026-12-12T11:00:00Z" });
  st.upsertSchedule("channel", "UC1", { interval_s: 900, window_start: "06:00", window_end: "23:00", days: "mon,tue", timezone: "America/New_York", next_run: "2026-12-12T13:00:00Z" });
  st.upsertSchedule("playlist", "PL1", { enabled: false });
  assert.deepEqual(st.dueSchedules().map((s: any) => [s.scope, s.key]), [["global", ""]]);
  st.upsertSchedule("channel", "UC1", { next_run: "2026-12-12T12:00:00Z", last_result: "ok" });
  const s = st.schedule("channel", "UC1")!;
  assert.deepEqual([s.interval_s, s.window_start, s.timezone, s.last_result, s.enabled], [900, "06:00", "America/New_York", "ok", 1]);
  assert.equal(st.dueSchedules().length, 2);
  assert.equal(st.setChannelPaused("UC1", true), false, "no such channel yet");
  st.upsertChannel("UC1", { title: "One" });
  assert.equal(st.setChannelPaused("UC1", true), true);
  assert.equal(st.channels({ includeRemoved: true })[0].paused, 1);
  st.close();
});

// --- the B3 cool-down model in the same database ------------------------------------------------------------------------------
test("cool-down: the B3 CooldownController runs on store.cooldownStore(); a restart (new store on the file) sees the cool-down", async () => {
  const tmp = scratch("st-cool");
  try {
    const p = join(tmp, "youtube", "state.sqlite");
    const a = new YoutubeStateStore({ path: p });
    const store: CooldownStore = a.cooldownStore();
    const c1 = new CooldownController({ minIntervalMs: 0, jitterMs: 0, maxPerHour: 5, backoffBaseMs: 600_000 }, { store });
    await c1.guardRequest("rss", () => new Response("slow down", { status: 429 }));
    await c1.guardRequest("innertube", () => 1, { inspect: false });
    a.close();
    const b = new YoutubeStateStore({ path: p });
    const c2 = new CooldownController({ minIntervalMs: 0, jitterMs: 0, maxPerHour: 5, backoffBaseMs: 600_000 }, { store: b.cooldownStore() });
    assert.equal(c2.loadIssue, null);
    const d = c2.canRequest("rss");
    assert.ok(!d.allowed && d.reason === "cooling_down" && d.retryAfterMs > 590_000 && d.retryAfterMs <= 600_000);
    assert.equal(c2.used(), 2);
    assert.equal(c2.toFetcherHealth("rss").failures, 1);
    assert.equal(c2.canRequest("innertube").allowed, true);
    b.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("cool-down: the same state saved here and in B3's SqliteCooldownStore loads back identical; empty = null", () => {
  const tmp = scratch("st-cool2");
  try {
    const st = new YoutubeStateStore({ path: ":memory:" });
    const mine = st.cooldownStore();
    assert.deepEqual(mine.load(), { state: null, issue: null });
    const s = emptyState(1_765_000_000_000);
    s.methods.rss = { failures: 2, lastErrorClass: "rate_limited", lastErrorDetail: "http_429", lastOkAt: null, lastAttemptAt: 1_765_000_000_500, cooldownUntil: 1_765_000_600_000, paceAt: 1_765_000_000_500, paceGapMs: 2500 };
    s.methods.innertube = { failures: 0, lastErrorClass: null, lastErrorDetail: null, lastOkAt: 1_765_000_000_100, lastAttemptAt: 1_765_000_000_100, cooldownUntil: null, paceAt: null, paceGapMs: 0 };
    s.requests = [["innertube", 1_765_000_000_100], ["rss", 1_765_000_000_500]];
    s.pace = { at: 1_765_000_000_500, gapMs: 2500 };
    s.chain = { consecutiveLimits: 1, cooldownUntil: 1_765_000_300_000, lastErrorClass: "rate_limited", lastOkAt: 1_765_000_000_100 };
    const b3 = new SqliteCooldownStore(join(tmp, "b3.sqlite"));
    b3.save(s);
    mine.save(s);
    assert.deepEqual(mine.load(), b3.load());
    assert.deepEqual(mine.load().state, s);
    b3.close();
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// --- interop: sqlite3 CLI and Python, no NuzeHub running --------------------------------------------------------------------------
/** A tool on PATH, else the given base-system path (macOS ships /usr/bin/sqlite3); null = skip. python3 is PATH-only (on a fresh Mac
 * /usr/bin/python3 is a stub that offers to install developer tools). */
function tool(name: string, fallback = ""): string | null {
  const w = spawnSync("/bin/sh", ["-c", "command -v " + name], { encoding: "utf8" });
  if (w.status === 0 && w.stdout.trim()) return w.stdout.trim();
  return fallback && existsSync(fallback) ? fallback : null;
}
function sampleDb(p: string): void {
  const st = new YoutubeStateStore({ path: p });
  st.upsertChannel("UCinterop000000000000001", { title: "Interop \u00e9" });
  st.addVideo({ video_id: "interop0001", title: "Caf\u00e9 \u{1F389}", channel_id: "UCinterop000000000000001" }, { origin: "subscribed", discoveredBy: "x" });
  st.saveSegments("interop0001", Array.from({ length: 250 }, (_, i) => ({ start_ms: i * 1000, end_ms: i * 1000 + 800, text: "line " + i })));
  st.setSetting("channel", "UCinterop000000000000001", "languages", ["en"]);
  st.close();
}
const SQLITE3 = tool("sqlite3", "/usr/bin/sqlite3");
const PYTHON = tool("python3");
const PY_READ = [
  "import sqlite3, sys, json",
  "c = sqlite3.connect(sys.argv[1])",
  "q = lambda s: c.execute(s).fetchall()",
  "print(json.dumps({'integrity': q('PRAGMA integrity_check')[0][0], 'user_version': q('PRAGMA user_version')[0][0], 'journal': q('PRAGMA journal_mode')[0][0],",
  "  'videos': q('SELECT video_id, title, status FROM videos'), 'segments': q('SELECT COUNT(*), MIN(idx), MAX(idx) FROM segments')[0],",
  "  'settings': q('SELECT scope, key, name, value FROM settings'), 'tables': [r[0] for r in q(\"SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name\")]}))",
].join("\n");

test("interop: the sqlite3 command-line tool opens the database without NuzeHub: integrity ok, schema 4, WAL, rows readable", { skip: SQLITE3 ? false : "no sqlite3 binary on this machine" }, () => {
  const tmp = scratch("st-cli");
  try {
    const p = join(tmp, "youtube", "state.sqlite");
    sampleDb(p);
    const r = spawnSync(SQLITE3 as string, ["-batch", p, "PRAGMA integrity_check; PRAGMA user_version; PRAGMA journal_mode; SELECT title FROM videos; SELECT COUNT(*) FROM segments; SELECT value FROM settings;"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), ["ok", "4", "wal", "Caf\u00e9 \u{1F389}", "250", '["en"]']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("interop: Python's sqlite3 module reads the database without NuzeHub (UTF-8 text, every table)", { skip: PYTHON ? false : "no python3 on this machine" }, () => {
  const tmp = scratch("st-py");
  try {
    const p = join(tmp, "youtube", "state.sqlite");
    sampleDb(p);
    const r = spawnSync(PYTHON as string, ["-I", "-B", "-c", PY_READ, p], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    assert.equal(got.integrity, "ok");
    assert.equal(got.user_version, 4);
    assert.equal(got.journal, "wal");
    assert.deepEqual(got.videos, [["interop0001", "Caf\u00e9 \u{1F389}", "pending"]]);
    assert.deepEqual(got.segments, [250, 0, 249]);
    assert.deepEqual(got.settings, [["channel", "UCinterop000000000000001", "languages", '["en"]']]);
    assert.deepEqual(got.tables, ["channel_sources", "channels", "cooldown_meta", "cooldown_methods", "cooldown_requests", "folders", "meta", "playlists", "runs", "schedules", "segments", "settings", "source_runs", "sqlite_sequence", "videos"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// --- crash consistency: a real child process SIGKILLed mid-write ------------------------------------------------------------------
function externalCheck(p: string): void {
  if (SQLITE3) {
    const r = spawnSync(SQLITE3, ["-batch", p, "PRAGMA integrity_check;"], { encoding: "utf8" });
    assert.equal(r.stdout.trim(), "ok", "sqlite3 CLI integrity_check: " + r.stderr);
  }
  if (PYTHON) {
    const r = spawnSync(PYTHON, ["-I", "-B", "-c", "import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute('PRAGMA integrity_check').fetchone()[0])", p], { encoding: "utf8" });
    assert.equal(r.stdout.trim(), "ok", "python integrity_check: " + r.stderr);
  }
}

test("crash: SIGKILL inside a big uncommitted transaction leaves exactly the committed state (integrity ok in Node, sqlite3 and Python)", async () => {
  const tmp = scratch("st-kill");
  try {
    const p = join(tmp, "youtube", "state.sqlite");
    const r = await runChild(["mid-tx", p], "IN-TX");
    assert.equal(r.signal, "SIGKILL");
    assert.ok(r.out.includes("BASELINE"));
    const st = new YoutubeStateStore({ path: p });
    assert.equal(st.integrityCheck(), "ok");
    const v = st.video("crashvid001")!;
    assert.deepEqual([v.title, v.status, v.transcript_source], ["before", "done", "committed"]);
    assert.deepEqual(st.segments("crashvid001").map((s) => s.text), ["committed 0", "committed 1", "committed 2"]);
    assert.equal(st.hasVideo("crashvid002"), false);
    assert.deepEqual(st.settingsFor("channel", "UCcrash00000000000000001"), { fetch_per_run: 5 });
    assert.equal(st.lastRun(), null);
    st.close();
    externalCheck(p);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("crash: SIGKILL at random moments during back-to-back commits (3 runs) never leaves a half generation", async () => {
  for (let run = 0; run < 3; run++) {
    const tmp = scratch("st-loop");
    try {
      const p = join(tmp, "youtube", "state.sqlite");
      const r = await runChild(["loop", p], "GEN 50", Math.floor(Math.random() * 40));
      assert.equal(r.signal, "SIGKILL");
      const st = new YoutubeStateStore({ path: p });
      assert.equal(st.integrityCheck(), "ok");
      const title = String(st.video("loopvid0001")!.title);
      const g = Number(title.replace("gen ", ""));
      assert.ok(g >= 50, "committed generations: " + g);
      const segs = st.segments("loopvid0001");
      assert.equal(segs.length, 500);
      assert.ok(segs.every((s) => s.text === title), "every line belongs to " + title);
      assert.equal(st.runs(1)[0].kind, title);
      assert.equal((st.db.prepare("SELECT COUNT(*) AS n FROM runs").get() as any).n, g);
      st.close();
      externalCheck(p);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
});
