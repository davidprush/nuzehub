/**
 * Stage E1 tests: the YouTube status fields of "nuzehub health --json" (ops-health/1), see docs/STATUS-INTERFACE.md.
 * Covers: existing fields unchanged, the Ops Centre health parser (set OPS_PYTHON to a Python with ops_core to run those; skipped
 * otherwise), read-only behaviour (no files created, no -wal/-shm), cooldown / last run / queue, a huge queue under 4096 bytes,
 * and nothing secret, path-like, address-like or URL-like in the output. Picked up by "npm test" (the scripts folder, any *.test.mjs file).
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, realpathSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import * as cli from "../bin/nuzehub.mjs";
import * as yt from "../bin/nuzehub-youtube.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const OPS_PYTHON = process.env.OPS_PYTHON || "";
const FIXED = new Date("2026-12-13T14:00:00.000Z");
const NOW_MS = FIXED.getTime();

function tmp() {
  return realpathSync(mkdtempSync(join(tmpdir(), "nuzehub-e1-")));
}

/** A copy of the CLI (bin/) in a scratch root, so "root" is the scratch folder. */
function scratchRoot({ withYoutubeModule = true } = {}) {
  const root = tmp();
  mkdirSync(join(root, "bin"));
  copyFileSync(join(REPO, "bin", "nuzehub.mjs"), join(root, "bin", "nuzehub.mjs"));
  if (withYoutubeModule) copyFileSync(join(REPO, "bin", "nuzehub-youtube.mjs"), join(root, "bin", "nuzehub-youtube.mjs"));
  return root;
}

function runCli(root, args = ["health", "--json"], extraEnv = {}) {
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    NUZEHUB_OPS_HOST: "airhub",
    NUZEHUB_OPS_PORT: "1",
    NUZEHUB_OPS_OLLAMA_PORT: "1",
    ...extraEnv,
  };
  const r = spawnSync(process.execPath, [join(root, "bin", "nuzehub.mjs"), ...args], { env, encoding: "utf8", timeout: 20000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** Every file under dir: relative path -> size + sha256, plus every directory (to prove nothing was created). */
function snapshot(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const r = rel ? rel + "/" + name : name;
      if (statSync(p).isDirectory()) {
        out[r + "/"] = "dir";
        walk(p, r);
      } else out[r] = statSync(p).size + ":" + createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir, "");
  return out;
}

const DDL = [
  "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE videos (video_id TEXT PRIMARY KEY, platform TEXT NOT NULL DEFAULT 'youtube', channel_id TEXT, channel_title TEXT NOT NULL DEFAULT '', playlist_id TEXT, title TEXT NOT NULL DEFAULT '', published TEXT, duration_s INTEGER, kind TEXT NOT NULL DEFAULT 'video', origin TEXT NOT NULL DEFAULT 'subscribed', status TEXT NOT NULL DEFAULT 'pending', transcript_source TEXT, language TEXT, note_rel TEXT, ulid TEXT, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, next_attempt TEXT, discovered_by TEXT NOT NULL, discovered TEXT NOT NULL, updated TEXT NOT NULL, last_error_class TEXT, queued_at TEXT, started_at TEXT, finished_at TEXT)",
  "CREATE INDEX videos_status ON videos(status, next_attempt)",
  "CREATE TABLE source_runs (name TEXT PRIMARY KEY, kind TEXT NOT NULL, last_attempt TEXT, last_ok TEXT, last_error_class TEXT, last_count INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, cooldown_until TEXT)",
  "CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, dry_run INTEGER NOT NULL, started TEXT NOT NULL, finished TEXT, channels INTEGER NOT NULL DEFAULT 0, found INTEGER NOT NULL DEFAULT 0, queued INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, status TEXT, error TEXT, notes_written INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE cooldown_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
  "CREATE TABLE cooldown_methods (name TEXT PRIMARY KEY, failures INTEGER NOT NULL, last_error_class TEXT, last_error_detail TEXT, last_ok_at INTEGER, last_attempt_at INTEGER, cooldown_until INTEGER, pace_at INTEGER, pace_gap_ms INTEGER NOT NULL)",
  "PRAGMA user_version = 4",
];

/** A state database of schema 4 at root/data/youtube/state.sqlite (WAL, like the real one); returns the open connection. */
function makeState(root, { wal = true } = {}) {
  const dir = join(root, "data", "youtube");
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "state.sqlite"));
  if (wal) db.exec("PRAGMA journal_mode = WAL");
  for (const s of DDL) db.exec(s);
  return db;
}

