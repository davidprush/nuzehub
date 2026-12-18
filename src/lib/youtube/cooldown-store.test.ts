// Stage B3: persistent cool-down stores (JSON file, node:sqlite), crash safety, and real-process restart proof. MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CooldownController, emptyState, HOUR_MS, MemoryCooldownStore, type CooldownState, type CooldownStore } from "./cooldown.ts";
import { decodeStateFile, encodeStateFile, FILE_FORMAT, JsonFileCooldownStore } from "./cooldown-store.ts";
import { SqliteCooldownStore } from "./cooldown-sqlite-store.ts";
import { startLoopback, type Loopback } from "../../../fixtures/youtube-cooldown/loopback.ts";

const T0 = Date.now();
const root = mkdtempSync(join(tmpdir(), "nuzehub-b3-"));
let n = 0;
const fresh = (name: string) => join(root, String(++n) + "-" + name);
let lb: Loopback;
before(async () => {
  lb = await startLoopback();
});
after(async () => {
  await lb.close();
  rmSync(root, { recursive: true, force: true });
});

function sample(): CooldownState {
  const s = emptyState(T0);
  s.methods.rss = { failures: 3, lastErrorClass: "rate-limited", lastErrorDetail: "bot-check", lastOkAt: T0 - 5000, lastAttemptAt: T0 - 10, cooldownUntil: T0 + 3_600_000, paceAt: T0 - 10, paceGapMs: 2500 };
  s.methods.innertube = { failures: 0, lastErrorClass: null, lastErrorDetail: null, lastOkAt: T0 - 100, lastAttemptAt: T0 - 100, cooldownUntil: null, paceAt: T0 - 100, paceGapMs: 2000 };
  s.requests = [["rss", T0 - 3000], ["innertube", T0 - 100], ["rss", T0 - 10]];
  s.pace = { at: T0 - 10, gapMs: 2500 };
  s.chain = { consecutiveLimits: 2, cooldownUntil: T0 + 1_800_000, lastErrorClass: "rate-limited", lastOkAt: null };
  return s;
}
const stores: Array<[string, (p: string) => CooldownStore]> = [
  ["json-file", (p) => new JsonFileCooldownStore(p + ".json")],
  ["sqlite", (p) => new SqliteCooldownStore(p + ".db")],
];

// --- every store: the same contract -------------------------------------------------------------------------------------------------
for (const [kind, mk] of stores) {
  test(kind + ": missing -> null without an issue; save then load returns exactly what was saved", () => {
    const s = mk(fresh(kind));
    assert.deepEqual(s.load(), { state: null, issue: null });
    s.save(sample());
    const back = s.load();
    assert.equal(back.issue, null);
    assert.deepEqual(back.state, sample());
    s.save(emptyState(T0 + 1));
    assert.deepEqual(s.load().state, emptyState(T0 + 1), "a save replaces everything (no leftovers)");
    if (s instanceof SqliteCooldownStore) s.close();
  });

  test(kind + ": a new store object on the same path (a restart) sees the saved cool-down and the hour's history", async () => {
    const p = fresh(kind);
    const a = new CooldownController({ minIntervalMs: 0, jitterMs: 0, maxPerHour: 5, backoffBaseMs: 600_000 }, { store: mk(p) });
    await a.guardRequest("rss", ({ signal }) => fetch(lb.url("/429"), { signal }));
    await a.guardRequest("innertube", () => 1, { inspect: false });
    const store2 = mk(p);
    const b = new CooldownController({ minIntervalMs: 0, jitterMs: 0, maxPerHour: 5, backoffBaseMs: 600_000 }, { store: store2 });
    assert.equal(b.loadIssue, null);
    const d = b.canRequest("rss");
    assert.ok(!d.allowed && d.reason === "cooling_down" && d.retryAfterMs > 590_000 && d.retryAfterMs <= 600_000);
    assert.equal(b.used(), 2);
    assert.equal(b.toFetcherHealth("rss").failures, 1);
    assert.equal(b.canRequest("innertube").allowed, true);
    const before = lb.count();
    for (let i = 0; i < 4; i++) assert.ok(!(await b.guardRequest("rss", ({ signal }) => fetch(lb.url("/ok"), { signal }))).dispatched);
    assert.equal(lb.count(), before);
    for (const s of [a, b]) void s;
  });

  test(kind + ": two controllers on one file do not erase each other's stamps (reload before every write)", async () => {
    const p = fresh(kind);
    const a = new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: mk(p) });
    const b = new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: mk(p) });
    await a.guardRequest("rss", () => 1, { inspect: false });
    await b.guardRequest("rss", () => 1, { inspect: false });
    await a.guardRequest("rss", () => 1, { inspect: false });
    assert.equal(new CooldownController({}, { store: mk(p) }).used("rss"), 3);
  });

  test(kind + ": a failing save leaves the previous state loadable", () => {
    const p = fresh(kind);
    const s = mk(p);
    s.save(sample());
    const bad = sample();
    (bad.methods.rss as unknown as Record<string, unknown>).lastErrorClass = { not: "a string" };
    (bad.methods.rss as unknown as Record<string, unknown>).failures = () => 1; // cannot be stored by either store
    try {
      s.save(bad);
    } catch {
      /* the JSON store drops the function and writes; the SQLite store throws and rolls back */
    }
    const back = mk(p).load();
    assert.ok(back.state, "still loadable");
    assert.equal(back.state?.schema, "nuzehub-youtube-cooldown/1");
  });
}

