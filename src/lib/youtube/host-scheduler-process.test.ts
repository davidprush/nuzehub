/** Stage B7: the host scheduler as a real separate process: browser closed, clean SIGTERM / SIGINT stop, SIGKILL mid-run recovery,
 * restart without re-running a slot. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { YoutubeStateStore } from "./state-store.ts";
import { YttScheduleStore } from "./schedule-store.ts";
import { HostScheduler } from "./host-scheduler.ts";

const ROOT = new URL("../../../", import.meta.url).pathname;
const CHILD = new URL("../../../fixtures/youtube-scheduler/child.ts", import.meta.url).pathname;
const T0 = Date.parse("2027-01-04T12:00:00Z");
const MIN = 60_000;

function seed(data: string, at: number, everyMinutes = 15): string {
  const path = join(data, "youtube", "state.sqlite");
  const st = new YoutubeStateStore({ path, now: () => at });
  st.upsertChannel("UC_alpha_0001", { title: "Alpha" });
  new YttScheduleStore(st, { now: () => at, defaultTimezone: "America/New_York" }).save("channel", "UC_alpha_0001", { kind: "interval", everyMinutes, enabled: true });
  st.close();
  return path;
}
function q(path: string, sql: string): Array<Record<string, unknown>> {
  const url = pathToFileURL(path);
  if (!existsSync(path + "-wal")) url.searchParams.set("immutable", "1");
  const db = new DatabaseSync(url, { readOnly: true });
  try {
    return (db.prepare(sql).all() as Array<Record<string, unknown>>).map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}
function run(args: string[]): { child: ChildProcess; out: string[]; waitFor: (re: RegExp, ms?: number) => Promise<void>; exited: Promise<{ code: number | null; signal: string | null }> } {
  const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", CHILD, ...args], { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TZ: "America/New_York" } });
  const out: string[] = [];
  let buf = "";
  const waiters: Array<{ re: RegExp; done: () => void }> = [];
  child.stdout?.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      out.push(line);
      for (const w of [...waiters]) if (w.re.test(line)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.done();
      }
    }
  });
  child.stderr?.on("data", (d: Buffer) => out.push("ERR " + d.toString().trim()));
  const exited = new Promise<{ code: number | null; signal: string | null }>((r) => child.on("exit", (code, signal) => r({ code, signal })));
  const waitFor = (re: RegExp, ms = 20_000) =>
    new Promise<void>((resolve, reject) => {
      if (out.some((l) => re.test(l))) return resolve();
      const t = setTimeout(() => reject(new Error("timed out waiting for " + re + "; output: " + out.join(" | "))), ms);
      waiters.push({ re, done: () => (clearTimeout(t), resolve()) });
    });
  return { child, out, waitFor, exited };
}

test("browser closed: the B7 plugin in a separate server process runs a due schedule, stops on SIGTERM cleanly, restarts without re-running the slot", async () => {
  const d = mkdtempSync(join(tmpdir(), "b7-proc-"));
  try {
    const data = join(d, "data");
    mkdirSync(data);
    const path = seed(data, Date.now() - 20 * MIN);
    const a = run(["plugin", ROOT, data, "200"]);
    await a.waitFor(/-> shadow; no notes written/);
    a.child.kill("SIGTERM");
    const ea = await a.exited;
    assert.equal(ea.code, 0, a.out.join(" | "));
    assert.ok(a.out.some((l) => /YTT scheduler: stopped/.test(l)));
    assert.deepEqual(readdirSync(join(data, "youtube")).sort(), ["state.sqlite"], "closed cleanly: no -wal / -shm left");
    const runs = q(path, "SELECT status, dry_run, notes_written FROM runs");
    assert.deepEqual(runs, [{ status: "shadow", dry_run: 1, notes_written: 0 }]);
    const b = run(["plugin", ROOT, data, "200"]);
    await b.waitFor(/YTT scheduler: shadow mode/);
    await new Promise((r) => setTimeout(r, 1200));
    b.child.kill("SIGTERM");
    await b.exited;
    assert.equal(q(path, "SELECT COUNT(*) AS n FROM runs")[0].n, 1, "restart did not run the same slot again");
    const c = run(["plugin", ROOT, data, "200"]);
    await c.waitFor(/YTT scheduler: shadow mode/);
    c.child.kill("SIGINT");
    const ec = await c.exited;
    assert.equal(ec.signal, "SIGINT", "SIGINT keeps its default action after the scheduler stopped");
    assert.ok(c.out.some((l) => /YTT scheduler: stopped/.test(l)));
    assert.equal(q(path, "PRAGMA integrity_check")[0].integrity_check, "ok");
    assert.deepEqual(readdirSync(data).sort(), ["youtube"]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("SIGKILL in the middle of a run (x3): SQLite stays consistent; the next start marks the run interrupted and never re-runs its slot", async () => {
  const d = mkdtempSync(join(tmpdir(), "b7-kill-"));
  try {
    const data = join(d, "data");
    mkdirSync(data);
    const path = seed(data, T0);
    for (let i = 0; i < 3; i++) {
      const now = T0 + (16 + 15 * i) * MIN;
      const k = run(["block", data, String(now)]);
      await k.waitFor(/^claimed$/);
      k.child.kill("SIGKILL");
      const e = await k.exited;
      assert.equal(e.signal, "SIGKILL");
      assert.equal(q(path, "PRAGMA integrity_check")[0].integrity_check, "ok");
      assert.equal(q(path, "SELECT COUNT(*) AS n FROM runs WHERE status = 'running'")[0].n, 1, "the killed run is left as running");
      const s = new HostScheduler({ dataDir: data, env: {}, now: () => now, handleSignals: false, log: () => undefined });
      const r = await s.tick();
      assert.deepEqual([r.recovered, r.ran.length], [1, 0], "recovered, and its slot is not run again");
      const last = JSON.parse(String(q(path, "SELECT last_result FROM schedules")[0].last_result));
      assert.equal(last.status, "interrupted");
      assert.equal(q(path, "SELECT next_run FROM schedules")[0].next_run, new Date(T0 + (30 + 15 * i) * MIN).toISOString().replace(".000", ""));
    }
    assert.deepEqual(q(path, "SELECT status, COUNT(*) AS n FROM runs GROUP BY status"), [{ status: "interrupted", n: 3 }]);
    assert.deepEqual(readdirSync(join(data, "youtube")).filter((n) => !n.startsWith("state.sqlite")), [], "no half-written files of any kind");
    assert.equal(existsSync(join(data, "youtube", "transcripts")), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("SIGTERM during a run with no other handler: the scheduler marks the run interrupted itself, then the signal ends the process", async () => {
  const d = mkdtempSync(join(tmpdir(), "b7-term-"));
  try {
    const data = join(d, "data");
    mkdirSync(data);
    const path = seed(data, T0);
    const k = run(["block", data, String(T0 + 16 * MIN)]);
    await k.waitFor(/^claimed$/);
    k.child.kill("SIGTERM");
    const e = await k.exited;
    assert.equal(e.signal, "SIGTERM");
    assert.deepEqual(q(path, "SELECT status FROM runs"), [{ status: "interrupted" }]);
    assert.equal(q(path, "PRAGMA integrity_check")[0].integrity_check, "ok");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
