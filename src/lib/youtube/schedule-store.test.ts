/** Stage B6: schedule-store.ts — per-channel / per-playlist schedules in the YTT state database: default off, every kind,
 * isolation (one target changes, every other row and table stays byte-identical), typed errors leave nothing behind,
 * close/reopen, real spawned Node restarts, SIGKILL during writes, sqlite3 CLI verification. Every test uses a private temp
 * folder that it removes. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { YoutubeStateStore } from "../../../fixtures/youtube-schedule/b5-gate.ts";
import { YttScheduleStore } from "./schedule-store.ts";
import { ScheduleError, normalizeDraft, toRowCols, type ScheduleDraft, type ScheduleErrorCode, type ScheduleScope } from "./schedule-config.ts";

const FX = new URL("../../../fixtures/youtube-schedule/", import.meta.url);
const SEED = JSON.parse(readFileSync(new URL("seed.json", FX), "utf8")) as { timezone: string; now: string; channels: string[]; playlists: string[]; schedules: Array<[ScheduleScope, string, ScheduleDraft]> };
const CHILD = new URL("restart-child.ts", FX).pathname;
const NY = SEED.timezone;
const scratch = (tag: string): string => mkdtempSync(join(tmpdir(), "b6-" + tag + "-"));
type Row = Record<string, unknown>;

function open(path: string, clock: { t: number }, opts: { requireKnownTarget?: boolean } = {}) {
  const st = new YoutubeStateStore({ path, now: () => clock.t });
  const sch = new YttScheduleStore(st, { now: () => clock.t, defaultTimezone: NY, ...opts });
  return { st, sch };
}
function seed(path: string, clock: { t: number }) {
  const o = open(path, clock);
  for (const c of SEED.channels) o.st.upsertChannel(c, { title: "Channel " + c });
  for (const p of SEED.playlists) o.st.upsertPlaylist(p, { title: "List " + p, follow: true, origin: "manual" });
  for (const [scope, key, draft] of SEED.schedules) o.sch.save(scope, key, draft);
  return o;
}
/** Every table, every row, as JSON (schedules separately, keyed by scope + key). */
function dump(db: DatabaseSync): { other: string; schedules: Map<string, string> } {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Row[]).map((r) => String(r.name));
  const other: Record<string, unknown> = {};
  for (const t of tables) if (t !== "schedules") other[t] = db.prepare("SELECT * FROM " + t + " ORDER BY rowid").all().map((r) => ({ ...(r as Row) }));
  const schedules = new Map<string, string>();
  for (const r of db.prepare("SELECT * FROM schedules ORDER BY scope, key").all() as Row[]) schedules.set(r.scope + " " + r.key, JSON.stringify({ ...r }));
  return { other: JSON.stringify(other), schedules };
}
const err = (fn: () => unknown, want: ScheduleErrorCode) => assert.throws(fn, (e: unknown) => e instanceof ScheduleError && e.code === want);