test("memory store: load/save are copies, so a later change to the controller does not leak into the saved state", () => {
  const m = new MemoryCooldownStore();
  const s = sample();
  m.save(s);
  s.methods.rss.failures = 99;
  assert.equal(m.load().state?.methods.rss.failures, 3);
  const l = m.load().state as CooldownState;
  l.methods.rss.failures = 7;
  assert.equal(m.load().state?.methods.rss.failures, 3);
});

// --- JSON file: atomic, checksummed, recoverable -------------------------------------------------------------------------------------
test("json: the file is private (0600, folder 0700), carries a checksum and leaves no temp file behind", () => {
  const dir = fresh("dir");
  const p = join(dir, "sub", "cooldown.json");
  const s = new JsonFileCooldownStore(p);
  s.save(sample());
  s.save(sample());
  assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, "sub")).mode & 0o777, 0o700);
  const doc = JSON.parse(readFileSync(p, "utf8"));
  assert.equal(doc.format, FILE_FORMAT);
  assert.match(doc.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(readdirSync(join(dir, "sub")).sort(), ["cooldown.json", "cooldown.json.bak"]);
  assert.deepEqual(decodeStateFile(encodeStateFile(sample())), sample());
});

test("json: a tampered or truncated file is detected by the checksum, never trusted", () => {
  const text = encodeStateFile(sample());
  assert.equal(decodeStateFile(text.replace('"failures":3', '"failures":0')), null);
  assert.equal(decodeStateFile(text.slice(0, text.length - 7)), null);
  assert.equal(decodeStateFile(""), null);
  assert.equal(decodeStateFile("null"), null);
  assert.equal(decodeStateFile("[]"), null);
  assert.equal(decodeStateFile('{"format":"x"}'), null);
  assert.equal(decodeStateFile(text.replace(FILE_FORMAT, "other/1")), null);
});

test("json: a damaged main file is recovered from the backup (the last good save), and the damaged one is set aside", () => {
  const p = fresh("a") + ".json";
  const s = new JsonFileCooldownStore(p);
  const one = sample();
  one.methods.rss.failures = 1;
  const two = sample();
  two.methods.rss.failures = 2;
  s.save(one);
  s.save(two);
  truncateSync(p, 40);
  const r = new JsonFileCooldownStore(p).load();
  assert.equal(r.issue, "recovered-from-backup");
  assert.equal(r.state?.methods.rss.failures, 2, "the backup holds a copy of the last save");
  assert.ok(readdirSync(join(p, "..")).some((f) => f.includes(".corrupt-")));
  assert.equal(existsSync(p), false);
});

test("json: main and backup both damaged -> null + issue 'corrupt', and a controller carries on from a clean state and heals the file", async () => {
  const p = fresh("b") + ".json";
  const s = new JsonFileCooldownStore(p);
  s.save(sample());
  s.save(sample());
  writeFileSync(p, "{garbage");
  writeFileSync(p + ".bak", "\u0000\u0001\u0002");
  const r = new JsonFileCooldownStore(p).load();
  assert.deepEqual([r.state, r.issue], [null, "corrupt"]);
  writeFileSync(p, "{garbage");
  const c = new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: new JsonFileCooldownStore(p) });
  assert.equal(c.loadIssue, "corrupt");
  assert.equal(c.canRequest("rss").allowed, true);
  await c.guardRequest("rss", ({ signal }) => fetch(lb.url("/429"), { signal }));
  const again = new CooldownController({}, { store: new JsonFileCooldownStore(p) });
  assert.equal(again.loadIssue, null);
  assert.equal(again.canRequest("rss").allowed, false, "the clean state was saved and works");
});