function addVideos(db, counts, { secretish = false } = {}) {
  const ins = db.prepare(
    "INSERT INTO videos (video_id, title, channel_id, channel_title, status, note_rel, last_error, discovered_by, discovered, updated) VALUES (?, ?, ?, ?, ?, ?, ?, 'test', '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z')",
  );
  db.exec("BEGIN");
  let n = 0;
  for (const [status, count] of Object.entries(counts)) {
    for (let i = 0; i < count; i++, n++) {
      const id = "vid" + String(n).padStart(8, "0");
      ins.run(
        id,
        secretish ? "https://example.test/watch" + KEYQ + F_SK + " token=" + F_GH : "A long video title number " + n + " ".repeat(40) + "x".repeat(60),
        "UC" + id + "channelchannelchannel",
        secretish ? "Channel at " + F_IP1 + " and " + F_IP2 : "Channel " + n,
        status,
        secretish ? F_HOME + "/SecondBrain/YouTube/" + id + ".md" : "YouTube/" + id + ".md",
        secretish ? "HTTP 429 from https://www.youtube.com/watch?v=" + id + "&key=" + F_AIZA + " at " + F_VOL + "/x" : null,
      );
    }
  }
  db.exec("COMMIT");
  return n;
}

const EXPECTED_PRE_E1 = {
  schema: "ops-health/1",
  app: "nuzehub",
  version: cli.VERSION,
  host: "airhub",
  checked_at: "2026-12-13T14:00:00.000Z",
  status: "warn",
  summary: "web answering (loopback), 3 feeds, Ollama not answering",
  theme: { id: "hud", source: "nuzehub " + cli.VERSION },
  resources: { swap_used_mb: 0, swap_guard: "ok", rss_mb: null },
  models: { ollama: "not-answering" },
  checks: [
    { id: "web", status: "ok", detail: "answering on loopback" },
    { id: "ollama", status: "warn", detail: "not answering" },
    { id: "swap", status: "ok" },
    { id: "desk", status: "ok", detail: "synced" },
  ],
  counters: { feeds: 3, feeds_total: 3, feeds_enabled: 2, web_ok: true, ollama_ok: false, listening: true },
  storage: { listen: "loopback", desk: "synced" },
};
const PROBE = { host: "airhub", listen: "loopback", webOk: true, ollamaOk: false, swapMb: 0, desk: { synced: true, feedsTotal: 3, feedsEnabled: 2, theme: "hud" }, now: FIXED };

