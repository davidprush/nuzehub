/** Stage B6: schedule-check.ts + schedule-check-cli.ts — the read-only check: never creates, migrates or writes the database
 * (file bytes, mtime and folder listing unchanged; no -wal / -shm left), works on a closed database and alongside a live
 * writer, reports defaults (off), damaged rows, orphans and other scopes, and runs nothing. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { YoutubeStateStore } from "../../../fixtures/youtube-schedule/b5-gate.ts";
import { YttScheduleStore } from "./schedule-store.ts";
import { formatScheduleCheck, inspectSchedules, SCHEDULE_CHECK_SCHEMA } from "./schedule-check.ts";
import type { ScheduleDraft, ScheduleScope } from "./schedule-config.ts";

const FX = new URL("../../../fixtures/youtube-schedule/", import.meta.url);
const SEED = JSON.parse(readFileSync(new URL("seed.json", FX), "utf8")) as { timezone: string; now: string; channels: string[]; playlists: string[]; schedules: Array<[ScheduleScope, string, ScheduleDraft]> };
const CLI = new URL("./schedule-check-cli.ts", import.meta.url).pathname;
const NOW = Date.parse(SEED.now);
const scratch = (tag: string): string => mkdtempSync(join(tmpdir(), "b6-" + tag + "-"));

function seeded(dataDir: string) {
  const path = join(dataDir, "youtube", "state.sqlite");
  const st = new YoutubeStateStore({ path, now: () => NOW });
  const sch = new YttScheduleStore(st, { now: () => NOW, defaultTimezone: SEED.timezone });
  for (const c of SEED.channels) st.upsertChannel(c, { title: "Channel " + c });
  for (const p of SEED.playlists) st.upsertPlaylist(p, { title: "List " + p, follow: true, origin: "manual" });
  for (const [scope, key, draft] of SEED.schedules) sch.save(scope, key, draft);
  return { path, st, sch };
}
/** Folder listing + every file's bytes hash and mtime. */
function snap(dir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else out.push(p.slice(dir.length) + " " + s.size + " " + s.mtimeMs + " " + createHash("sha256").update(readFileSync(p)).digest("hex"));
    }
  };
  walk(dir);
  return out.join("\n");
}