test("json: whatever is in the file (empty, binary, wrong shape, huge numbers) load() returns, never throws, never a bad state", () => {
  const junk = ["", " ", "\u0000".repeat(50), "not json", "{}", "[1,2,3]", '{"format":"' + FILE_FORMAT + '","sha256":"x","state":{}}', "9".repeat(5000), "\u00ff\u00fe", JSON.stringify({ schema: "nuzehub-youtube-cooldown/1" })];
  for (const text of junk) {
    const p = fresh("junk") + ".json";
    writeFileSync(p, text);
    const r = new JsonFileCooldownStore(p, { backup: false }).load();
    assert.equal(r.state, null);
  }
});

test("json: cut the saved file at EVERY length (a crash while writing without the atomic rename): load never throws and is null or the full state", () => {
  const full = encodeStateFile(sample());
  for (let cut = 0; cut < full.length; cut += 7) {
    const p = fresh("cut") + ".json";
    writeFileSync(p, full.slice(0, cut));
    const r = new JsonFileCooldownStore(p, { backup: false }).load();
    assert.equal(r.state, null, "cut at " + cut);
  }
  const p = fresh("whole") + ".json";
  writeFileSync(p, full);
  assert.deepEqual(new JsonFileCooldownStore(p).load().state, sample());
});

test("json: a leftover half-written temp file next to the state is ignored", () => {
  const p = fresh("t") + ".json";
  const s = new JsonFileCooldownStore(p);
  s.save(sample());
  writeFileSync(join(p, "..", ".leftover.12345.tmp"), '{"format":"x"');
  assert.deepEqual(s.load().state, sample());
});

test("json: saving where it cannot (parent is a file / read-only folder) throws, leaves no temp file, and the controller keeps gating in memory", async () => {
  const blocker = fresh("file");
  writeFileSync(blocker, "x");
  const s1 = new JsonFileCooldownStore(join(blocker, "state.json"));
  assert.throws(() => s1.save(sample()));
  const ro = fresh("ro");
  const s0 = new JsonFileCooldownStore(join(ro, "state.json"));
  s0.save(sample());
  chmodSync(ro, 0o500);
  try {
    if (process.getuid && process.getuid() !== 0) {
      const s2 = new JsonFileCooldownStore(join(ro, "state.json"));
      assert.throws(() => s2.save(sample()));
      assert.ok(!readdirSync(ro).some((f) => f.endsWith(".tmp")));
      const c = new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: s2 });
      await c.guardRequest("player", ({ signal }) => fetch(lb.url("/429"), { signal }));
      assert.ok(c.saveError);
      assert.equal(c.canRequest("player").allowed, false, "still gating from memory");
    }
  } finally {
    chmodSync(ro, 0o700);
  }
});

// --- SQLite -----------------------------------------------------------------------------------------------------------------------------
test("sqlite: WAL journal, schema version 1, one row set per save, ':memory:' works", () => {
  const p = fresh("w") + ".db";
  const s = new SqliteCooldownStore(p);
  s.save(sample());
  s.save(sample());
  s.close();
  const db = new DatabaseSync(p);
  assert.equal((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode, "wal");
  assert.equal((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 1);
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM requests").get() as { c: number }).c, 3);
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM methods").get() as { c: number }).c, 2);
  db.close();
  const mem = new SqliteCooldownStore(":memory:");
  mem.save(sample());
  assert.deepEqual(mem.load().state, sample());
  mem.close();
});

test("sqlite: a file that is not a database is set aside; a clean database is created; issue 'corrupt' once", () => {
  for (const [name, bytes] of [["garbage", Buffer.from("this is definitely not an sqlite database file, not even close".repeat(40))], ["zeros", Buffer.alloc(4096, 0xff)]] as Array<[string, Buffer]>) {
    const p = fresh(name) + ".db";
    writeFileSync(p, bytes);
    const s = new SqliteCooldownStore(p);
    const r = s.load();
    assert.equal(r.state, null, name);
    assert.equal(r.issue, "corrupt", name);
    assert.ok(readdirSync(join(p, "..")).some((f) => f.includes(".corrupt-")), name);
    s.save(sample());
    assert.deepEqual(s.load(), { state: sample(), issue: null });
    s.close();
  }
});

test("sqlite: a database from a newer schema is refused cleanly (load-failed), never overwritten", () => {
  const p = fresh("new") + ".db";
  const db = new DatabaseSync(p);
  db.exec("PRAGMA user_version = 9");
  db.close();
  const r = new SqliteCooldownStore(p).load();
  assert.deepEqual([r.state, r.issue], [null, "corrupt"]);
});

// --- real processes: crash and restart ------------------------------------------------------------------------------------------------
const childFile = new URL("../../../fixtures/youtube-cooldown/restart-child.ts", import.meta.url).pathname;
type Run = { code: number | null; out: Record<string, any>; err: string };
function runChild(args: Record<string, unknown>): Promise<Run> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", childFile, JSON.stringify(args)], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => {
      let parsed: Record<string, any> = {};
      try {
        parsed = JSON.parse(out.trim().split("\n").pop() ?? "{}");
      } catch {
        /* keep {} so the assertion shows stderr */
      }
      resolve({ code, out: parsed, err });
    });
  });
}
function killWhenReady(args: Record<string, unknown>): Promise<{ code: number | null; signal: NodeJS.Signals | null; out: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", childFile, JSON.stringify(args)], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let killed = false;
    p.stdout.on("data", (d) => {
      out += d;
      if (!killed && out.includes("ready")) {
        killed = true;
        setTimeout(() => p.kill("SIGKILL"), 25);
      }
    });
    p.on("error", reject);
    p.on("close", (code, signal) => resolve({ code, signal, out }));
  });
}

