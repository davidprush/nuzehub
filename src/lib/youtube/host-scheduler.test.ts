/** Stage B7: the host-side YTT scheduler (shadow mode): no browser needed, single flight, wake catch-up, fault isolation,
 * B3 cool-down, default off, quiet when idle, zero notes. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { YoutubeStateStore } from "./state-store.ts";
import { YttScheduleStore } from "./schedule-store.ts";
import { CooldownController, type CooldownStore } from "./cooldown.ts";
import { HostScheduler, resolveMode, shadowExecute, RUN_KIND, type Executor } from "./host-scheduler.ts";
import type { ScheduleDraft, ScheduleScope } from "./schedule-config.ts";

const NY = "America/New_York";
const T0 = Date.parse("2027-01-04T12:00:00Z");
const MIN = 60_000;
const scratch = (n: string) => mkdtempSync(join(tmpdir(), "b7-sched-" + n + "-"));
type Sched = [ScheduleScope, string, ScheduleDraft];

function seed(data: string, schedules: Sched[], opts: { channels?: string[]; playlists?: string[]; at?: number } = {}): string {
  const path = join(data, "youtube", "state.sqlite");
  const t = opts.at ?? T0;
  const st = new YoutubeStateStore({ path, now: () => t });
  for (const c of opts.channels ?? ["UC_alpha_0001", "UC_bravo_0002", "UC_charlie_03"]) st.upsertChannel(c, { title: "Channel " + c });
  for (const p of opts.playlists ?? ["PL_one_0001"]) st.upsertPlaylist(p, { title: "List " + p, follow: true, origin: "manual" });
  const sch = new YttScheduleStore(st, { now: () => t, defaultTimezone: NY });
  for (const [scope, key, draft] of schedules) sch.save(scope, key, draft);
  st.close();
  return path;
}
function listing(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      out.push(relative(dir, p) + " " + (s.isDirectory() ? "dir" : s.size + "@" + s.mtimeMs));
    }
  };
  walk(dir);
  return out;
}
/** Read like the scheduler's own check: immutable when the database is closed, so the test itself leaves no -wal / -shm. */
function rows(path: string, sql: string): Array<Record<string, unknown>> {
  const url = pathToFileURL(path);
  if (!existsSync(path + "-wal")) url.searchParams.set("immutable", "1");
  const db = new DatabaseSync(url, { readOnly: true });
  try {
    return (db.prepare(sql).all() as Array<Record<string, unknown>>).map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}
function make(data: string, clock: { t: number }, extra: Partial<ConstructorParameters<typeof HostScheduler>[0]> = {}) {
  const logs: string[] = [];
  const s = new HostScheduler({ dataDir: data, env: {}, now: () => clock.t, handleSignals: false, log: (l) => logs.push(l), ...extra });
  return { s, logs };
}
const freshData = (d: string) => {
  const data = join(d, "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "README.md"), "runtime data\n");
  return data;
};

test("mode: shadow by default; off only when asked (or for a value this release does not know)", () => {
  assert.deepEqual(resolveMode({}), { mode: "shadow", reason: "default" });
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "" }).mode, "shadow");
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "Shadow" }).mode, "shadow");
  for (const v of ["off", "0", "false", "no", "disabled"]) assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: v }).mode, "off", v);
  for (const v of ["live", "on", "1", "yes"]) assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: v }).mode, "off", v + " is not a mode in this release");
  const d = scratch("off");
  try {
    const data = freshData(d);
    seed(data, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }]]);
    const clock = { t: T0 + 60 * MIN };
    const { s, logs } = make(data, clock, { env: { NUZEHUB_YTT_SCHEDULER: "off" } });
    s.start();
    assert.match(logs[0], /YTT scheduler: off/);
    return s.tick().then((r) => {
      assert.deepEqual(r.ran, []);
      s.stop();
      assert.equal(rows(join(data, "youtube", "state.sqlite"), "SELECT COUNT(*) AS n FROM runs")[0].n, 0);
    });
  } finally {
    setTimeout(() => rmSync(d, { recursive: true, force: true }), 50);
  }
});