test("needs a schema-4 state database (B5 store); refuses an empty or schema-3 one with a typed error", () => {
  err(() => new YttScheduleStore({ db: new DatabaseSync(":memory:") }), "not-schema-4");
  const d = scratch("v3");
  try {
    const v3 = new YoutubeStateStore({ path: join(d, "s.sqlite"), targetVersion: 3 });
    err(() => new YttScheduleStore(v3), "not-schema-4");
    v3.close();
    const mem = new YoutubeStateStore({ path: ":memory:" });
    assert.doesNotThrow(() => new YttScheduleStore(mem));
    mem.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("default OFF: unconfigured and newly added channels / playlists are off; a schedule saved without enabled is off", () => {
  const d = scratch("default");
  const clock = { t: Date.parse(SEED.now) };
  try {
    const { st, sch } = seed(join(d, "s.sqlite"), clock);
    for (const [scope, key] of [["channel", "UC_delta_0004"], ["channel", "UC_echo_0005"], ["playlist", "PL_three_0003"]] as const) {
      const s = sch.get(scope, key);
      assert.deepEqual([s.configured, s.enabled, s.effective, s.nextRun], [false, false, false, null], scope + " " + key);
    }
    st.upsertChannel("UC_new_0099", { title: "New" });
    st.upsertPlaylist("PL_new_0099", { title: "New list", follow: true, origin: "manual" });
    const t = sch.targets();
    assert.equal(t.length, SEED.channels.length + 1 + SEED.playlists.length + 1);
    for (const k of ["channel UC_new_0099", "playlist PL_new_0099", "channel UC_delta_0004", "playlist PL_three_0003"]) {
      const s = t.find((x) => x.scope + " " + x.key === k);
      assert.ok(s && !s.configured && !s.enabled && !s.effective, k);
    }
    assert.equal(t.filter((x) => x.effective).length, 4, "only the four seeded enabled ones are on");
    const saved = sch.save("channel", "UC_new_0099", { kind: "interval", everyMinutes: 30 });
    assert.deepEqual([saved.configured, saved.enabled, saved.effective, saved.nextRun], [true, false, false, null]);
    const on = sch.setEnabled("channel", "UC_new_0099", true);
    assert.deepEqual([on.enabled, on.effective, on.nextRun], [true, true, "2026-12-12T17:30:00Z"]);
    clock.t += 60_000;
    const upd = sch.save("channel", "UC_new_0099", { kind: "interval", everyMinutes: 45 });
    assert.deepEqual([upd.enabled, upd.nextRun], [true, "2026-12-12T17:46:00Z"], "an update without enabled keeps the switch");
    const off = sch.setEnabled("channel", "UC_new_0099", false);
    assert.deepEqual([off.enabled, off.effective, off.nextRun], [false, false, null]);
    assert.equal(sch.save("channel", "UC_new_0099", { kind: "interval", everyMinutes: 45 }).enabled, false);
    assert.equal(sch.remove("channel", "UC_new_0099"), true);
    assert.equal(sch.get("channel", "UC_new_0099").configured, false);
    assert.equal(sch.remove("channel", "UC_new_0099"), false);
    st.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("all three kinds store and read back; next_run is set only while enabled", () => {
  const d = scratch("kinds");
  const clock = { t: Date.parse(SEED.now) };
  try {
    const { st, sch } = seed(join(d, "s.sqlite"), clock);
    const a = sch.get("channel", "UC_alpha_0001");
    assert.deepEqual(a.spec, { kind: "interval", everyMinutes: 360 });
    assert.equal(a.nextRun, "2026-12-12T23:00:00Z");
    const b = sch.get("channel", "UC_bravo_0002");
    assert.deepEqual(b.spec, { kind: "clock", times: ["07:30", "18:00"], days: ["mon", "wed", "fri"] });
    assert.deepEqual([b.enabled, b.nextRun, b.timezone], [false, null, NY]);
    const c = sch.get("channel", "UC_charlie_0003");
    assert.equal(c.nextRun, "2026-12-12T19:00:00Z", "now is 12:00 EST, a slot on the 2-h grid from 08:00, so the next (strictly later) is 14:00 EST");
    const p = sch.get("playlist", "PL_one_0001");
    assert.deepEqual([p.timezone, p.nextRun], ["Europe/London", "2026-12-13T06:00:00Z"]);
    const w = sch.get("playlist", "PL_two_0002");
    assert.deepEqual(w.spec, { kind: "window", windowStart: "22:00", windowEnd: "06:00", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], everyMinutes: null, times: ["05:30", "23:00"] });
    assert.equal(sch.list().length, SEED.schedules.length);
    assert.deepEqual(sch.list("playlist").map((s) => s.key), ["PL_one_0001", "PL_two_0002", "UC_shared_key"]);
    st.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("isolation: saving / updating / enabling / disabling / deleting one target leaves every other channel, playlist and table byte-identical", () => {
  const d = scratch("iso");
  const clock = { t: Date.parse(SEED.now) };
  try {
    const { st, sch } = seed(join(d, "s.sqlite"), clock);
    st.setSetting("channel", "UC_alpha_0001", "asr", true);
    st.addVideo({ video_id: "vid_0000001", channel_id: "UC_alpha_0001", title: "A video" }, { origin: "subscribed", discoveredBy: "rss" });
    const ops: Array<[string, string, () => unknown]> = [
      ["save existing", "channel UC_alpha_0001", () => sch.save("channel", "UC_alpha_0001", { kind: "clock", times: ["05:00"] })],
      ["enable", "channel UC_bravo_0002", () => sch.setEnabled("channel", "UC_bravo_0002", true)],
      ["disable", "channel UC_charlie_0003", () => sch.setEnabled("channel", "UC_charlie_0003", false)],
      ["delete", "playlist PL_one_0001", () => sch.remove("playlist", "PL_one_0001")],
      ["save new", "channel UC_delta_0004", () => sch.save("channel", "UC_delta_0004", { kind: "window", windowStart: "09:00", windowEnd: "17:00", everyMinutes: 60, days: [1, 2, 3, 4, 5], enabled: true })],
      ["same key, playlist scope", "playlist UC_shared_key", () => sch.setEnabled("playlist", "UC_shared_key", true)],
      ["same key, channel scope delete", "channel UC_shared_key", () => sch.remove("channel", "UC_shared_key")],
      ["update window", "playlist PL_two_0002", () => sch.save("playlist", "PL_two_0002", { kind: "window", windowStart: "21:00", windowEnd: "07:00", everyMinutes: 90, enabled: true })],
      ["re-save identical", "channel UC_delta_0004", () => sch.save("channel", "UC_delta_0004", { kind: "window", windowStart: "09:00", windowEnd: "17:00", everyMinutes: 60, days: [1, 2, 3, 4, 5] })],
    ];
    for (const [name, target, op] of ops) {
      const before = dump(st.db);
      clock.t += 60_000;
      op();
      const after = dump(st.db);
      assert.equal(after.other, before.other, name + ": other tables unchanged");
      const keys = new Set([...before.schedules.keys(), ...after.schedules.keys()]);
      for (const k of keys) if (k !== target) assert.equal(after.schedules.get(k), before.schedules.get(k), name + ": " + k + " unchanged");
      assert.ok(keys.has(target), name);
    }
    assert.equal(sch.get("channel", "UC_shared_key").configured, false);
    assert.equal(sch.get("playlist", "UC_shared_key").enabled, true, "channel and playlist with the same id are separate");
    st.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("typed errors write nothing: bad drafts, unknown or removed targets, switching on an unconfigured or damaged schedule", () => {
  const d = scratch("errors");
  const clock = { t: Date.parse(SEED.now) };
  try {
    const { st, sch } = seed(join(d, "s.sqlite"), clock);
    st.manualRemove("UC_echo_0005");
    st.upsertSchedule("channel", "UC_bravo_0002", {});
    st.upsertSchedule("channel", "UC_raw_b5", {});
    const before = dump(st.db);
    const bad: Array<[() => unknown, ScheduleErrorCode]> = [
      [() => sch.save("channel", "UC_delta_0004", { kind: "interval", everyMinutes: 5 }), "bad-interval"],
      [() => sch.save("channel", "UC_delta_0004", { kind: "clock", times: ["25:00"] }), "bad-time"],
      [() => sch.save("channel", "UC_delta_0004", { kind: "window", windowStart: "08:00", windowEnd: "08:00", everyMinutes: 60 }), "bad-window"],
      [() => sch.save("channel", "UC_delta_0004", { kind: "window", windowStart: "08:00", windowEnd: "12:00", times: ["13:00"] }), "clock-outside-window"],
      [() => sch.save("channel", "UC_delta_0004", { kind: "clock", times: ["07:00"], days: [] }), "bad-days"],
      [() => sch.save("channel", "UC_delta_0004", { kind: "interval", everyMinutes: 60, timezone: "Moon/Base" }), "bad-timezone"],
      [() => sch.save("global" as ScheduleScope, "", { kind: "interval", everyMinutes: 60 }), "bad-scope"],
      [() => sch.save("channel", "", { kind: "interval", everyMinutes: 60 }), "missing-target"],
      [() => sch.save("channel", "UC_unknown_77", { kind: "interval", everyMinutes: 60 }), "unknown-target"],
      [() => sch.save("channel", "UC_echo_0005", { kind: "interval", everyMinutes: 60 }), "unknown-target"],
      [() => sch.save("playlist", "PL_unknown_77", { kind: "interval", everyMinutes: 60 }), "unknown-target"],
      [() => sch.setEnabled("channel", "UC_delta_0004", true), "not-configured"],
      [() => sch.setEnabled("channel", "UC_bravo_0002", "yes" as unknown as boolean), "bad-enabled"],
    ];
    for (const [fn, want] of bad) {
      err(fn, want);
      const now = dump(st.db);
      assert.equal(now.other, before.other, want);
      assert.deepEqual([...now.schedules], [...before.schedules], want);
    }
    const raw = sch.get("channel", "UC_bravo_0002");
    assert.deepEqual([raw.enabled, raw.effective], [false, false], "B5 raw upsert with no fields keeps the existing row's values (still a valid clock row, off)");
    const bare = new YttScheduleStore(st, { requireKnownTarget: false, defaultTimezone: NY, now: () => clock.t });
    const b5bare = bare.get("channel", "UC_raw_b5");
    assert.deepEqual([b5bare.enabled, b5bare.effective, Boolean(b5bare.issue)], [true, false, true], "a bare B5 row (enabled defaults to 1, no schedule) counts as off");
    err(() => bare.setEnabled("channel", "UC_raw_b5", true), "corrupt-row");
    assert.equal(bare.save("channel", "UC_raw_b5", { kind: "interval", everyMinutes: 60 }).effective, true, "saving repairs it and keeps its switch");
    assert.equal(bare.save("channel", "UC_orphan_1", { kind: "interval", everyMinutes: 60 }).configured, true, "requireKnownTarget false allows ids YTT does not follow yet");
    st.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("persistence: close and reopen (reload) gives the same schedules; integrity ok", () => {
  const d = scratch("reopen");
  const clock = { t: Date.parse(SEED.now) };
  const p = join(d, "s.sqlite");
  try {
    const a = seed(p, clock);
    const list = JSON.stringify(a.sch.list());
    const targets = JSON.stringify(a.sch.targets());
    a.st.close();
    for (let i = 0; i < 3; i++) {
      const b = open(p, clock);
      assert.equal(JSON.stringify(b.sch.list()), list);
      assert.equal(JSON.stringify(b.sch.targets()), targets);
      assert.equal(b.st.integrityCheck(), "ok");
      b.st.close();
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

const node = (args: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ...args], { encoding: "utf8", timeout: 60_000 });

test("relaunch: separate Node processes write, read and change schedules; the parent and the sqlite3 CLI see the same rows", (t) => {
  const d = scratch("relaunch");
  const p = join(d, "s.sqlite");
  try {
    const s = node([CHILD, p, "seed"]);
    assert.equal(s.status, 0, s.stderr);
    const r1 = node([CHILD, p, "read"]);
    assert.equal(r1.status, 0, r1.stderr);
    const got = JSON.parse(r1.stdout);
    assert.deepEqual([got.version, got.integrity], [4, "ok"]);
    const clock = { t: Date.parse(SEED.now) };
    const here = open(p, clock);
    assert.equal(JSON.stringify(here.sch.list()), JSON.stringify(got.list), "the parent reads exactly what the child process wrote");
    assert.equal(JSON.stringify(here.sch.targets()), JSON.stringify(got.targets));
    here.st.close();
    const c = node([CHILD, p, "change"]);
    assert.equal(c.status, 0, c.stderr);
    const r2 = JSON.parse(node([CHILD, p, "read"]).stdout);
    const by = (k: string) => r2.targets.find((x: Row) => x.scope + " " + x.key === k);
    assert.deepEqual([by("channel UC_alpha_0001").enabled, by("channel UC_alpha_0001").nextRun], [false, null]);
    assert.equal(by("playlist PL_two_0002").configured, false);
    assert.deepEqual(by("channel UC_delta_0004").spec, { kind: "clock", times: ["09:15"], days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] });
    for (const k of ["channel UC_bravo_0002", "channel UC_charlie_0003", "channel UC_shared_key", "playlist PL_one_0001", "playlist UC_shared_key"]) {
      assert.deepEqual(by(k), got.targets.find((x: Row) => x.scope + " " + x.key === k), k + " untouched by the other process's change");
    }
    const which = spawnSync("/bin/sh", ["-c", "command -v sqlite3"], { encoding: "utf8" });
    const sqlite3 = which.status === 0 ? which.stdout.trim() : existsSync("/usr/bin/sqlite3") ? "/usr/bin/sqlite3" : "";
    if (!sqlite3) {
      t.skip("no sqlite3 CLI on this machine");
      return;
    }
    const q = spawnSync(sqlite3, ["-separator", "|", p, "PRAGMA integrity_check; SELECT scope, key, enabled, ifnull(interval_s, ''), ifnull(cron, ''), ifnull(window_start, ''), ifnull(window_end, ''), ifnull(days, ''), timezone FROM schedules ORDER BY scope, key;"], { encoding: "utf8" });
    assert.equal(q.status, 0, q.stderr);
    const want = SEED.schedules
      .filter(([scope, key]) => !(scope === "playlist" && key === "PL_two_0002"))
      .map(([scope, key, draft]) => {
        let dr: ScheduleDraft = draft;
        if (scope === "channel" && key === "UC_alpha_0001") dr = { ...draft, enabled: false };
        return [scope, key, toRowCols(normalizeDraft(dr, { defaultTimezone: NY }))] as const;
      });
    want.push(["channel", "UC_delta_0004", toRowCols(normalizeDraft({ kind: "clock", times: ["09:15"], enabled: true }, { defaultTimezone: NY }))]);
    const lines = want
      .sort((a, b) => (a[0] + " " + a[1] < b[0] + " " + b[1] ? -1 : 1))
      .map(([scope, key, c]) => [scope, key, c.enabled, c.interval_s ?? "", c.cron ?? "", c.window_start ?? "", c.window_end ?? "", c.days ?? "", c.timezone].join("|"));
    assert.deepEqual(q.stdout.trim().split("\n"), ["ok", ...lines]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("SIGKILL during back-to-back schedule writes: the database stays whole, the hot row is one complete state, all others untouched", async () => {
  const d = scratch("kill");
  const p = join(d, "s.sqlite");
  try {
    assert.equal(node([CHILD, p, "seed"]).status, 0);
    const clock = { t: Date.parse(SEED.now) };
    const pre = open(p, clock);
    const before = dump(pre.st.db);
    pre.st.close();
    for (let round = 0; round < 3; round++) {
      const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", CHILD, p, "hammer"], { stdio: ["ignore", "pipe", "pipe"] });
      await new Promise<void>((res, rej) => {
        const t = setTimeout(() => rej(new Error("child never got ready")), 30_000);
        child.stdout.on("data", (b: Buffer) => {
          if (String(b).includes("ready")) {
            clearTimeout(t);
            res();
          }
        });
      });
      await new Promise((r) => setTimeout(r, 120 + round * 90));
      const exited = new Promise((r) => child.on("exit", (_c, sig) => r(sig)));
      child.kill("SIGKILL");
      assert.equal(await exited, "SIGKILL");
      const after = open(p, clock);
      assert.equal(after.st.integrityCheck(), "ok");
      const now = dump(after.st.db);
      assert.equal(now.other, before.other, "round " + round + ": other tables");
      for (const [k, v] of before.schedules) assert.equal(now.schedules.get(k), v, "round " + round + ": " + k);
      const hot = after.sch.get("channel", "UC_echo_0005");
      assert.ok(hot.configured && !hot.issue, "round " + round + ": hot row is whole");
      const isA = hot.spec?.kind === "interval" && hot.enabled === true && hot.nextRun !== null;
      const isB = hot.spec?.kind === "window" && hot.enabled === false && hot.nextRun === null;
      assert.ok(isA || isB, "round " + round + ": one complete state, got " + JSON.stringify(hot));
      after.st.close();
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
