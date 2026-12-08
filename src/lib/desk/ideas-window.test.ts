import assert from "node:assert/strict";
import test from "node:test";
import { IDEA_AGES, withinAge } from "./ideas-window.ts";

const now = Date.parse("2026-12-04T12:00:00Z");
const day = 86_400_000;
const rows = [0, 2, 6, 8, 20, 40].map((d, i) => ({ id: String(i), createdAt: new Date(now - d * day).toISOString() }));

test("1.2.11 fix 7: Ideas default window is the last 7 days and counts the older ones", () => {
  assert.equal(IDEA_AGES[0]!.id, "7");
  const week = withinAge(rows, "7", now);
  assert.deepEqual(week.kept.map((r) => r.id), ["0", "1", "2"]);
  assert.equal(week.older, 3);
  assert.equal(withinAge(rows, "30", now).kept.length, 5);
  assert.equal(withinAge(rows, "all", now).kept.length, 6);
});