test("fresh install (no state database): the running loop creates nothing, ever, and only checks the file exists", async () => {
  const d = scratch("fresh");
  try {
    const data = freshData(d);
    const before = listing(d);
    const sigterm = process.listenerCount("SIGTERM");
    const { s } = new (class { s = new HostScheduler({ dataDir: data, env: {}, tickMs: 50, log: () => undefined }); })();
    s.start();
    assert.equal(process.listenerCount("SIGTERM"), sigterm + 1);
    await new Promise((r) => setTimeout(r, 450));
    await s.whenIdle();
    s.stop();
    assert.equal(process.listenerCount("SIGTERM"), sigterm, "signal listener removed on stop");
    assert.ok(s.status().ticks >= 4, "ticks " + s.status().ticks);
    assert.deepEqual(listing(d), before, "no file or folder created, nothing touched");
    assert.equal(existsSync(join(data, "youtube")), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("database with nothing switched on (off rows, a damaged bare B5 row): read without a single write or side file", async () => {
  const d = scratch("idle");
  try {
    const data = freshData(d);
    const path = seed(data, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15 }], ["playlist", "PL_one_0001", { kind: "clock", times: ["07:00"] }]]);
    const st = new YoutubeStateStore({ path, now: () => T0 });
    st.upsertSchedule("channel", "UC_bravo_0002", {});
    st.close();
    const before = listing(d);
    const bytes = readFileSync(path);
    const clock = { t: T0 + 7 * 86_400_000 };
    const { s } = make(data, clock);
    const r1 = await s.tick();
    clock.t += MIN;
    const r2 = await s.tick();
    assert.deepEqual([r1.db, r1.due, r1.ran.length, r2.db], ["read", 0, 0, "unchanged"], "second tick does not even reopen the unchanged file");
    assert.deepEqual(listing(d), before);
    assert.ok(readFileSync(path).equals(bytes));
    assert.ok(!existsSync(path + "-wal") && !existsSync(path + "-shm"));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("shadow run: a due channel schedule is recorded (runs + last_result), next run moves on, zero notes, no files, no duplicate", async () => {
  const d = scratch("shadow");
  try {
    const data = freshData(d);
    const vault = join(d, "vault");
    mkdirSync(join(vault, "30 Resources"), { recursive: true });
    writeFileSync(join(vault, "30 Resources", "keep.md"), "# mine\n");
    const path = seed(data, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 60, enabled: true }]]);
    const vaultBefore = listing(vault);
    const clock = { t: T0 + 61 * MIN };
    const { s, logs } = make(data, clock, { env: { NUZEHUB_VAULT: vault } });
    const r = await s.tick();
    assert.deepEqual(readdirSync(join(data, "youtube")).sort(), ["state.sqlite"], "database closed cleanly after the run (no -wal / -shm left)");
    assert.deepEqual(r.ran.map((x) => [x.scope, x.key, x.status, x.slot]), [["channel", "UC_alpha_0001", "shadow", "2027-01-04T13:00:00Z"]]);
    const run = rows(path, "SELECT * FROM runs")[0];
    assert.deepEqual([run.kind, run.dry_run, run.status, run.notes_written, run.errors, run.channels], [RUN_KIND, 1, "shadow", 0, 0, 1]);
    assert.ok(run.finished);
    const sc = rows(path, "SELECT * FROM schedules WHERE key = 'UC_alpha_0001'")[0];
    assert.equal(sc.next_run, "2027-01-04T14:00:00Z");
    assert.equal(sc.last_run, "2027-01-04T13:01:00Z");
    const lr = JSON.parse(String(sc.last_result));
    assert.deepEqual([lr.status, lr.mode, lr.notesWritten, lr.slot, lr.missed], ["shadow", "shadow", 0, "2027-01-04T13:00:00Z", 0]);
    assert.ok(Array.isArray(lr.would) && /RSS feed of channel UC_alpha_0001/.test(lr.would[0]));
    assert.match(logs.at(-1) ?? "", /-> shadow; no notes written/);
    const again = await s.tick();
    assert.deepEqual(again.ran, [], "same slot never runs twice");
    assert.deepEqual(listing(vault), vaultBefore, "vault untouched");
    assert.equal(existsSync(join(data, "youtube", "transcripts")), false);
    assert.deepEqual(readdirSync(join(data, "youtube")).sort(), ["state.sqlite"], "database closed cleanly (no -wal / -shm left), nothing else written");
    assert.equal(rows(path, "PRAGMA integrity_check")[0].integrity_check, "ok");
    assert.equal(s.status().notesWritten, 0);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("sleep and wake: a long gap is a wake; each overdue schedule runs once (no burst), slots counted, next run after now", async () => {
  const d = scratch("wake");
  try {
    const data = freshData(d);
    const path = seed(data, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }], ["playlist", "PL_one_0001", { kind: "clock", times: ["07:30"], enabled: true }]]);
    const clock = { t: T0 + MIN };
    const { s } = make(data, clock);
    assert.equal((await s.tick()).ran.length, 0);
    clock.t = T0 + 3 * 86_400_000 + 3 * MIN;
    const r = await s.tick();
    assert.equal(r.wake, true);
    assert.deepEqual(r.ran.map((x) => [x.key, x.status, x.missed]), [["UC_alpha_0001", "shadow", 287], ["PL_one_0001", "shadow", 2]]);
    assert.equal(rows(path, "SELECT next_run FROM schedules WHERE key = 'UC_alpha_0001'")[0].next_run, "2027-01-07T12:15:00Z");
    assert.equal(rows(path, "SELECT next_run FROM schedules WHERE key = 'PL_one_0001'")[0].next_run, "2027-01-07T12:30:00Z");
    assert.equal(rows(path, "SELECT COUNT(*) AS n FROM runs")[0].n, 2, "two runs total, not one per missed slot");
    clock.t += MIN;
    const after = await s.tick();
    assert.deepEqual([after.wake, after.ran.length], [false, 0]);
    assert.equal(s.status().wakes, 1);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("single flight: a tick during a run does nothing; due targets run one at a time, oldest slot first", async () => {
  const d = scratch("flight");
  try {
    const data = freshData(d);
    seed(data, [["channel", "UC_bravo_0002", { kind: "interval", everyMinutes: 30, enabled: true }], ["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }]]);
    const clock = { t: T0 + 31 * MIN };
    let active = 0;
    let peak = 0;
    const order: string[] = [];
    const gates: Array<() => void> = [];
    const exec: Executor = async (t) => {
      active++;
      peak = Math.max(peak, active);
      order.push(t.key);
      await new Promise<void>((r) => gates.push(r));
      active--;
      return shadowExecute(t, {} as never);
    };
    const { s } = make(data, clock, { executor: exec });
    const first = s.tick();
    await new Promise((r) => setTimeout(r, 30));
    const second = await s.tick();
    assert.equal(second.busy, true);
    while (gates.length < 2) {
      if (gates.length) gates.shift()?.();
      await new Promise((r) => setTimeout(r, 10));
      if (order.length === 2) break;
    }
    for (let i = 0; i < 5; i++) {
      gates.shift()?.();
      await new Promise((r) => setTimeout(r, 10));
    }
    const r = await first;
    assert.deepEqual(order, ["UC_alpha_0001", "UC_bravo_0002"], "oldest slot first (15-min schedule came due at 12:15)");
    assert.equal(peak, 1, "never two runs at once");
    assert.deepEqual(r.ran.map((x) => x.status), ["shadow", "shadow"]);
    assert.equal(s.status().busySkips, 1);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("fault isolation: a throwing run and a hanging run are recorded as errors; the other target still runs; the loop goes on", async () => {
  const d = scratch("fault");
  try {
    const data = freshData(d);
    const path = seed(data, [
      ["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }],
      ["channel", "UC_bravo_0002", { kind: "interval", everyMinutes: 15, enabled: true }],
      ["channel", "UC_charlie_03", { kind: "interval", everyMinutes: 15, enabled: true }],
    ]);
    const clock = { t: T0 + 16 * MIN };
    const exec: Executor = (t, ctx) => {
      if (t.key === "UC_alpha_0001") throw new Error("boom in alpha");
      if (t.key === "UC_charlie_03") return new Promise(() => undefined);
      return shadowExecute(t, ctx);
    };
    const { s } = make(data, clock, { executor: exec, runTimeoutMs: 60 });
    const r = await s.tick();
    assert.deepEqual(r.ran.map((x) => [x.key, x.status]), [["UC_alpha_0001", "error"], ["UC_bravo_0002", "shadow"], ["UC_charlie_03", "error"]]);
    const errs = rows(path, "SELECT error FROM runs WHERE status = 'error' ORDER BY id").map((x) => String(x.error));
    assert.match(errs[0], /boom in alpha/);
    assert.match(errs[1], /timed out after 60 ms/);
    clock.t += 15 * MIN;
    const r2 = await s.tick();
    assert.equal(r2.ran.length, 3, "next slot: all three run again");
    assert.equal(s.status().errors, 4);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("B3 cool-down: while rss cools down or the hourly cap is used, the run is skipped-cooldown and nothing executes; afterwards it runs", async () => {
  const d = scratch("cool");
  try {
    const data = freshData(d);
    const path = seed(data, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }]]);
    const clock = { t: T0 + 16 * MIN };
    const st = new YoutubeStateStore({ path, now: () => clock.t });
    const c = new CooldownController({ methods: ["rss"] }, { store: st.cooldownStore() as unknown as CooldownStore, now: () => clock.t, sleep: async () => undefined });
    const hit = await c.guardRequest("rss", async () => new Response("", { status: 429 }));
    st.close();
    assert.equal(hit.ok, false);
    let calls = 0;
    const exec: Executor = (t, ctx) => {
      calls++;
      return shadowExecute(t, ctx);
    };
    const { s } = make(data, clock, { executor: exec });
    const r = await s.tick();
    assert.deepEqual(r.ran.map((x) => x.status), ["skipped-cooldown"]);
    assert.equal(calls, 0, "no request while cooling down");
    const lr = JSON.parse(String(rows(path, "SELECT last_result FROM schedules")[0].last_result));
    assert.equal(lr.reason, "cooling_down");
    assert.ok(Date.parse(lr.retryAt) > clock.t);
    clock.t = Date.parse(lr.retryAt) + 16 * MIN;
    const r2 = await s.tick();
    assert.deepEqual([r2.ran.map((x) => x.status), calls], [["shadow"], 1]);
    // hourly cap (config, like Second Brain's rate.max_per_hour): one request already used this hour -> held back
    const d2 = freshData(join(d, "cap"));
    const p2 = seed(d2, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }]]);
    const st2 = new YoutubeStateStore({ path: p2, now: () => clock.t });
    const capCfg = { methods: ["rss"], maxPerHour: 1, minIntervalMs: 0, jitterMs: 0 };
    const c2 = new CooldownController(capCfg, { store: st2.cooldownStore() as unknown as CooldownStore, now: () => clock.t, sleep: async () => undefined });
    await c2.guardRequest("rss", async () => "ok", { inspect: false });
    st2.close();
    const { s: s2 } = make(d2, clock, { executor: exec, cooldown: capCfg });
    const r3 = await s2.tick();
    assert.deepEqual([r3.ran.map((x) => x.status), calls], [["skipped-cooldown"], 1]);
    assert.equal(JSON.parse(String(rows(p2, "SELECT last_result FROM schedules")[0].last_result)).reason, "hourly_cap");
    assert.equal(s.status().skippedCooldown, 1);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("unplanned and unfollowed: an on row with no next_run is planned (not run); a removed or paused channel is skipped, not executed", async () => {
  const d = scratch("plan");
  try {
    const data = freshData(d);
    const path = seed(data, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }], ["channel", "UC_bravo_0002", { kind: "interval", everyMinutes: 15, enabled: true }], ["playlist", "PL_one_0001", { kind: "interval", everyMinutes: 15, enabled: true }]]);
    const st = new YoutubeStateStore({ path, now: () => T0 });
    st.db.prepare("UPDATE schedules SET next_run = NULL WHERE key = 'PL_one_0001'").run();
    st.manualRemove("UC_alpha_0001");
    st.setChannelPaused("UC_bravo_0002", true);
    st.close();
    let calls = 0;
    const { s } = make(data, { t: T0 + 16 * MIN }, { executor: (t, c) => (calls++, shadowExecute(t, c)) });
    const r = await s.tick();
    assert.equal(r.planned, 1);
    assert.deepEqual(r.ran.map((x) => [x.key, x.status]), [["UC_alpha_0001", "skipped"], ["UC_bravo_0002", "skipped"]]);
    assert.equal(calls, 0);
    assert.equal(rows(path, "SELECT next_run FROM schedules WHERE key = 'PL_one_0001'")[0].next_run, "2027-01-04T12:31:00Z");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("two schedulers on one database (two server processes): each slot is taken exactly once", async () => {
  const d = scratch("cas");
  try {
    const data = freshData(d);
    const path = seed(data, [["channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true }], ["channel", "UC_bravo_0002", { kind: "interval", everyMinutes: 15, enabled: true }]]);
    const clock = { t: T0 + 16 * MIN };
    const a = make(data, clock).s;
    const b = make(data, clock).s;
    const [ra, rb] = await Promise.all([a.tick(), b.tick()]);
    assert.equal(ra.ran.length + rb.ran.length, 2);
    assert.equal(rows(path, "SELECT COUNT(*) AS n FROM runs")[0].n, 2);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