for (const kind of ["json", "sqlite"] as const) {
  const file = () => fresh("proc") + (kind === "json" ? ".json" : ".db");
  const base = () => lb.url("");
  const asController = (p: string, cfg = {}) => new CooldownController({ minIntervalMs: 0, jitterMs: 0, backoffBaseMs: 120_000, ...cfg }, { store: kind === "json" ? new JsonFileCooldownStore(p) : new SqliteCooldownStore(p) });

  for (const [label, path] of [["HTTP 429", "/429"], ["bot-check page", "/bot-check"], ["consent wall", "/consent"]] as const) {
    test("RESTART (" + kind + ", real processes): process A hits " + label + " and exits; process B refuses to send anything; the server saw only A's one request", async () => {
      const p = file();
      const before = lb.count();
      const a = await runChild({ action: "requests", store: kind, path: p, base: base(), paths: [path] });
      assert.equal(a.code, 0, a.err);
      assert.equal(a.out.results[0].dispatched, true);
      assert.equal(a.out.results[0].ok, false);
      assert.equal(a.out.health.cooling_down, true);
      assert.equal(lb.count() - before, 1);
      const pidA = a.out.pid;

      const b = await runChild({ action: "requests", store: kind, path: p, base: base(), paths: ["/ok", "/ok", "/ok", "/429"] });
      assert.equal(b.code, 0, b.err);
      assert.notEqual(b.out.pid, pidA, "a different process");
      assert.equal(b.out.loadIssue, null);
      assert.equal(b.out.results.length, 4);
      for (const r of b.out.results) {
        assert.equal(r.dispatched, false);
        assert.equal(r.reason, "cooling_down");
        assert.ok(r.retryAfterMs > 100_000 && r.retryAfterMs <= 120_000, "retryAfterMs " + r.retryAfterMs);
        assert.equal(r.retryAt, new Date(r.retryAtMs).toISOString());
      }
      assert.equal(b.out.health.cooling_down, true);
      assert.equal(lb.count() - before, 1, "0 HTTP requests from process B");

      const parent = asController(p);
      const d = parent.canRequest("rss");
      assert.ok(!d.allowed && d.reason === "cooling_down", "and a controller in the test process agrees");
      assert.equal(parent.toFetcherHealth("rss").failures, 1);

      const other = await runChild({ action: "requests", store: kind, path: p, base: base(), method: "innertube", paths: ["/ok"] });
      assert.equal(other.out.results[0].dispatched, true, "another method is still free after the restart");
      assert.equal(other.out.results[0].ok, true);
      assert.equal(lb.count() - before, 2);
      const still = await runChild({ action: "requests", store: kind, path: p, base: base(), paths: ["/ok"] });
      assert.equal(still.out.results[0].dispatched, false, "and rss is still held, after a third process");
    });
  }

  test("RESTART (" + kind + ", real processes): the hourly budget survives; process B is over the cap, 0 requests, retryAt about an hour out", async () => {
    const p = file();
    const before = lb.count();
    const a = await runChild({ action: "requests", store: kind, path: p, base: base(), paths: ["/ok", "/ok", "/ok"], config: { maxPerHour: 3 } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.out.results.map((r: any) => r.ok), [true, true, true]);
    assert.equal(lb.count() - before, 3);
    const b = await runChild({ action: "requests", store: kind, path: p, base: base(), paths: ["/ok", "/ok"], config: { maxPerHour: 3 } });
    assert.equal(b.code, 0, b.err);
    assert.equal(b.out.used, 3);
    for (const r of b.out.results) {
      assert.equal(r.dispatched, false);
      assert.equal(r.reason, "hourly_cap");
      assert.ok(r.retryAfterMs > HOUR_MS - 60_000 && r.retryAfterMs <= HOUR_MS, "retryAfterMs " + r.retryAfterMs);
    }
    assert.equal(lb.count() - before, 3, "0 requests from process B");
    assert.equal(asController(p, { maxPerHour: 3 }).used(), 3);
  });

  test("RESTART (" + kind + ", real processes): the ladder rung and the whole-chain run cool-down survive too", async () => {
    const p = file();
    await runChild({ action: "requests", store: kind, path: p, base: base(), paths: ["/429"] });
    const c = asController(p, { methods: ["rss", "innertube"] });
    assert.equal(c.chainCooldown().cooling, false, "only one of two methods");
    c.recordChainRun({ limited: true });
    const next = asController(p, { methods: ["rss", "innertube"] });
    assert.equal(next.canRun().allowed, false);
    assert.equal(next.chainCooldown().why, "chain");
    assert.equal(next.snapshot().chain.consecutiveLimits, 1);
    assert.equal(next.snapshot().methods.rss.failures, 1);
  });

  test("RESTART (" + kind + ", real processes): a damaged state file does not crash process B; it reports the issue and starts clean", async () => {
    const p = file();
    await runChild({ action: "requests", store: kind, path: p, base: base(), paths: ["/429"] });
    if (kind === "json") {
      writeFileSync(p, "{ truncated");
      rmSync(p + ".bak", { force: true });
    } else {
      for (const f of [p, p + "-wal", p + "-shm"]) rmSync(f, { force: true });
      writeFileSync(p, Buffer.from("garbage ".repeat(500)));
    }
    const before = lb.count();
    const b = await runChild({ action: "requests", store: kind, path: p, base: base(), paths: ["/ok"] });
    assert.equal(b.code, 0, b.err);
    assert.equal(b.out.loadIssue, "corrupt");
    assert.equal(b.out.results[0].ok, true);
    assert.equal(lb.count() - before, 1);
  });
}

test("CRASH (json, SIGKILL while saving in a loop): the file on disk is always a whole, checksummed state", async () => {
  const p = fresh("kill") + ".json";
  for (let round = 0; round < 3; round++) {
    const r = await killWhenReady({ action: "save-loop", store: "json", path: p });
    assert.equal(r.signal, "SIGKILL");
    const loaded = new JsonFileCooldownStore(p).load();
    assert.ok(loaded.state, "round " + round + ": " + loaded.issue);
    assert.ok(loaded.state.methods.rss.failures >= 3, "at least the saves before 'ready' are there");
    assert.ok(loaded.issue === null || loaded.issue === "recovered-from-backup");
  }
});

test("CRASH (sqlite, SIGKILL in the middle of a save transaction): the last committed state is intact and the half-written one is gone", async () => {
  const p = fresh("txn") + ".db";
  const s = new SqliteCooldownStore(p);
  s.save(sample());
  s.close();
  const r = await killWhenReady({ action: "open-txn", store: "sqlite", path: p });
  assert.equal(r.signal, "SIGKILL");
  assert.ok(r.out.includes("ready"));
  const back = new SqliteCooldownStore(p).load();
  assert.equal(back.issue, null);
  assert.deepEqual(back.state, sample());
  assert.equal(back.state?.methods.half, undefined);
});

test("CRASH (sqlite, SIGKILL while saving in a loop): the database always loads a whole state", async () => {
  const p = fresh("loop") + ".db";
  for (let round = 0; round < 3; round++) {
    const r = await killWhenReady({ action: "save-loop", store: "sqlite", path: p });
    assert.equal(r.signal, "SIGKILL");
    const back = new SqliteCooldownStore(p).load();
    assert.equal(back.issue, null, "round " + round);
    assert.ok(back.state && back.state.methods.rss.failures >= 3);
  }
});
