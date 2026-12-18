/** Stage B7: YTT's own due-check (interval, clock, window, overnight, DST, default-off, catch-up without bursts). MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeDraft, toRowCols, type ScheduleDraft } from "./schedule-config.ts";
import { evaluateAll, evaluateDue, earliestWaiting, missedSlots, MAX_MISSED_COUNT } from "./schedule-due.ts";

const NY = "America/New_York";
const row = (draft: ScheduleDraft, nextRun: string | null, extra: Record<string, unknown> = {}) => ({
  scope: "channel", key: "UC_alpha_0001", ...toRowCols(normalizeDraft({ timezone: NY, enabled: true, ...draft })), next_run: nextRun, last_run: null, last_result: null, updated: "2027-01-01T00:00:00Z", ...extra,
});
const at = (s: string) => Date.parse(s);

test("interval: due once when next_run has come; skipped slots only counted; next run stays on the grid after now", () => {
  const e = evaluateDue(row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T12:00:00Z"), at("2027-01-04T17:10:00Z"));
  assert.equal(e.verdict.state, "due");
  if (e.verdict.state !== "due") return;
  assert.deepEqual([e.verdict.slot, e.verdict.missed, e.verdict.nextRun], ["2027-01-04T12:00:00Z", 5, "2027-01-04T18:00:00Z"]);
  const w = evaluateDue(row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T18:00:00Z"), at("2027-01-04T17:10:00Z"));
  assert.deepEqual(w.verdict, { state: "waiting", nextRun: "2027-01-04T18:00:00Z", inMs: 50 * 60_000 });
  assert.equal(evaluateDue(row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T12:00:00Z"), at("2027-01-04T12:00:00Z")).verdict.state, "due", "exactly at next_run is due");
});

test("clock: three days asleep -> one run, 3 slots counted, next run the following morning", () => {
  const e = evaluateDue(row({ kind: "clock", times: ["07:30"] }, "2027-01-04T12:30:00Z"), at("2027-01-07T13:00:00Z"));
  assert.ok(e.verdict.state === "due");
  if (e.verdict.state === "due") assert.deepEqual([e.verdict.missed, e.verdict.nextRun], [3, "2027-01-08T12:30:00Z"]);
});

test("clock across DST: a skipped 02:30 moves to 03:30 EDT; a repeated 01:30 runs once (first occurrence) and not again", () => {
  const spring = evaluateDue(row({ kind: "clock", times: ["02:30"] }, "2027-03-13T07:30:00Z"), at("2027-03-13T07:31:00Z"));
  assert.ok(spring.verdict.state === "due");
  if (spring.verdict.state === "due") assert.equal(spring.verdict.nextRun, "2027-03-14T07:30:00Z");
  const fall1 = evaluateDue(row({ kind: "clock", times: ["01:30"] }, "2027-11-06T05:30:00Z"), at("2027-11-06T05:31:00Z"));
  assert.ok(fall1.verdict.state === "due");
  if (fall1.verdict.state === "due") assert.equal(fall1.verdict.nextRun, "2027-11-07T05:30:00Z", "first 01:30 (EDT)");
  const fall2 = evaluateDue(row({ kind: "clock", times: ["01:30"] }, "2027-11-07T05:30:00Z"), at("2027-11-07T06:31:00Z"));
  assert.ok(fall2.verdict.state === "due");
  if (fall2.verdict.state === "due") assert.deepEqual([fall2.verdict.missed, fall2.verdict.nextRun], [0, "2027-11-08T06:30:00Z"], "the repeated 01:30 EST is not a second slot");
});

test("window: an overnight window belongs to the day it opens (Friday 22:00-06:00 every 2 h)", () => {
  const e = evaluateDue(row({ kind: "window", windowStart: "22:00", windowEnd: "06:00", everyMinutes: 120, days: ["fri"] }, "2027-01-09T09:00:00Z"), at("2027-01-09T09:30:00Z"));
  assert.ok(e.verdict.state === "due");
  if (e.verdict.state === "due") assert.deepEqual([e.verdict.missed, e.verdict.nextRun], [0, "2027-01-16T03:00:00Z"]);
  const inside = evaluateDue(row({ kind: "window", windowStart: "22:00", windowEnd: "06:00", times: ["23:00", "05:30"], days: ["mon", "tue", "wed", "thu", "fri"] }, "2027-01-05T04:00:00Z"), at("2027-01-05T04:01:00Z"));
  assert.ok(inside.verdict.state === "due");
  if (inside.verdict.state === "due") assert.equal(inside.verdict.nextRun, "2027-01-05T10:30:00Z", "05:30 the next morning, inside the same overnight window");
});

test("default off: switched-off rows, damaged rows and bare B5 rows (SQL default enabled = 1) never run", () => {
  const off = row({ kind: "interval", everyMinutes: 60 }, null, { enabled: 0 });
  assert.deepEqual(evaluateDue(off, at("2027-01-04T12:00:00Z")).verdict, { state: "off", reason: "disabled" });
  const bare = { scope: "channel", key: "UC_raw_b5", enabled: 1, interval_s: null, cron: null, window_start: null, window_end: null, days: null, timezone: null, next_run: null, last_run: null, last_result: null, updated: "x" };
  assert.deepEqual(evaluateDue(bare, at("2027-01-04T12:00:00Z")).verdict, { state: "off", reason: "damaged" });
  assert.deepEqual(evaluateDue({ ...bare, interval_s: 120, timezone: "UTC", next_run: "2020-01-01T00:00:00Z" }, at("2027-01-04T12:00:00Z")).verdict, { state: "off", reason: "damaged" }, "2-minute interval is not a valid schedule");
  assert.deepEqual(evaluateDue({ ...row({ kind: "interval", everyMinutes: 60 }, "2020-01-01T00:00:00Z"), enabled: 2 }, at("2027-01-04T12:00:00Z")).verdict, { state: "off", reason: "damaged" });
});

test("unplanned: an on schedule with no next_run gets a slot planned and does not run at once", () => {
  const e = evaluateDue(row({ kind: "interval", everyMinutes: 30 }, null), at("2027-01-04T12:00:00Z"));
  assert.deepEqual(e.verdict, { state: "unplanned", nextRun: "2027-01-04T12:30:00Z" });
});

test("order and wake time: oldest slot first, then scope and key; other scopes ignored; earliest waiting time", () => {
  const rows = [
    { ...row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T11:00:00Z"), scope: "playlist", key: "PL_b" },
    { ...row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T10:00:00Z"), key: "UC_b" },
    { ...row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T13:00:00Z"), key: "UC_wait" },
    { ...row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T10:00:00Z"), key: "UC_a" },
    { ...row({ kind: "interval", everyMinutes: 60 }, "2027-01-04T09:00:00Z"), scope: "global", key: "" },
  ];
  const all = evaluateAll(rows, at("2027-01-04T12:00:00Z"));
  assert.deepEqual(all.map((e) => e.schedule.scope + ":" + e.schedule.key), ["channel:UC_a", "channel:UC_b", "playlist:PL_b", "channel:UC_wait"]);
  assert.equal(earliestWaiting(all), at("2027-01-04T13:00:00Z"));
  assert.equal(earliestWaiting([]), null);
});

test("missed-slot counting is bounded after a very long sleep", () => {
  const n = normalizeDraft({ kind: "interval", everyMinutes: 15, timezone: "UTC", enabled: true });
  assert.equal(missedSlots(n, 0, 1000 * 86_400_000), MAX_MISSED_COUNT);
  const c = normalizeDraft({ kind: "clock", times: ["06:00", "18:00"], timezone: NY, enabled: true });
  assert.equal(missedSlots(c, at("2027-01-04T11:00:00Z"), at("2027-01-05T23:30:00Z")), 3);
});
