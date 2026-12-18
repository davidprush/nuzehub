/** Stage B6: schedule-config.ts — validation (typed errors), normalisation, default off, row mapping, summaries and the
 * run preview (interval / clock / window, overnight windows, DST, other zones). Pure: no files. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAYS, SCHEDULE_LIMITS, ScheduleError, checkDays, checkScope, checkTarget, checkTimezone, defaultSchedule, describeSchedule, fromRowCols, inWindow,
  normalizeDraft, previewRuns, scheduleFromRow, toRowCols, zonedToUtc, localLabel, type ScheduleErrorCode,
} from "./schedule-config.ts";

const NY = "America/New_York";
const code = (fn: () => unknown, want: ScheduleErrorCode, field?: string) => {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof ScheduleError, "a ScheduleError, got " + String(e));
    assert.equal(e.code, want, e.message);
    if (field !== undefined) assert.equal(e.field, field);
    return true;
  });
};
const norm = (d: unknown) => normalizeDraft(d, { defaultTimezone: NY });

test("default is OFF: no row, and a draft without enabled, both come out off", () => {
  const d = defaultSchedule("channel", "UC_x");
  assert.equal(d.enabled, false);
  assert.equal(d.effective, false);
  assert.equal(d.configured, false);
  assert.equal(d.nextRun, null);
  assert.match(d.summary, /^Off - not scheduled/);
  for (const draft of [{ kind: "interval", everyMinutes: 60 }, { kind: "clock", times: ["07:30"] }, { kind: "window", windowStart: "08:00", windowEnd: "22:00", everyMinutes: 60 }]) {
    assert.equal(norm(draft).enabled, false, JSON.stringify(draft));
  }
  assert.equal(normalizeDraft({ kind: "interval", everyMinutes: 60 }, { keepEnabled: true, defaultTimezone: NY }).enabled, true);
  assert.equal(normalizeDraft({ kind: "interval", everyMinutes: 60, enabled: false }, { keepEnabled: true, defaultTimezone: NY }).enabled, false);
  assert.equal(norm({ kind: "interval", everyMinutes: 60, enabled: true }).enabled, true);
});

test("scopes and targets: only channel / playlist; target ids required and checked", () => {
  assert.equal(checkScope("channel"), "channel");
  assert.equal(checkScope("playlist"), "playlist");
  for (const bad of ["global", "video", "", null, 1, "Channel"]) code(() => checkScope(bad), "bad-scope", "scope");
  for (const miss of [undefined, null, "", "   "]) code(() => checkTarget(miss), "missing-target", "key");
  for (const bad of [12, "has space", "x".repeat(129), "semi;colon", "slash/x", "quote'x"]) code(() => checkTarget(bad), "bad-target", "key");
  assert.equal(checkTarget("  UC_abc-123  "), "UC_abc-123");
  assert.equal(checkTarget("PLx.y@z:1"), "PLx.y@z:1");
});

test("interval: whole minutes from 15 min to 7 days", () => {
  const { minEveryMinutes: lo, maxEveryMinutes: hi } = SCHEDULE_LIMITS;
  assert.deepEqual([lo, hi], [15, 10080]);
  assert.deepEqual(norm({ kind: "interval", everyMinutes: 15 }).spec, { kind: "interval", everyMinutes: 15 });
  assert.deepEqual(norm({ kind: "interval", everyMinutes: 10080 }).spec, { kind: "interval", everyMinutes: 10080 });
  for (const bad of [14, 10081, 0, -60, 30.5, "60", null, NaN, Infinity]) code(() => norm({ kind: "interval", everyMinutes: bad }), "bad-interval", "everyMinutes");
  code(() => norm({ kind: "interval" }), "bad-interval");
});

test("clock: HH:MM times (normalised, sorted, de-duplicated), days by name or number, empty days rejected", () => {
  const n = norm({ kind: "clock", times: ["18:00", "7:30", "07:30"], days: ["Friday", 1, "wed", "MON"] });
  assert.deepEqual(n.spec, { kind: "clock", times: ["07:30", "18:00"], days: ["mon", "wed", "fri"] });
  assert.deepEqual(norm({ kind: "clock", times: ["00:00"] }).spec, { kind: "clock", times: ["00:00"], days: [...DAYS] });
  assert.deepEqual(checkDays([0, 6]), ["sat", "sun"]);
  for (const bad of ["24:00", "7:5", "07:60", "7", "", "ab:cd", "-1:00", 730, null]) code(() => norm({ kind: "clock", times: [bad] }), "bad-time", "times");
  code(() => norm({ kind: "clock", times: [] }), "bad-time");
  code(() => norm({ kind: "clock" }), "bad-time");
  code(() => norm({ kind: "clock", times: Array.from({ length: 13 }, (_, i) => String(i).padStart(2, "0") + ":00") }), "bad-time");
  for (const bad of [[], ["funday"], [7], [-1], [1.5], "mon"]) code(() => norm({ kind: "clock", times: ["07:00"], days: bad }), "bad-days", "days");
});

test("window: start/end required and different, overnight allowed, exactly one of everyMinutes / times, times inside the window", () => {
  const day = norm({ kind: "window", windowStart: "8:00", windowEnd: "22:00", everyMinutes: 120 });
  assert.deepEqual(day.spec, { kind: "window", windowStart: "08:00", windowEnd: "22:00", days: [...DAYS], everyMinutes: 120, times: null });
  const night = norm({ kind: "window", windowStart: "22:00", windowEnd: "06:00", times: ["23:30", "05:00"], days: ["sat"] });
  assert.deepEqual(night.spec, { kind: "window", windowStart: "22:00", windowEnd: "06:00", days: ["sat"], everyMinutes: null, times: ["05:00", "23:30"] });
  code(() => norm({ kind: "window", windowStart: "08:00", windowEnd: "08:00", everyMinutes: 60 }), "bad-window", "windowEnd");
  code(() => norm({ kind: "window", windowEnd: "22:00", everyMinutes: 60 }), "bad-window");
  code(() => norm({ kind: "window", windowStart: "25:00", windowEnd: "22:00", everyMinutes: 60 }), "bad-time", "windowStart");
  code(() => norm({ kind: "window", windowStart: "08:00", windowEnd: "22:00" }), "conflicting-fields");
  code(() => norm({ kind: "window", windowStart: "08:00", windowEnd: "22:00", everyMinutes: 60, times: ["09:00"] }), "conflicting-fields");
  code(() => norm({ kind: "window", windowStart: "08:00", windowEnd: "22:00", times: ["22:00"] }), "clock-outside-window", "times");
  code(() => norm({ kind: "window", windowStart: "08:00", windowEnd: "22:00", times: ["07:59"] }), "clock-outside-window");
  code(() => norm({ kind: "window", windowStart: "22:00", windowEnd: "06:00", times: ["12:00"] }), "clock-outside-window");
  code(() => norm({ kind: "window", windowStart: "08:00", windowEnd: "22:00", everyMinutes: 5 }), "bad-interval");
  assert.ok(inWindow("08:00", "08:00", "22:00") && !inWindow("22:00", "08:00", "22:00") && inWindow("23:59", "22:00", "06:00") && inWindow("00:00", "22:00", "06:00") && !inWindow("06:00", "22:00", "06:00"));
});

test("kind, fields, enabled and time zone are checked; the zone is canonical and defaults to the given one", () => {
  for (const bad of [undefined, "cron", "once", "", 1]) code(() => norm({ kind: bad, everyMinutes: 60 }), "bad-kind", "kind");
  code(() => norm({ kind: "interval", everyMinutes: 60, times: ["07:00"] }), "conflicting-fields", "times");
  code(() => norm({ kind: "interval", everyMinutes: 60, days: ["mon"] }), "conflicting-fields", "days");
  code(() => norm({ kind: "clock", times: ["07:00"], everyMinutes: 60 }), "conflicting-fields", "everyMinutes");
  code(() => norm({ kind: "clock", times: ["07:00"], windowStart: "08:00" }), "conflicting-fields", "windowStart");
  code(() => norm({ kind: "interval", everyMinutes: 60, cron: "* * * * *" }), "unknown-field", "cron");
  code(() => norm({ kind: "interval", everyMinutes: 60, enabled: "yes" }), "bad-enabled", "enabled");
  code(() => norm({ kind: "interval", everyMinutes: 60, enabled: 1 }), "bad-enabled");
  for (const bad of [null, [], "x", 3]) code(() => norm(bad), "bad-draft");
  for (const bad of ["Mars/Olympus", "", "Not/AZone", 5]) code(() => norm({ kind: "interval", everyMinutes: 60, timezone: bad }), "bad-timezone", "timezone");
  assert.equal(checkTimezone("america/new_york"), NY);
  assert.equal(norm({ kind: "interval", everyMinutes: 60 }).timezone, NY);
  assert.equal(normalizeDraft({ kind: "interval", everyMinutes: 60 }, { defaultTimezone: "UTC" }).timezone, "UTC");
  assert.equal(norm({ kind: "interval", everyMinutes: 60, timezone: "Europe/London" }).timezone, "Europe/London");
});

const SAMPLES = [
  { kind: "interval", everyMinutes: 15 },
  { kind: "interval", everyMinutes: 360, enabled: true, timezone: "UTC" },
  { kind: "clock", times: ["07:30", "18:00"] },
  { kind: "clock", times: ["06:00"], days: ["sat", "sun"], enabled: true },
  { kind: "window", windowStart: "08:00", windowEnd: "22:00", everyMinutes: 120 },
  { kind: "window", windowStart: "22:00", windowEnd: "06:00", everyMinutes: 45, days: ["mon", "tue", "wed", "thu", "fri"], enabled: true },
  { kind: "window", windowStart: "22:00", windowEnd: "06:00", times: ["23:00", "05:30"], timezone: "Asia/Tokyo" },
] as const;

test("row mapping: every kind round-trips through the schema-4 columns exactly", () => {
  for (const s of SAMPLES) {
    const n = norm(s);
    const cols = toRowCols(n);
    const back = fromRowCols({ ...cols });
    assert.ok(back.ok, JSON.stringify(s));
    assert.deepEqual(back.value, n, JSON.stringify(s));
    assert.deepEqual(toRowCols(back.value), cols);
  }
  assert.deepEqual(toRowCols(norm(SAMPLES[2])), { enabled: 0, interval_s: null, cron: "07:30,18:00", window_start: null, window_end: null, days: "mon,tue,wed,thu,fri,sat,sun", timezone: NY });
  assert.deepEqual(toRowCols(norm(SAMPLES[5])), { enabled: 1, interval_s: 2700, cron: null, window_start: "22:00", window_end: "06:00", days: "mon,tue,wed,thu,fri", timezone: NY });
});

test("damaged rows (hand edits, B5 raw defaults) are reported and treated as off, never guessed", () => {
  const base = { scope: "channel", key: "UC_d", enabled: 1, interval_s: 3600, cron: null, window_start: null, window_end: null, days: null, timezone: NY, next_run: null, last_run: null, last_result: null, updated: "2026-12-12T12:00:00Z" };
  assert.equal(scheduleFromRow(base).effective, true);
  const bad: Array<Record<string, unknown>> = [
    { interval_s: 300 }, { interval_s: 90 }, { enabled: 2 }, { timezone: null }, { timezone: "Nowhere/Zone" }, { interval_s: null },
    { cron: "7:30am", interval_s: null, days: "mon" }, { cron: "07:30", days: "mon" }, { days: "mon" }, { window_start: "08:00", window_end: "08:00" },
    { window_start: "08:00", window_end: null }, { window_start: "08:00", window_end: "22:00", interval_s: null, cron: null },
  ];
  for (const b of bad) {
    const s = scheduleFromRow({ ...base, ...b });
    assert.equal(s.effective, false, JSON.stringify(b));
    assert.ok(s.issue, JSON.stringify(b));
    assert.equal(s.spec, null);
    assert.match(s.summary, /^Off - damaged/);
  }
  const b5Raw = scheduleFromRow({ ...base, interval_s: null, timezone: null });
  assert.equal(b5Raw.enabled, true);
  assert.equal(b5Raw.effective, false, "a bare row the B5 store made (enabled defaults to 1, no schedule) is off");
});

test("summaries read plainly", () => {
  const s = SAMPLES.map((x) => describeSchedule(norm(x)));
  assert.deepEqual(s, [
    "Off - every 15 min",
    "On - every 6 h",
    "Off - daily at 07:30, 18:00 (America/New_York)",
    "On - Sat-Sun at 06:00 (America/New_York)",
    "Off - every 2 h within 08:00-22:00, every day (America/New_York)",
    "On - every 45 min within 22:00-06:00 overnight, Mon-Fri (America/New_York)",
    "Off - at 05:30, 23:00 within 22:00-06:00 overnight, every day (Asia/Tokyo)",
  ]);
  assert.equal(describeSchedule(norm({ kind: "interval", everyMinutes: 90 })), "Off - every 1 h 30 min");
  assert.equal(describeSchedule(norm({ kind: "interval", everyMinutes: 2880 })), "Off - every 2 days");
  assert.equal(describeSchedule(norm({ kind: "clock", times: ["09:00"], days: ["mon", "thu"] })), "Off - Mon, Thu at 09:00 (America/New_York)");
});

const at = (iso: string) => Date.parse(iso);
const local = (n: ReturnType<typeof norm>, from: string, count = 4, last: number | null = null) => previewRuns(n, at(from), count, last).map((p) => localLabel(at(p), n.timezone));

test("preview: interval steps from the last run (or now), always strictly in the future", () => {
  const n = norm({ kind: "interval", everyMinutes: 360 });
  assert.deepEqual(previewRuns(n, at("2026-12-12T23:30:00Z"), 2), ["2026-12-13T05:30:00Z", "2026-12-13T11:30:00Z"]);
  assert.deepEqual(previewRuns(n, at("2026-12-12T23:30:00Z"), 1, at("2026-12-12T22:00:00Z")), ["2026-12-13T04:00:00Z"]);
  assert.deepEqual(previewRuns(n, at("2026-12-12T23:30:00Z"), 1, at("2026-12-10T00:00:00Z")), ["2026-12-13T00:00:00Z"]);
  assert.deepEqual(previewRuns(n, at("2026-12-13T00:00:00Z"), 1, at("2026-12-12T18:00:00Z")), ["2026-12-13T06:00:00Z"]);
});

test("preview: clock schedules on chosen days in the schedule's zone", () => {
  assert.deepEqual(local(norm({ kind: "clock", times: ["18:00", "07:30"] }), "2026-12-12T23:30:00Z"), ["2026-12-13 07:30 EST", "2026-12-13 18:00 EST", "2026-12-14 07:30 EST", "2026-12-14 18:00 EST"]);
  assert.deepEqual(local(norm({ kind: "clock", times: ["07:30"], days: ["mon", "wed", "fri"] }), "2026-12-12T23:30:00Z"), ["2026-12-14 07:30 EST", "2026-12-16 07:30 EST", "2026-12-18 07:30 EST", "2026-12-21 07:30 EST"]);
  assert.deepEqual(previewRuns(norm({ kind: "clock", times: ["09:00"], timezone: "UTC" }), at("2026-12-12T09:00:00Z"), 1), ["2026-12-13T09:00:00Z"], "a slot exactly now is not in the future");
  assert.deepEqual(previewRuns(norm({ kind: "clock", times: ["09:00"], timezone: "Asia/Tokyo" }), at("2026-12-12T23:30:00Z"), 1), ["2026-12-13T00:00:00Z"]);
  assert.deepEqual(previewRuns(norm({ kind: "clock", times: ["09:00"], timezone: "Asia/Kathmandu" }), at("2026-12-12T00:00:00Z"), 1), ["2026-12-12T03:15:00Z"]);
});

test("preview: windows run on a grid from the window opening, overnight windows belong to the day they open", () => {
  assert.deepEqual(local(norm({ kind: "window", windowStart: "08:00", windowEnd: "22:00", everyMinutes: 120 }), "2026-12-12T23:30:00Z"), ["2026-12-12 20:00 EST", "2026-12-13 08:00 EST", "2026-12-13 10:00 EST", "2026-12-13 12:00 EST"]);
  const night = norm({ kind: "window", windowStart: "22:00", windowEnd: "06:00", everyMinutes: 180, days: ["mon", "tue", "wed", "thu", "fri"] });
  assert.deepEqual(local(night, "2026-12-12T23:30:00Z"), ["2026-12-14 22:00 EST", "2026-12-15 01:00 EST", "2026-12-15 04:00 EST", "2026-12-15 22:00 EST"]);
  assert.deepEqual(local(night, "2026-12-12T06:30:00Z", 2), ["2026-12-12 04:00 EST", "2026-12-14 22:00 EST"], "Saturday 01:30 is still Friday's window");
  const times = norm({ kind: "window", windowStart: "22:00", windowEnd: "06:00", times: ["23:00", "05:30"], timezone: "UTC" });
  assert.deepEqual(previewRuns(times, at("2026-12-12T12:00:00Z"), 3), ["2026-12-12T23:00:00Z", "2026-12-13T05:30:00Z", "2026-12-13T23:00:00Z"]);
  const span = norm({ kind: "window", windowStart: "09:00", windowEnd: "10:00", everyMinutes: 240, timezone: "UTC" });
  assert.deepEqual(previewRuns(span, at("2026-12-12T12:00:00Z"), 2), ["2026-12-13T09:00:00Z", "2026-12-14T09:00:00Z"], "an interval longer than the window runs once at the opening");
});

test("preview: DST jumps (America/New_York) move a skipped time forward and use the first of a repeated time", () => {
  assert.equal(new Date(zonedToUtc({ y: 2027, mo: 3, d: 14, h: 2, mi: 30 }, NY)).toISOString(), "2027-03-14T07:30:00.000Z");
  assert.equal(new Date(zonedToUtc({ y: 2026, mo: 11, d: 1, h: 1, mi: 30 }, NY)).toISOString(), "2026-11-01T05:30:00.000Z");
  const c = norm({ kind: "clock", times: ["02:30"] });
  assert.deepEqual(local(c, "2027-03-13T12:00:00Z", 3), ["2027-03-14 03:30 EDT", "2027-03-15 02:30 EDT", "2027-03-16 02:30 EDT"]);
  const w = norm({ kind: "window", windowStart: "00:00", windowEnd: "04:00", everyMinutes: 60 });
  const fall = local(w, "2026-11-01T03:00:00Z", 5);
  assert.deepEqual(fall, ["2026-11-01 00:00 EDT", "2026-11-01 01:00 EDT", "2026-11-01 02:00 EST", "2026-11-01 03:00 EST", "2026-11-02 00:00 EST"]);
});

test("pure module: no I/O, no timers, nothing that runs", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./schedule-config.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/from\s+["']node:/.test(src));
  assert.ok(!/setTimeout|setInterval|process\.|fetch\(|require\(/.test(src));
});
