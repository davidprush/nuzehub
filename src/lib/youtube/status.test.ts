// MIT License. Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
// 1.2.16 regression: Second Brain's `last_run` is an object (a runs-table row). NuzeHub 1.2.15 rendered it as a React child
// ("Objects are not valid as a React child (found: object with keys {id, kind, dry_run, started, finished, channels,
// found, queued, errors})"). These tests pin the normalizers that now stand at the API boundary, for records in the old
// shape (a timestamp string), the new shape (the row), and shapes nobody has seen yet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeRun, normalizeStatus, runCountParts, runCounts, runKindLabel, runSummary, runWhen, safeNumber, safeText } from "./status.ts";
import { normalizeSnapshot, snapshotFromNotes } from "./snapshot-core.ts";
import type { TranscriptItem } from "./types.ts";

/** The exact record from the AirHub crash: `SELECT * FROM runs ORDER BY id DESC LIMIT 1` as Second Brain sends it. */
const ROW = { id: 7, kind: "sync", dry_run: 1, started: "2026-12-05T21:14:03Z", finished: "2026-12-05T21:14:41Z", channels: 12, found: 38, queued: 5, errors: 1 };
const KEYS = "id,kind,dry_run,started,finished,channels,found,queued,errors";

/** Every leaf of a value is a primitive (what JSX can draw): no object may sit where a component prints text. */
function assertPlainLeaves(value: unknown, path = "$"): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return;
  if (Array.isArray(value)) return value.forEach((v, i) => assertPlainLeaves(v, `${path}[${i}]`));
  assert.equal(typeof value, "object", `${path} is not plain`);
  for (const [k, v] of Object.entries(value as object)) assertPlainLeaves(v, `${path}.${k}`);
}

test("the crash record has exactly the keys named in the error", () => {
  assert.equal(Object.keys(ROW).join(","), KEYS);
});

test("normalizeRun: the new shape (runs-table row) becomes plain typed fields", () => {
  const run = normalizeRun(ROW);
  assert.deepEqual(run, { id: 7, kind: "sync", dry_run: true, started: "2026-12-05T21:14:03Z", finished: "2026-12-05T21:14:41Z", channels: 12, found: 38, queued: 5, errors: 1 });
});

test("normalizeRun: the old shape (a timestamp string) is kept as the finish time", () => {
  const run = normalizeRun("2026-12-05T21:14:41Z");
  assert.equal(run?.finished, "2026-12-05T21:14:41Z");
  assert.equal(run?.dry_run, false);
  assert.equal(run?.channels, null);
  assert.equal(runCounts(run!), "");
});

test("normalizeRun: unfinished, empty and unknown values never throw and never return an object field", () => {
  assert.equal(normalizeRun(null), null);
  assert.equal(normalizeRun(undefined), null);
  assert.equal(normalizeRun(""), null);
  assert.equal(normalizeRun("   "), null);
  assert.equal(normalizeRun(42), null);
  assert.equal(normalizeRun([ROW]), null);
  assert.equal(normalizeRun({}), null);
  const unfinished = normalizeRun({ ...ROW, finished: null, dry_run: 0 });
  assert.equal(unfinished?.finished, null);
  assert.equal(unfinished?.dry_run, false);
  const garbage = normalizeRun({ id: { x: 1 }, kind: [1, 2], dry_run: "maybe", started: { y: 2 }, finished: null, channels: "12", found: { n: 3 }, queued: null, errors: [] });
  assert.deepEqual(garbage, { id: null, kind: "", dry_run: false, started: null, finished: null, channels: 12, found: null, queued: null, errors: null });
  assertPlainLeaves(garbage);
});

test("safeText and safeNumber never return an object", () => {
  assert.equal(safeText({ a: 1 }), "");
  assert.equal(safeText(["a"]), "");
  assert.equal(safeText(null), "");
  assert.equal(safeText(Number.NaN), "");
  assert.equal(safeText(3), "3");
  assert.equal(safeText("x"), "x");
  assert.equal(safeNumber("4"), 4);
  assert.equal(safeNumber(""), null);
  assert.equal(safeNumber({}), null);
  assert.equal(safeNumber(Number.POSITIVE_INFINITY), null);
});

test("readable summary: kind, dry-run, finish time in ET and the counts", () => {
  const run = normalizeRun(ROW)!;
  assert.equal(runKindLabel(run), "Sync");
  assert.equal(runCounts(run), "12 channels · 38 found · 5 queued · 1 error");
  assert.deepEqual(runCountParts(run).map((p) => [p.key, p.warn]), [["channels", false], ["found", false], ["queued", false], ["errors", true]]);
  assert.equal(runWhen("2026-12-05T21:14:41Z"), "Dec 5, 4:14 PM ET");
  assert.equal(runWhen("not a date"), "not a date");
  assert.equal(runSummary(run), "Sync (dry run), finished Dec 5, 4:14 PM ET: 12 channels · 38 found · 5 queued · 1 error");
  assert.equal(runKindLabel({ ...run, kind: "" }), "Run");
  assert.equal(runKindLabel({ ...run, kind: "grab-one_off" }), "Grab one off");
  assert.equal(runCounts({ ...run, channels: 1, errors: 0 }), "1 channel · 38 found · 5 queued · 0 errors");
  assert.equal(runCountParts({ ...run, errors: 0 }).find((p) => p.key === "errors")?.warn, false);
  assert.equal(runSummary({ ...run, finished: null }), "Sync (dry run), started Dec 5, 4:14 PM ET, not finished: 12 channels · 38 found · 5 queued · 1 error");
});