test("no database yet: reports every channel and playlist off and creates nothing", () => {
  const d = scratch("none");
  try {
    const r = inspectSchedules({ dataDir: d, now: NOW });
    assert.deepEqual([r.schema, r.exists, r.runsNothing, r.openMode, r.entries.length], [SCHEDULE_CHECK_SCHEMA, false, true, null, 0]);
    assert.match(r.note, /every channel and playlist is off/);
    assert.deepEqual(readdirSync(d), [], "no youtube/ folder, no file");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("closed database: immutable read-only open; bytes, mtime and folder listing unchanged; full report", () => {
  const d = scratch("closed");
  try {
    const { st, path } = seeded(d);
    st.close();
    const before = snap(d);
    assert.ok(!before.includes("-wal") && !before.includes("-shm"), before);
    const r = inspectSchedules({ path, now: NOW });
    const r2 = inspectSchedules({ dataDir: d, now: NOW });
    assert.equal(snap(d), before, "the check changed nothing on disk");
    assert.deepEqual(r2, r, "deterministic, and dataDir resolves to the same file");
    assert.deepEqual([r.exists, r.stateSchema, r.openMode, r.runsNothing], [true, 4, "immutable", true]);
    assert.deepEqual(r.counts, { channels: 6, playlists: 4, configured: 7, enabled: 4, effective: 4, damaged: 0, orphans: 0, otherScopes: 0 });
    assert.equal(r.entries.length, 10);
    const by = (k: string) => r.entries.find((e) => e.scope + " " + e.key === k);
    const alpha = by("channel UC_alpha_0001");
    assert.deepEqual([alpha?.title, alpha?.effective, alpha?.summary, alpha?.preview], ["Channel UC_alpha_0001", true, "On - every 6 h", ["2026-12-12T23:00:00Z", "2026-12-13T05:00:00Z", "2026-12-13T11:00:00Z"]]);
    assert.deepEqual(alpha?.previewLocal, ["2026-12-12 18:00 EST", "2026-12-13 00:00 EST", "2026-12-13 06:00 EST"]);
    const delta = by("channel UC_delta_0004");
    assert.deepEqual([delta?.configured, delta?.enabled, delta?.effective, delta?.preview], [false, false, false, []]);
    assert.equal(by("playlist PL_three_0003")?.summary, "Off - not scheduled (default)");
    assert.equal(by("channel UC_bravo_0002")?.summary, "Off - Mon, Wed, Fri at 07:30, 18:00 (America/New_York)");
    for (const e of r.entries) assert.deepEqual([e.lastRun, e.lastResult], [null, null], "nothing has run");
    const text = formatScheduleCheck(r);
    assert.match(text, /read-only check; runs nothing/);
    assert.match(text, /channel UC_charlie_0003 \(Channel UC_charlie_0003\): On - every 2 h within 08:00-22:00, every day/);
    assert.match(text, /next \(preview\): 2026-12-12 18:00 EST/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("alongside a live writer: read-only open sees committed changes and does not block the writer", () => {
  const d = scratch("live");
  try {
    const { st, sch, path } = seeded(d);
    sch.setEnabled("channel", "UC_bravo_0002", true);
    const r = inspectSchedules({ path, now: NOW });
    assert.equal(r.openMode, "read-only");
    assert.equal(r.entries.find((e) => e.key === "UC_bravo_0002")?.effective, true);
    assert.doesNotThrow(() => sch.setEnabled("channel", "UC_bravo_0002", false));
    assert.equal(inspectSchedules({ path, now: NOW }).entries.find((e) => e.key === "UC_bravo_0002")?.effective, false);
    st.close();
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("reports damaged rows, orphans and other scopes; a schema-3 database shows everything off", () => {
  const d = scratch("odd");
  try {
    const { st, path } = seeded(d);
    st.upsertSchedule("global", "", { interval_s: 3600, timezone: "UTC" });
    st.upsertSchedule("channel", "UC_delta_0004", { interval_s: 120 });
    new YttScheduleStore(st, { requireKnownTarget: false, now: () => NOW, defaultTimezone: SEED.timezone }).save("playlist", "PL_gone_0404", { kind: "interval", everyMinutes: 60 });
    st.close();
    const r = inspectSchedules({ path, now: NOW });
    assert.deepEqual([r.counts.damaged, r.counts.orphans, r.counts.otherScopes, r.counts.configured], [1, 1, 1, 9]);
    const dmg = r.entries.find((e) => e.key === "UC_delta_0004");
    assert.deepEqual([dmg?.enabled, dmg?.effective, dmg?.preview], [true, false, []]);
    assert.match(String(dmg?.summary), /^Off - damaged/);
    assert.equal(r.entries.find((e) => e.key === "PL_gone_0404")?.known, false);
    assert.match(formatScheduleCheck(r), /PL_gone_0404 \[not followed\]/);
    const d3 = join(d, "v3");
    mkdirSync(d3);
    new YoutubeStateStore({ path: join(d3, "s.sqlite"), targetVersion: 3 }).close();
    const r3 = inspectSchedules({ path: join(d3, "s.sqlite"), now: NOW });
    assert.deepEqual([r3.stateSchema, r3.counts.configured, r3.entries.length], [3, 0, 0]);
    assert.match(r3.note, /schema 3/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

const cli = (args: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", CLI, ...args], { encoding: "utf8", timeout: 60_000 });

test("CLI: JSON and text reports, read-only (no change on disk), usage errors exit 2, no database exits 0", () => {
  const d = scratch("cli");
  try {
    const { st, path } = seeded(d);
    st.close();
    const before = snap(d);
    const j = cli(["--db", path, "--json", "--count", "2"]);
    assert.equal(j.status, 0, j.stderr);
    const rep = JSON.parse(j.stdout);
    assert.deepEqual([rep.schema, rep.runsNothing, rep.openMode, rep.counts.configured, rep.entries.length], [SCHEDULE_CHECK_SCHEMA, true, "immutable", 7, 10]);
    assert.ok(rep.entries.filter((e: { effective: boolean }) => e.effective).every((e: { preview: string[] }) => e.preview.length === 2));
    const t = cli(["--data", d]);
    assert.equal(t.status, 0, t.stderr);
    assert.match(t.stdout, /^YTT schedules \(read-only check; runs nothing\)/);
    assert.match(t.stdout, /playlist PL_one_0001 \(List PL_one_0001\): On - daily at 06:00 \(Europe\/London\)/);
    assert.equal(snap(d), before, "the CLI changed nothing on disk");
    assert.equal(cli(["--bogus"]).status, 2);
    assert.equal(cli(["--db"]).status, 2);
    const empty = scratch("cli-empty");
    const e = cli(["--data", empty]);
    assert.equal(e.status, 0);
    assert.match(e.stdout, /none yet/);
    assert.deepEqual(readdirSync(empty), []);
    rmSync(empty, { recursive: true, force: true });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
