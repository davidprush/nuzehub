/** Stage B9: the host scheduler with NUZEHUB_YT_ENGINE=native runs scheduled passes through the native engine and writes
 * notes; shadow stays the default, an explicit NUZEHUB_YTT_SCHEDULER=shadow keeps shadow, off stays off.
 * MIT, David P. Rush <davidprush@gmail.com> */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { YoutubeStateStore } from "./state-store.ts";
import { YttScheduleStore } from "./schedule-store.ts";
import { HostScheduler, resolveMode, RUN_KIND } from "./host-scheduler.ts";
import { existsSync as fbExists, mkdtempSync as fbMkdtemp, readFileSync as fbRead, rmSync as fbRm, writeFileSync as fbWrite } from "node:fs";
import { tmpdir as fbTmp } from "node:os";
import { join as fbJoin } from "node:path";
// Stage B14: cli.ts (and its setRunner) is gone, so a brain process could only come from PATH: a fake brain first on PATH logs every call.
const fakeBrain = (() => {
  const dir = fbMkdtemp(fbJoin(fbTmp(), "b14-fake-brain-"));
  const log = fbJoin(dir, "calls.log");
  const oldPath = process.env.PATH;
  return {
    install() {
      fbWrite(fbJoin(dir, "brain"), "#!/bin/sh\necho \"$*\" >> '" + log + "'\nexit 127\n", { mode: 0o755 });
      process.env.PATH = dir + ":" + (oldPath ?? "");
    },
    calls(): string[] {
      return fbExists(log) ? fbRead(log, "utf8").split("\n").filter(Boolean) : [];
    },
    remove() {
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
      fbRm(dir, { recursive: true, force: true });
    },
  };
})();
import { startFakeYoutube, ALPHA, type FakeYoutube } from "../../../fixtures/youtube-native/fake-youtube.ts";

const MIN = 60_000;
let yt: FakeYoutube;
before(async () => {
  yt = await startFakeYoutube();
  fakeBrain.install();
});
after(async () => {
  const brainCalls = fakeBrain.calls();
  fakeBrain.remove();
  await yt.close();
  assert.deepEqual(brainCalls, [], "zero brain calls");
});

function seed(data: string, t: number): string {
  const path = join(data, "youtube", "state.sqlite");
  const st = new YoutubeStateStore({ path, now: () => t });
  st.manualAdd(ALPHA);
  st.setSetting("global", "", "rate.min_interval_s", 0);
  st.setSetting("global", "", "rate.jitter_s", 0);
  new YttScheduleStore(st, { now: () => t, defaultTimezone: "America/New_York" }).save("channel", ALPHA, { kind: "interval", everyMinutes: 15, enabled: true });
  st.close();
  return path;
}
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
const notes = (data: string): string[] => {
  const d = join(data, "youtube", "transcripts", "Fixture Alpha");
  return existsSync(d) ? readdirSync(d).sort() : [];
};

test("mode with the engine: native when NUZEHUB_YT_ENGINE=native and the scheduler is unset; shadow / off still win when set", () => {
  assert.equal(resolveMode({}).mode, "shadow");
  assert.equal(resolveMode({}, "brain").mode, "shadow");
  assert.equal(resolveMode({}, "something-else").mode, "shadow", "an unknown engine keeps shadow");
  assert.deepEqual(resolveMode({}, "native"), { mode: "native", reason: "NUZEHUB_YT_ENGINE=native" });
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "" }, "native").mode, "native");
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "shadow" }, "native").mode, "shadow");
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "off" }, "native").mode, "off");
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "live" }, "native").mode, "off");
});

test("native mode: a due schedule runs one real pass, writes notes, records a dry_run 0 runs row, and never repeats the slot", async () => {
  yt.hits.length = 0;
  const d = mkdtempSync(join(tmpdir(), "b9-sched-native-"));
  try {
    const data = join(d, "data");
    mkdirSync(data, { recursive: true });
    const T0 = Date.now() - 60 * MIN;
    const path = seed(data, T0);
    const logs: string[] = [];
    const env = { NUZEHUB_YT_TEST_ORIGIN: yt.origin };
    const s = new HostScheduler({ dataDir: data, env, engine: "native", handleSignals: false, log: (l) => logs.push(l) });
    assert.equal(s.mode, "native");
    const r = await s.tick();
    assert.deepEqual(r.ran.map((x) => [x.scope, x.key, x.status]), [["channel", ALPHA, "ok"]]);
    assert.equal(notes(data).length, 5, "4 transcript notes + the channel note");
    const run = rows(path, "SELECT * FROM runs WHERE kind = '" + RUN_KIND + "'")[0];
    assert.deepEqual([run.dry_run, run.status, run.notes_written, run.errors], [0, "ok", 4, 0]);
    assert.match(String(run.error), /^native: Synced: 4 found, 4 queued, 4 fetched, 0 errors; 4 note\(s\) written$/);
    const sc = rows(path, "SELECT last_result FROM schedules WHERE key = '" + ALPHA + "'")[0];
    const lr = JSON.parse(String(sc.last_result));
    assert.deepEqual([lr.status, lr.mode, lr.notesWritten], ["ok", "native", 4]);
    assert.equal(s.status().notesWritten, 4);
    assert.ok(logs.some((l) => /native/.test(l)));
    const again = await s.tick();
    assert.deepEqual(again.ran, [], "same slot never runs twice");
    s.stop();
    // Relaunch: a new scheduler process sees the same state and does not repeat the slot either.
    const s2 = new HostScheduler({ dataDir: data, env, engine: "native", handleSignals: false, log: () => {} });
    assert.deepEqual((await s2.tick()).ran, []);
    s2.stop();
    assert.equal(notes(data).length, 5);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("explicit shadow with the native engine: the B7 shadow run, no request, no note", async () => {
  yt.hits.length = 0;
  const d = mkdtempSync(join(tmpdir(), "b9-sched-shadow-"));
  try {
    const data = join(d, "data");
    mkdirSync(data, { recursive: true });
    const path = seed(data, Date.now() - 60 * MIN);
    const s = new HostScheduler({ dataDir: data, env: { NUZEHUB_YTT_SCHEDULER: "shadow", NUZEHUB_YT_TEST_ORIGIN: yt.origin }, engine: "native", handleSignals: false, log: () => {} });
    assert.equal(s.mode, "shadow");
    const r = await s.tick();
    assert.deepEqual(r.ran.map((x) => x.status), ["shadow"]);
    assert.equal(yt.hits.length, 0);
    assert.deepEqual(notes(data), []);
    assert.equal(rows(path, "SELECT dry_run FROM runs")[0].dry_run, 1);
    s.stop();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("default (no engine set): shadow, exactly as B7", async () => {
  const d = mkdtempSync(join(tmpdir(), "b9-sched-default-"));
  try {
    const data = join(d, "data");
    mkdirSync(data, { recursive: true });
    seed(data, Date.now() - 60 * MIN);
    const s = new HostScheduler({ dataDir: data, env: {}, engine: "", handleSignals: false, log: () => {} });
    assert.equal(s.mode, "shadow");
    assert.deepEqual((await s.tick()).ran.map((x) => x.status), ["shadow"]);
    assert.deepEqual(notes(data), []);
    s.stop();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