test("normalizeStatus: the full status the CLI sends (new shape) has plain leaves and a RunRecord", () => {
  const status = normalizeStatus({
    schema: "sb-youtube-status/1", channels_watched: 12, playlists_followed: 2, queue_depth: 5, notes_written: 130,
    by_status: { done: 130, pending: 5, weird: { n: 1 } }, last_run: ROW, oauth_connected: false, paused: false, whisper: false,
    fetchers: { "yt-dlp": { last_ok: "2026-12-05T21:14:41Z", last_error_class: { kind: "timeout" }, failures: "2", cooling_down: 0 } },
    asr: { enabled: false }, health: { status: "ok" }, backoff: { until: "later" },
  });
  assert.equal(status.channels, 12);
  assert.equal(status.playlists, 2);
  assert.equal(status.last_run?.found, 38);
  assert.deepEqual(status.by_status, { done: 130, pending: 5 });
  assert.equal(status.fetchers?.["yt-dlp"]?.last_error_class, null);
  assert.equal(status.fetchers?.["yt-dlp"]?.failures, 2);
  assert.equal(status.backoff, null);
  assert.equal("asr" in status, false, "unknown nested objects are dropped");
  assertPlainLeaves(status);
});

test("normalizeStatus: old shape (string last_run), no last_run, and junk all normalize", () => {
  assert.equal(normalizeStatus({ last_run: "2026-12-05T21:14:41Z" }).last_run?.finished, "2026-12-05T21:14:41Z");
  assert.equal(normalizeStatus({ last_run: null }).last_run, null);
  assert.equal(normalizeStatus({}).last_run, null);
  for (const junk of [null, undefined, "x", 5, [1], true]) {
    const status = normalizeStatus(junk);
    assert.equal(status.last_run, null);
    assert.equal(status.queue_depth, 0);
    assertPlainLeaves(status);
  }
});

const ITEM: TranscriptItem = {
  item_id: "y1", platform: "youtube", video_id: "abc", title: "A talk", channel: "Chan", channel_id: "UC1", watch_url: "https://example.invalid/w",
  status: "done", origin: "subscribed", segments: [],
};

test("snapshotFromNotes: a run record in extra.status (as the host passes it) is normalized", () => {
  const snap = snapshotFromNotes([ITEM], { status: { last_run: ROW } as never });
  assert.equal(snap.status.last_run?.kind, "sync");
  assert.equal(snap.status.last_run?.dry_run, true);
  assert.equal(snap.status.notes_written, 1, "computed counts stay when the CLI does not send them");
  assertPlainLeaves(snap.status);
  assert.equal(snapshotFromNotes([ITEM], { status: { last_run: "2026-12-05T21:14:41Z" } as never }).status.last_run?.finished, "2026-12-05T21:14:41Z");
  assert.equal(snapshotFromNotes([ITEM]).status.last_run, null);
});

test("normalizeSnapshot: a snapshot persisted or served in the new shape, the old shape or with junk", () => {
  const base = snapshotFromNotes([ITEM]);
  // new shape, as it travels through JSON (the server function answer, or a persisted copy)
  const fresh = normalizeSnapshot(JSON.parse(JSON.stringify({ ...base, status: { ...base.status, last_run: ROW } })));
  assert.equal(fresh.status.last_run?.queued, 5);
  assertPlainLeaves(fresh);
  // old shape
  const old = normalizeSnapshot(JSON.parse(JSON.stringify({ ...base, status: { ...base.status, last_run: "2026-12-05T21:14:41Z" } })));
  assert.equal(old.status.last_run?.finished, "2026-12-05T21:14:41Z");
  // junk in every list and field
  const junk = normalizeSnapshot({
    status: { last_run: { id: { a: 1 } }, queue_depth: { n: 1 } },
    channels: [null, 3, { channel_id: { x: 1 } }, { channel_id: "UC1", title: { t: 1 }, sources: ["manual", { s: 1 }], platform: { p: 1 } }],
    playlists: "nope",
    items: [{ video_id: "v1", title: { t: 1 }, channel: [1], segments: [{ text: { z: 1 }, anchor: 5 }, "x"] }, { title: "no id" }, 7],
    settings: [{ key: "a.b", group: "cfg", type: "str", value: "x", default: "x", per_channel: false }, { key: { k: 1 } }],
    available: "yes",
    message: { m: 1 },
  });
  assert.equal(junk.status.last_run, null);
  assert.equal(junk.status.queue_depth, 0);
  assert.deepEqual(junk.channels.map((c) => [c.channel_id, c.title, c.sources.join("|"), c.platform]), [["UC1", "", "manual", "youtube"]]);
  assert.deepEqual(junk.playlists, []);
  assert.equal(junk.items.length, 1);
  assert.equal(junk.items[0]!.title, "");
  assert.equal(junk.items[0]!.item_id, "v1");
  assert.equal(junk.items[0]!.segments[0]!.text, "");
  assert.equal(junk.items[0]!.segments[0]!.anchor, "5");
  assert.equal(junk.settings.length, 1);
  assert.equal(junk.available, false);
  assert.equal(junk.message, undefined);
  assertPlainLeaves({ ...junk, settings: undefined });
  // not a snapshot at all
  for (const bad of [null, undefined, "x", 3, [1]]) {
    const snap = normalizeSnapshot(bad);
    assert.equal(snap.available, false);
    assert.deepEqual(snap.items, []);
  }
});