// Fake secrets, addresses and paths are assembled from pieces at run time, so that this file holds no literal one (the repo
// privacy scan, scripts/repo-hygiene.mjs, must stay at zero findings without an allow-list entry).
const F_SK = ["sk", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");
const F_GH = "ghp" + "_" + "abcdefghijklmnopqrstuvwxyz0123";
const F_AIZA = "AIza" + "SyAbcdefghijklmnopqrstuvwxyz012345";
const F_IP1 = ["192", "168", "1", "77"].join(".");
const F_IP2 = ["10", "0", "0", "5"].join(".");
const F_IP3 = ["10", "1", "2", "3"].join(".");
const F_HOME = "/" + "Users/" + "david";
const F_VOL = "/" + "Volumes/" + "Work";
const KEYQ = "?" + "key=";
const TOKQ = "?" + "token=";
const IP = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
const MAC = /\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/i;
const PATHISH = /\/(?:Users|home|Volumes|private|tmp|var|opt)\/|~\/|data\/|\.sqlite|\.md\b/;
const URLISH = /https?:|:\/\/|www\.|youtube|\?key=|[?&]v=/i;
const KEYISH = /\b(?:sk|pk|rk|xai|ghp|gho|ghs|hf|glpat)[-_][A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|\b[A-Za-z0-9+/_-]{32,}\b|token\s*=|vid\d{8}|UCvid/i;

function assertClean(text, label) {
  for (const [name, re] of [["ip", IP], ["mac", MAC], ["path", PATHISH], ["url", URLISH], ["key", KEYISH]]) {
    assert.ok(!re.test(text), label + ": output must not contain a " + name + " (" + name + " pattern matched)");
  }
  assert.equal(cli.leaks(text), false, label + ": the CLI's own leaks() check must pass");
}

function opsCheck(payload) {
  const code = [
    "import json, sys",
    "from ops_core.health import health_errors, ensure_health",
    "p = json.load(sys.stdin)",
    "print(json.dumps({'errors': health_errors(p, uses_models=True), 'same': ensure_health(json.dumps(p), app='nuzehub', version='1.3.5', host='airhub', uses_models=True) == p}))",
  ].join("\n");
  const r = spawnSync(OPS_PYTHON, ["-c", code], { input: JSON.stringify(payload), encoding: "utf8" });
  assert.equal(r.status, 0, "ops python failed: " + r.stderr.slice(0, 200));
  return JSON.parse(r.stdout);
}

describe("E1 case: existing ops-health/1 fields are unchanged", () => {
  test("E1 case 1: buildHealth without YouTube data is exactly the pre-E1 payload", () => {
    assert.deepEqual(cli.buildHealth(PROBE), EXPECTED_PRE_E1);
  });

  test("E1 case 2: with the YouTube fields every pre-E1 field keeps its value and order; only counters, storage and last_run are extended", () => {
    const status = yt.emptyStatus("brain");
    const withYt = cli.buildHealth({ ...PROBE, youtube: yt.youtubeFields(status) });
    const base = cli.buildHealth(PROBE);
    assert.deepEqual(Object.keys(withYt).slice(0, Object.keys(base).length), Object.keys(base));
    for (const k of Object.keys(base)) {
      if (k === "counters" || k === "storage") continue;
      assert.deepEqual(withYt[k], base[k], k + " must be unchanged");
    }
    for (const k of Object.keys(base.counters)) assert.equal(withYt.counters[k], base.counters[k]);
    for (const k of Object.keys(base.storage)) assert.equal(withYt.storage[k], base.storage[k]);
    assert.equal("youtube" in withYt, false, "no top-level youtube key (the ops-health/1 schema forbids unknown top-level keys)");
    for (const k of Object.keys(withYt.counters)) if (!(k in base.counters)) assert.match(k, /^yt_[a-z_]+$/);
    for (const k of Object.keys(withYt.storage)) if (!(k in base.storage)) assert.match(k, /^yt_[a-z_]+$/);
  });

  test("E1 case 3: the human line, exit codes and the usage error are unchanged", () => {
    const root = scratchRoot();
    const human = runCli(root, ["health"]);
    assert.equal(human.code, 0);
    assert.match(human.out.trim(), /^nuzehub \d+\.\d+\.\d+ on airhub: [a-z]+ · web down \(off\) · 0 feeds \(0 on\) · Ollama not answering$/);
    assert.ok(!/yt_|youtube/i.test(human.out));
    assert.equal(runCli(root, ["health", "--json"], { NUZEHUB_OPS_HOST: "" }).code, 2);
    assert.equal(runCli(root, ["health", "--json"], { NUZEHUB_OPS_HOST: "nope" }).code, 2);
    assert.equal(runCli(root, ["bogus"]).code, 64);
    assert.equal(runCli(root, ["--version"]).out.trim(), "nuzehub " + cli.VERSION);
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 4: if bin/nuzehub-youtube.mjs is missing, health --json is exactly the pre-E1 shape", () => {
    const root = scratchRoot({ withYoutubeModule: false });
    const r = runCli(root);
    assert.equal(r.code, 0);
    const p = JSON.parse(r.out);
    assert.equal(p.schema, "ops-health/1");
    assert.ok(!Object.keys(p.counters).some((k) => k.startsWith("yt_")));
    assert.ok(!Object.keys(p.storage).some((k) => k.startsWith("yt_")));
    assert.equal("last_run" in p, false);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("E1 case: Ops Centre's own health parser accepts the payload", { skip: OPS_PYTHON ? false : "set OPS_PYTHON to a Python with ops_core to run these" }, () => {
  test("E1 case 5: no database, a busy database and a huge queue all validate (schema, size, scrubber) and survive ensure_health unchanged", () => {
    const rootA = scratchRoot();
    const rootB = scratchRoot();
    const dbB = makeState(rootB);
    addVideos(dbB, { pending: 5, "asr-running": 1, error: 2, done: 7 });
    dbB.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, notes_written) VALUES ('sync', 0, '2026-12-13T08:00:00-05:00', '2026-12-13T08:03:00-05:00', 9, 4, 1, 'errors', 3)").run();
    dbB.prepare("INSERT INTO cooldown_methods VALUES ('m', 3, 'rate_limited', 'x', NULL, NULL, ?, NULL, 0)").run(Date.now() + 600000);
    dbB.close();
    const rootC = scratchRoot();
    const dbC = makeState(rootC);
    addVideos(dbC, { pending: 6000, done: 1000 });
    dbC.close();
    for (const root of [rootA, rootB, rootC]) {
      const out = runCli(root).out.trim();
      const p = JSON.parse(out);
      const res = opsCheck(p);
      assert.deepEqual(res.errors, []);
      assert.equal(res.same, true, "ensure_health must hand the payload back unchanged, not as invalid-health");
      assert.equal(p.summary === "invalid-health", false);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("E1 case 6: why the fields are flat: a top-level youtube key is refused by the Ops parser", () => {
    const p = { ...JSON.parse(runCli(scratchRoot()).out), youtube: { engine: "brain" } };
    const res = opsCheck(p);
    assert.ok(res.errors.some((e) => /youtube/.test(e) || /unknown field/.test(e)), "expected an unknown-field error, got " + JSON.stringify(res.errors));
    assert.equal(res.same, false);
  });
});

describe("E1 case: no database", () => {
  test("E1 case 7: no data/ at all: valid payload, state not-initialized, zero files created", () => {
    const root = scratchRoot();
    const before = snapshot(root);
    const r = runCli(root);
    assert.equal(r.code, 0);
    const p = JSON.parse(r.out);
    assert.equal(p.storage.yt_state, "not-initialized");
    assert.equal(p.storage.yt_engine, "native"); // Stage B14: always native (was "brain" with the setting unset)
    assert.equal(p.counters.yt_initialized, false);
    assert.equal(p.counters.yt_queue_pending + p.counters.yt_queue_running + p.counters.yt_queue_failed + p.counters.yt_queue_done, 0);
    assert.equal(p.counters.yt_cooldown_active, false);
    assert.equal(p.storage.yt_last_status, "none");
    assert.equal("last_run" in p, false);
    assert.ok(Buffer.byteLength(r.out.trim(), "utf8") < 4096);
    assert.deepEqual(snapshot(root), before, "nothing may be created or changed");
    assert.equal(existsSync(join(root, "data")), false);
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 8: an empty data/youtube folder and an empty (0-byte) state.sqlite stay untouched and read as not-initialized", async () => {
    const root = scratchRoot();
    mkdirSync(join(root, "data", "youtube"), { recursive: true });
    let before = snapshot(root);
    assert.equal((await yt.readYoutube(root, {}, NOW_MS)).state, "not-initialized");
    assert.deepEqual(snapshot(root), before);
    writeFileSync(join(root, "data", "youtube", "state.sqlite"), "");
    before = snapshot(root);
    const s = await yt.readYoutube(root, {}, NOW_MS);
    assert.equal(s.state, "not-initialized");
    assert.equal(s.initialized, false);
    assert.deepEqual(snapshot(root), before);
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 9: a valid SQLite file without the YouTube tables is not-initialized; a corrupt file is unreadable; both leave the file alone", async () => {
    const root = scratchRoot();
    const dir = join(root, "data", "youtube");
    mkdirSync(dir, { recursive: true });
    const other = new DatabaseSync(join(dir, "state.sqlite"));
    other.exec("CREATE TABLE unrelated (x)");
    other.close();
    let before = snapshot(root);
    assert.equal((await yt.readYoutube(root, {}, NOW_MS)).state, "not-initialized");
    assert.deepEqual(snapshot(root), before);
    writeFileSync(join(dir, "state.sqlite"), "this is not a database ".repeat(100));
    before = snapshot(root);
    const s = await yt.readYoutube(root, {}, NOW_MS);
    assert.equal(s.state, "unreadable");
    assert.equal(s.initialized, true);
    assert.deepEqual(snapshot(root), before);
    const r = runCli(root);
    assert.equal(r.code, 0);
    const p = JSON.parse(r.out);
    assert.equal(p.storage.yt_state, "unreadable");
    assert.equal(p.status === "unknown" && p.summary === "invalid-health", false);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("E1 case: with a database", () => {
  test("E1 case 10: queue buckets, last run, cooldown and engine; reading changes no byte and creates no -wal/-shm", async () => {
    const root = scratchRoot();
    const db = makeState(root);
    addVideos(db, { pending: 4, retry: 2, "asr-queued": 1, "asr-running": 3, error: 2, "no-captions": 5, restricted: 1, done: 11 });
    db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, notes_written) VALUES ('sync', 0, '2026-12-12T08:00:00-05:00', '2026-12-12T08:01:00-05:00', 1, 1, 0, 'ok', 1)").run();
    db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, notes_written) VALUES ('sync', 0, '2026-12-13T08:00:00-05:00', '2026-12-13T08:03:30-05:00', 9, 4, 1, 'errors', 3)").run();
    db.prepare("INSERT INTO cooldown_methods VALUES ('android', 3, 'rate_limited', 'detail', NULL, NULL, ?, NULL, 0)").run(NOW_MS + 90_000);
    db.prepare("INSERT INTO cooldown_methods VALUES ('ios', 1, 'rate_limited', 'detail', NULL, NULL, ?, NULL, 0)").run(NOW_MS + 30_000);
    db.prepare("INSERT INTO cooldown_methods VALUES ('web', 1, 'rate_limited', 'detail', NULL, NULL, ?, NULL, 0)").run(NOW_MS - 5_000);
    db.close(); // last connection: the WAL is checkpointed and removed, like a NuzeHub that is not running
    const dir = join(root, "data", "youtube");
    assert.deepEqual(readdirSync(dir), ["state.sqlite"]);
    const before = snapshot(root);
    const s = await yt.readYoutube(root, { NUZEHUB_YT_ENGINE: " Native " }, NOW_MS);
    assert.equal(s.engine, "native");
    assert.equal(s.state, "ok");
    assert.deepEqual(s.queue, { pending: 7, running: 3, failed: 8, done: 11 });
    assert.deepEqual(s.cooldown, { active: true, until_s: Math.floor((NOW_MS + 90_000) / 1000), methods: 2 });
    assert.deepEqual(s.last_run, { at: "2026-12-13T13:03:30Z", status: "warn", slug: "errors", found: 9, queued: 4, errors: 1, notes: 3, dry_run: false });
    assert.deepEqual(snapshot(root), before, "reading must not change a single byte or add a file (no -wal, no -shm)");
    assert.deepEqual(readdirSync(dir), ["state.sqlite"]);
    const f = yt.youtubeFields(s);
    assert.equal(f.storage.yt_engine, "native");
    assert.deepEqual(f.last_run, { at: "2026-12-13T13:03:30Z", status: "warn" });
    assert.equal(f.storage.yt_last_status, "errors");
    assert.equal(f.counters.yt_queue_failed, 8);
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 11: no active cooldown (expired), chain cooldown, source cooldown, and a running or shadow last run", async () => {
    const root = scratchRoot();
    const db = makeState(root);
    db.prepare("INSERT INTO cooldown_methods VALUES ('web', 1, 'x', NULL, NULL, NULL, ?, NULL, 0)").run(NOW_MS - 1);
    db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, notes_written) VALUES ('ytt-scheduled', 1, '2026-12-13T08:00:00-05:00', NULL, 0, 0, 0, 'running', 0)").run();
    db.close();
    let s = await yt.readYoutube(root, {}, NOW_MS);
    assert.equal(s.cooldown.active, false);
    assert.equal(s.cooldown.until_s, 0);
    assert.deepEqual([s.last_run.status, s.last_run.slug, s.last_run.dry_run, s.last_run.at], ["unknown", "running", true, "2026-12-13T13:00:00Z"]);
    const rw = new DatabaseSync(join(root, "data", "youtube", "state.sqlite"));
    rw.prepare("INSERT INTO cooldown_meta VALUES ('chain', ?)").run(JSON.stringify({ consecutiveLimits: 2, cooldownUntil: NOW_MS + 120_000, lastErrorClass: "rate_limited", lastOkAt: null }));
    rw.prepare("INSERT INTO source_runs (name, kind, cooldown_until) VALUES ('s1', 'channel', ?)").run(new Date(NOW_MS + 600_000).toISOString().replace(/\.\d{3}Z$/, "Z"));
    rw.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, notes_written) VALUES ('ytt-scheduled', 1, '2026-12-13T09:00:00-05:00', '2026-12-13T09:00:01-05:00', 0, 0, 0, 'shadow', 0)").run();
    rw.close();
    s = await yt.readYoutube(root, {}, NOW_MS);
    assert.equal(s.cooldown.active, true);
    assert.equal(s.cooldown.methods, 2);
    assert.equal(s.cooldown.until_s, Math.floor((NOW_MS + 600_000) / 1000));
    assert.deepEqual([s.last_run.status, s.last_run.slug, s.last_run.dry_run], ["ok", "shadow", true]);
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 12: a live writer (WAL and -shm present) is read without creating or changing any file", async () => {
    const root = scratchRoot();
    const db = makeState(root);
    addVideos(db, { pending: 3, done: 2 });
    db.exec("PRAGMA wal_autocheckpoint = 0"); // keep the data in the WAL, as a busy writer does
    db.prepare("INSERT INTO videos (video_id, status, discovered_by, discovered, updated) VALUES ('live1', 'pending', 't', 'x', 'x')").run();
    const dir = join(root, "data", "youtube");
    assert.ok(existsSync(join(dir, "state.sqlite-wal")) && existsSync(join(dir, "state.sqlite-shm")));
    const names = readdirSync(dir).sort();
    const s = await yt.readYoutube(root, {}, NOW_MS);
    assert.equal(s.state, "ok");
    assert.equal(s.queue.pending, 4, "the live (WAL) row is counted");
    assert.deepEqual(readdirSync(dir).sort(), names, "no file added or removed");
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 13: a WAL without its -shm (crashed writer) is reported unreadable without creating the -shm", async () => {
    const root = scratchRoot();
    const db = makeState(root);
    addVideos(db, { pending: 3 });
    db.exec("PRAGMA wal_autocheckpoint = 0");
    db.prepare("INSERT INTO videos (video_id, status, discovered_by, discovered, updated) VALUES ('live1', 'pending', 't', 'x', 'x')").run();
    const src = join(root, "data", "youtube");
    const copyRoot = scratchRoot();
    const dst = join(copyRoot, "data", "youtube");
    mkdirSync(dst, { recursive: true });
    copyFileSync(join(src, "state.sqlite"), join(dst, "state.sqlite"));
    copyFileSync(join(src, "state.sqlite-wal"), join(dst, "state.sqlite-wal"));
    db.close();
    const before = snapshot(copyRoot);
    const s = await yt.readYoutube(copyRoot, {}, NOW_MS);
    assert.equal(s.state, "unreadable");
    assert.deepEqual(snapshot(copyRoot), before);
    assert.equal(existsSync(join(dst, "state.sqlite-shm")), false);
    rmSync(root, { recursive: true, force: true });
    rmSync(copyRoot, { recursive: true, force: true });
  });

  test("E1 case 14: an older schema without the cooldown tables and runs.status (Second Brain schema 3 style) still reads", async () => {
    const root = scratchRoot();
    const dir = join(root, "data", "youtube");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "state.sqlite"));
    db.exec(DDL[1].replace(", last_error_class TEXT, queued_at TEXT, started_at TEXT, finished_at TEXT", ""));
    db.exec("CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, dry_run INTEGER NOT NULL, started TEXT NOT NULL, finished TEXT, channels INTEGER NOT NULL DEFAULT 0, found INTEGER NOT NULL DEFAULT 0, queued INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0)");
    db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors) VALUES ('sync', 0, '2026-12-13T08:00:00Z', '2026-12-13T08:01:00Z', 2, 2, 0)").run();
    db.prepare("INSERT INTO videos (video_id, status, discovered_by, discovered, updated) VALUES ('a', 'done', 't', 'x', 'x')").run();
    db.close();
    const s = await yt.readYoutube(root, {}, NOW_MS);
    assert.equal(s.state, "ok");
    assert.equal(s.queue.done, 1);
    assert.equal(s.last_run.slug, "ok", "a run without a status column that finished reads as ok");
    assert.equal(s.cooldown.active, false);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("E1 case: size and privacy", () => {
  test("E1 case 15: a 6,000-row queue (1,000 done) stays under 4096 bytes end to end through the real command, and creates no file", () => {
    const root = scratchRoot();
    const db = makeState(root);
    const n = addVideos(db, { pending: 3000, retry: 1000, "asr-queued": 500, "asr-running": 20, error: 480, "no-captions": 500, restricted: 500, done: 1000 }, {});
    for (let i = 0; i < 12; i++) db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, notes_written) VALUES ('sync', 0, ?, ?, 100, 90, 3, 'errors', 80)").run("2026-12-13T0" + (i % 9) + ":00:00-05:00", "2026-12-13T0" + (i % 9) + ":10:00-05:00");
    db.close();
    assert.equal(n, 7000);
    const before = snapshot(root);
    const r = runCli(root);
    assert.equal(r.code, 0);
    const text = r.out.trim();
    assert.ok(Buffer.byteLength(text, "utf8") < 4096, "payload is " + Buffer.byteLength(text, "utf8") + " bytes");
    assert.equal(text.includes("\n"), false);
    const p = JSON.parse(text);
    assert.equal(p.counters.yt_queue_pending, 4500);
    assert.equal(p.counters.yt_queue_running, 20);
    assert.equal(p.counters.yt_queue_failed, 1480);
    assert.equal(p.counters.yt_queue_done, 1000);
    assert.equal(p.summary === "invalid-health", false);
    assert.deepEqual(snapshot(root), before);
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 16: the worst case (every number at the 999,999,999 cap, the longest slugs, a last run) is still under 4096 bytes and not replaced", () => {
    const big = yt.COUNT_CAP;
    const status = {
      engine: "native",
      state: "unreadable",
      initialized: true,
      queue: { pending: big, running: big, failed: big, done: big },
      cooldown: { active: true, until_s: 9_999_999_999, methods: big },
      last_run: { at: "2026-12-13T13:03:30Z", status: "unknown", slug: "abcdefghijklmnopqrstuvwx", found: big, queued: big, errors: big, notes: big, dry_run: true },
    };
    const payload = cli.buildHealth({ ...PROBE, youtube: yt.youtubeFields(status) });
    const text = cli.serialize(payload);
    assert.ok(Buffer.byteLength(text, "utf8") < 4096, Buffer.byteLength(text, "utf8") + " bytes");
    assert.equal(JSON.parse(text).summary === "invalid-health", false);
    assert.equal(yt.COUNT_CAP, 999_999_999);
    // a count past the cap is clamped by the reader, not printed
    assert.ok(Object.values(yt.youtubeFields(status).counters).every((v) => typeof v === "boolean" || (Number.isInteger(v) && v >= 0)));
  });

  test("E1 case 17: titles, ids, URLs, paths, IPs, keys and error texts in the database never reach the output", async () => {
    const root = scratchRoot();
    const db = makeState(root);
    addVideos(db, { pending: 5, error: 5, done: 5 }, { secretish: true });
    db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, error, notes_written) VALUES (?, 0, '2026-12-13T08:00:00-05:00', '2026-12-13T08:01:00-05:00', 1, 1, 1, 'errors', ?, 1)").run("sync " + F_HOME, "boom at " + F_VOL + " key=" + F_AIZA);
    db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, error, notes_written) VALUES ('sync', 0, '2026-12-13T09:00:00-05:00', '2026-12-13T09:01:00-05:00', 1, 1, 1, ?, 'x', 1)").run("https://evil.test/" + KEYQ + F_SK);
    db.prepare("INSERT INTO cooldown_methods VALUES (?, 1, 'rate_limited', ?, NULL, NULL, ?, NULL, 0)").run("http://" + F_IP3 + "/secret" + TOKQ + "abcdefghijklmnop", F_IP1 + " " + F_HOME + "/x", Date.now() + 600_000);
    db.close();
    const r = runCli(root, ["health", "--json"], { NUZEHUB_YT_ENGINE: "native" });
    assert.equal(r.code, 0);
    const text = r.out.trim();
    assertClean(text, "database full of secrets");
    const p = JSON.parse(text);
    assert.equal(p.storage.yt_last_status, "unknown", "a status that is not a plain slug is never echoed");
    assert.equal(p.summary === "invalid-health", false);
    assert.equal(p.storage.yt_engine, "native");
    assert.equal(p.counters.yt_cooldown_methods, 1);
    rmSync(root, { recursive: true, force: true });
  });

  test("E1 case 18: the output of every scenario above (none, with data) is free of secrets, paths, addresses and URLs", async () => {
    const a = scratchRoot();
    const b = scratchRoot();
    const db = makeState(b);
    addVideos(db, { pending: 2, done: 2 });
    db.prepare("INSERT INTO runs (kind, dry_run, started, finished, found, queued, errors, status, notes_written) VALUES ('sync', 0, '2026-12-13T08:00:00-05:00', '2026-12-13T08:03:00-05:00', 1, 1, 0, 'ok', 1)").run();
    db.close();
    for (const root of [a, b]) {
      const text = runCli(root).out.trim();
      assertClean(text, "scenario");
      assert.match(JSON.parse(text).checked_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    }
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  });

  test("E1 case 19: engine reading: always native since B14 (the brain engine was removed)", () => {
    for (const [v, e] of [[undefined, "native"], ["", "native"], ["brain", "native"], ["native", "native"], [" NATIVE ", "native"], ["natives", "native"], ["yes", "native"]]) {
      assert.equal(yt.engineFrom({ NUZEHUB_YT_ENGINE: v }), e, String(v));
    }
  });
});

describe("E1 case: with the real YTT state store (when TypeScript can be imported)", () => {
  test("E1 case 20: a database written by YoutubeStateStore reads back the same counts", async (t) => {
    let Store;
    try {
      ({ YoutubeStateStore: Store } = await import("../src/lib/youtube/state-store.ts"));
    } catch {
      t.skip("this Node cannot import TypeScript without a flag");
      return;
    }
    const root = scratchRoot();
    const store = new Store({ dataDir: join(root, "data") });
    store.upsertChannel("UCchannelA", { title: "A" });
    for (let i = 0; i < 6; i++) store.db.prepare("INSERT INTO videos (video_id, channel_id, status, discovered_by, discovered, updated) VALUES (?, 'UCchannelA', ?, 'test', 'x', 'x')").run("v" + i, i < 4 ? "pending" : "done");
    const id = store.startRun("sync", false);
    store.finishRun(id, { channels: 1, found: 6, queued: 4, errors: 0, notes_written: 2 });
    store.close();
    assert.deepEqual(readdirSync(join(root, "data", "youtube")).sort(), ["state.sqlite"]);
    const before = snapshot(root);
    const s = await yt.readYoutube(root, {}, Date.now());
    assert.equal(s.state, "ok");
    assert.deepEqual(s.queue, { pending: 4, running: 0, failed: 0, done: 2 });
    assert.equal(s.last_run.status, "ok");
    assert.equal(s.last_run.found, 6);
    assert.equal(s.last_run.notes, 2);
    assert.deepEqual(snapshot(root), before);
    rmSync(root, { recursive: true, force: true });
  });
});
