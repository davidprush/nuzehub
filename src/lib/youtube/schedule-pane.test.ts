/** Stage B11 (YTT Stage 3): the YTT settings pane. Pane logic, config round trip through B6's schedule store, change one channel
 * and every other row stays identical, next time recomputed (and seen by B7's due-check), invalid values rejected, default off,
 * persistence across close/reopen, modular imports. Every test uses a private temp folder that it removes.
 * MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createNativeYouTubePort } from "./native-adapter.ts";
import { normalizeDraft, type YttSchedule } from "./schedule-config.ts";
import { readSchedulePane, saveScheduleRequest, writeSchedulePane } from "./schedule-host.ts";
import { checkEdit, checkRequest, draftFromEdit, editFromSchedule, nextLabel, paneSources, sameEdit, sourceId, toggleDay, PANE_DEFAULT_EVERY, type PaneEdit, type PaneSource } from "./schedule-pane.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURES = join(ROOT, "fixtures", "youtube-inbox");
const NY = "America/New_York";
const T0 = Date.parse("2026-12-13T19:00:00Z");
const N = "UCfixtureNorthlight0001", H = "UCfixtureHarbor0000002", Q = "UCfixtureQuiet00000003", F = "UCfixtureField00000004";
const DEEP = "PLfixtureDeepDive0001", SHORT = "PLfixtureShortTalks002";
const SOURCES: PaneSource[] = [
  { scope: "channel", key: N, title: "Northlight Science" }, { scope: "channel", key: H, title: "Harbor Notes" },
  { scope: "channel", key: Q, title: "Quiet Machines" }, { scope: "channel", key: F, title: "Field Recordings Weekly" },
  { scope: "playlist", key: DEEP, title: "Deep Dive Series" }, { scope: "playlist", key: SHORT, title: "Short Talks" },
];
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function scratch(tag: string) {
  const dir = mkdtempSync(join(tmpdir(), "b11-" + tag + "-"));
  const clock = { t: T0 };
  const opts = { dataDir: dir, now: () => clock.t, timezone: NY };
  return { dir, clock, opts, db: join(dir, "youtube", "state.sqlite"), done: () => rmSync(dir, { recursive: true, force: true }) };
}
function rows(dbPath: string): Record<string, Record<string, unknown>> {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const out: Record<string, Record<string, unknown>> = {};
    for (const r of db.prepare("SELECT * FROM schedules ORDER BY scope, key").all() as Array<Record<string, unknown>>) out[String(r.scope) + ":" + String(r.key)] = { ...r };
    return out;
  } finally {
    db.close();
  }
}
function rowOf(data: ReturnType<typeof readSchedulePane>, scope: string, key: string): YttSchedule {
  const r = data.rows.find((x) => x.scope === scope && x.key === key);
  assert.ok(r, "row " + scope + ":" + key);
  return r.schedule;
}
const iv = (every: string, tz = NY): PaneEdit => ({ ...editFromSchedule(null, tz), every });

test("B11 pane: sources come from the YouTube port's snapshot (4 channels, then 2 playlists)", async () => {
  const port = createNativeYouTubePort({ dataDir: join(tmpdir(), "b11-unused-data"), setting: () => undefined, ytdlp: null, searchFile: join(tmpdir(), "b11-unused-searches.json"), fixtureDir: () => FIXTURES });
  const src = paneSources(await port.loadSnapshot());
  assert.deepEqual(src.map((s) => s.scope + ":" + s.key).sort(), SOURCES.map((s) => s.scope + ":" + s.key).sort());
  assert.deepEqual(src.map((s) => s.scope), ["channel", "channel", "channel", "channel", "playlist", "playlist"]);
  assert.equal(paneSources({ channels: [{ channel_id: N, title: "A" }, { channel_id: N, title: "dup" }, { channel_id: "bad id!", title: "x" }, { channel_id: H, removed: true }], playlists: [] }).length, 1);
});

test("B11 pane: default off - no database means every row is off and nothing is created", () => {
  const s = scratch("default");
  try {
    const data = readSchedulePane(SOURCES, s.opts);
    assert.equal(data.rows.length, 6);
    for (const r of data.rows) {
      assert.equal(r.schedule.configured, false);
      assert.equal(r.schedule.enabled, false);
      assert.equal(nextLabel(r.schedule), "—");
    }
    assert.equal(existsSync(s.db), false);
    assert.equal(existsSync(join(s.dir, "youtube")), false);
    const e = editFromSchedule(null, NY);
    assert.equal(e.kind, "interval");
    assert.equal(e.every, String(PANE_DEFAULT_EVERY));
  } finally { s.done(); }
});

test("B11 pane: saving values keeps a new schedule off (default off); switching on needs a schedule", () => {
  const s = scratch("off");
  try {
    let r = writeSchedulePane(SOURCES, { op: "save", scope: "channel", key: N, draft: draftFromEdit(iv("120")) }, s.opts);
    assert.equal(r.ok, true, r.message);
    const n = rowOf(r.data, "channel", N);
    assert.equal(n.configured, true);
    assert.equal(n.enabled, false);
    assert.equal(n.nextRun, null);
    assert.equal(nextLabel(n), "—");
    r = writeSchedulePane(SOURCES, { op: "enable", scope: "channel", key: H, enabled: true }, s.opts);
    assert.equal(r.ok, false);
    assert.match(r.message, /no schedule yet/);
    assert.equal(rowOf(r.data, "channel", H).configured, false);
    assert.throws(() => checkRequest({ op: "save", scope: "channel", key: N, draft: { kind: "interval", everyMinutes: 60, enabled: true } }), /op "enable"/);
  } finally { s.done(); }
});

test("B11 pane: change one channel's interval - its schedule and next time change, nothing else", () => {
  const s = scratch("one");
  try {
    for (const src of SOURCES) assert.equal(writeSchedulePane(SOURCES, { op: "enable", scope: src.scope, key: src.key, enabled: true, draft: draftFromEdit(iv("360")) }, s.opts).ok, true);
    s.clock.t = T0 + 5 * 60_000;
    writeSchedulePane(SOURCES, { op: "enable", scope: "channel", key: Q, enabled: false }, s.opts);
    const before = rows(s.db);
    const otherTables = (() => { const db = new DatabaseSync(s.db, { readOnly: true }); try { return JSON.stringify(db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all()) + JSON.stringify(db.prepare("SELECT * FROM channels").all()) + JSON.stringify(db.prepare("SELECT * FROM playlists").all()); } finally { db.close(); } })();
    s.clock.t = T0 + 30 * 60_000;
    const r = writeSchedulePane(SOURCES, { op: "save", scope: "channel", key: N, draft: draftFromEdit(iv("60")) }, s.opts);
    assert.equal(r.ok, true, r.message);
    const after = rows(s.db);
    assert.deepEqual(Object.keys(after), Object.keys(before));
    for (const id of Object.keys(before)) if (id !== "channel:" + N) assert.deepEqual(after[id], before[id], id + " must be untouched");
    assert.equal(after["channel:" + N].interval_s, 3600);
    assert.equal(before["channel:" + N].interval_s, 21600);
    assert.equal(before["channel:" + N].next_run, new Date(T0 + 360 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z"));
    assert.equal(after["channel:" + N].next_run, new Date(T0 + 90 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z"));
    assert.equal(after["channel:" + N].enabled, 1);
    assert.equal(nextLabel(rowOf(r.data, "channel", N)), "2026-12-13 15:30 EST");
    const db = new DatabaseSync(s.db, { readOnly: true });
    try { assert.equal(JSON.stringify(db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all()) + JSON.stringify(db.prepare("SELECT * FROM channels").all()) + JSON.stringify(db.prepare("SELECT * FROM playlists").all()), otherTables); } finally { db.close(); }
  } finally { s.done(); }
});

test("B11 pane: next time recomputed for every mode and seen by the B7 due-check", () => {
  const s = scratch("next");
  try {
    const clockEdit: PaneEdit = { ...editFromSchedule(null, NY), kind: "clock", times: "07:30, 18:00", days: ["mon", "tue", "wed", "thu", "fri"] };
    let r = writeSchedulePane(SOURCES, { op: "enable", scope: "channel", key: H, enabled: true, draft: draftFromEdit(clockEdit) }, s.opts);
    assert.equal(r.ok, true, r.message);
    assert.equal(nextLabel(rowOf(r.data, "channel", H)), "2026-12-14 07:30 EST");
    const win: PaneEdit = { ...editFromSchedule(null, NY), kind: "window", windowStart: "22:00", windowEnd: "06:00", windowBy: "every", every: "90", days: [...toggleDay(["sun"], "sat")] };
    r = writeSchedulePane(SOURCES, { op: "enable", scope: "playlist", key: DEEP, enabled: true, draft: draftFromEdit(win) }, s.opts);
    assert.equal(r.ok, true, r.message);
    assert.equal(nextLabel(rowOf(r.data, "playlist", DEEP)), "2026-12-13 22:00 EST");
    r = writeSchedulePane(SOURCES, { op: "save", scope: "channel", key: H, draft: draftFromEdit({ ...clockEdit, times: "16:15" }) }, s.opts);
    assert.equal(nextLabel(rowOf(r.data, "channel", H)), "2026-12-14 16:15 EST");
    assert.equal(rows(s.db)["channel:" + H].next_run, "2026-12-14T21:15:00Z", "the next_run the B7 due-check reads");
    r = writeSchedulePane(SOURCES, { op: "enable", scope: "channel", key: H, enabled: false }, s.opts);
    assert.equal(rowOf(r.data, "channel", H).nextRun, null);
    assert.equal(nextLabel(rowOf(r.data, "channel", H)), "—");
  } finally { s.done(); }
});

test("B11 pane: invalid values are rejected and nothing is written", () => {
  const bad: Array<[string, PaneEdit]> = [
    ["interval too short", iv("10")], ["interval not a number", iv("abc")], ["interval too long", iv("20000")], ["interval fraction", iv("30.5")],
    ["clock bad time", { ...editFromSchedule(null, NY), kind: "clock", times: "25:00" }],
    ["clock no days", { ...editFromSchedule(null, NY), kind: "clock", times: "07:30", days: [] }],
    ["clock no times", { ...editFromSchedule(null, NY), kind: "clock", times: " " }],
    ["window start = end", { ...editFromSchedule(null, NY), kind: "window", windowStart: "08:00", windowEnd: "08:00" }],
    ["window time outside", { ...editFromSchedule(null, NY), kind: "window", windowBy: "times", times: "23:00" }],
    ["bad time zone", { ...editFromSchedule(null, NY), kind: "clock", times: "07:30", timezone: "Mars/Olympus" }],
  ];
  const s = scratch("bad");
  try {
    writeSchedulePane(SOURCES, { op: "enable", scope: "channel", key: N, enabled: true, draft: draftFromEdit(iv("360")) }, s.opts);
    const before = rows(s.db);
    for (const [name, e] of bad) {
      const c = checkEdit(e, NY);
      assert.equal(c.ok, false, name);
      const r = writeSchedulePane(SOURCES, { op: "save", scope: "channel", key: N, draft: draftFromEdit(e) }, s.opts);
      assert.equal(r.ok, false, name);
      assert.ok(r.message.length > 0, name);
    }
    assert.equal(writeSchedulePane(SOURCES, { op: "save", scope: "channel", key: "UCnotFollowed000000001", draft: draftFromEdit(iv("60")) }, s.opts).ok, false);
    assert.deepEqual(rows(s.db), before);
    for (const raw of [null, [], { op: "drop", scope: "channel", key: N }, { op: "save", scope: "video", key: N, draft: {} }, { op: "save", scope: "channel", key: "", draft: {} }, { op: "enable", scope: "channel", key: N, enabled: "yes" }, { op: "save", scope: "channel", key: N }]) {
      assert.throws(() => checkRequest(raw), JSON.stringify(raw));
      assert.equal(saveScheduleRequest(SOURCES, raw, s.opts).ok, false, JSON.stringify(raw));
    }
    assert.deepEqual(rows(s.db), before);
  } finally { s.done(); }
});

test("B11 pane: config round trip for every mode (edit -> B6 draft -> store -> edit) and persistence across reopen", () => {
  const s = scratch("trip");
  try {
    const edits: Array<[PaneSource, PaneEdit]> = [
      [SOURCES[0], iv("45")],
      [SOURCES[1], { ...editFromSchedule(null, NY), kind: "clock", times: "18:00, 07:30", days: ["sat", "sun"], timezone: "Europe/London" }],
      [SOURCES[4], { ...editFromSchedule(null, NY), kind: "window", windowStart: "08:00", windowEnd: "22:00", windowBy: "times", times: "09:00, 21:15", days: ["mon"] }],
      [SOURCES[5], { ...editFromSchedule(null, NY), kind: "window", windowStart: "08:00", windowEnd: "20:00", windowBy: "every", every: "120" }],
    ];
    for (const [src, e] of edits) assert.equal(writeSchedulePane(SOURCES, { op: "save", scope: src.scope, key: src.key, draft: draftFromEdit(e) }, s.opts).ok, true);
    const again = readSchedulePane(SOURCES, s.opts);
    for (const [src, e] of edits) {
      const sch = rowOf(again, src.scope, src.key);
      assert.equal(sch.enabled, false);
      const back = editFromSchedule(sch, NY);
      assert.equal(sameEdit(back, { ...e, times: e.kind === "interval" ? back.times : back.times }), true, src.key);
      assert.deepEqual(normalizeDraft(draftFromEdit(back), { defaultTimezone: NY }), normalizeDraft(draftFromEdit(e), { defaultTimezone: NY }));
    }
    assert.equal(rowOf(again, "channel", Q).configured, false);
    assert.equal(sourceId("channel", N), "channel:" + N);
  } finally { s.done(); }
});

test("B11 pane: modular - talks only to the host/port, never to AUT or the brain; adds no styles", () => {
  for (const f of ["src/components/desk/ytt-schedules.tsx", "src/lib/youtube/schedule-pane.ts", "src/lib/youtube/schedule-host.ts"]) {
    const src = stripComments(read(f));
    assert.doesNotMatch(src, /automate|brain-adapter|child_process|desk\/automate/i, f);
  }
  const ui = stripComments(read("src/components/desk/ytt-schedules.tsx"));
  assert.doesNotMatch(ui, /@\/lib\/host|node:|style=\{|#[0-9a-fA-F]{3,8}\b/);
  assert.match(ui, /from "@\/lib\/youtube\/client"/);
  assert.doesNotMatch(stripComments(read("src/lib/youtube/schedule-pane.ts")), /from "node:/);
});
