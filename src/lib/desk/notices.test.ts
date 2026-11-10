import { test } from "node:test";
import assert from "node:assert/strict";
import { liveNotices, pruneDeskNotices, readClearedAt } from "./notices.ts";

const n = (id: string, at: string) => ({ id, at, automationId: "r", title: "t", body: "b" });

test("liveNotices keeps everything without a watermark", () => {
  const list = [n("a", "2026-10-28T10:00:00.000Z")];
  assert.deepEqual(liveNotices(list, null), list);
  assert.deepEqual(liveNotices(undefined, null), []);
});

test("liveNotices drops notices at or before the clear, keeps newer ones", () => {
  const list = [n("new", "2026-10-28T12:00:01.000Z"), n("same", "2026-10-28T12:00:00.000Z"), n("old", "2026-10-28T09:00:00.000Z")];
  assert.deepEqual(liveNotices(list, "2026-10-28T12:00:00.000Z").map((x) => x.id), ["new"]);
});

test("pruneDeskNotices removes stale notices from a synced desk record", () => {
  const desk = { automationNoticesClearedAt: "2026-10-28T12:00:00.000Z", automationNotices: [n("old", "2026-10-28T11:00:00.000Z"), n("new", "2026-10-28T13:00:00.000Z")], other: 1 };
  const out = pruneDeskNotices(desk);
  assert.deepEqual((out.automationNotices as { id: string }[]).map((x) => x.id), ["new"]);
  assert.equal(out.other, 1);
  const untouched = { automationNotices: [n("x", "2026-01-01T00:00:00.000Z")] };
  assert.equal(pruneDeskNotices(untouched), untouched);
});

test("readClearedAt ignores junk", () => {
  assert.equal(readClearedAt(5), null);
  assert.equal(readClearedAt("nope"), null);
  assert.equal(readClearedAt("2026-10-28T12:00:00.000Z"), "2026-10-28T12:00:00.000Z");
});
