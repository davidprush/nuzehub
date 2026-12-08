import assert from "node:assert/strict";
import test from "node:test";
import { weekCountText, weekStrip } from "./week-strip.ts";
import { dayKey } from "./time.ts";

const task = (id: string, due: string | null) => ({ id, title: id, notes: "", recurrence: "once" as const, doneOn: null, createdAt: "2026-12-01T00:00:00Z", due });

test("1.2.11 fix 8: the week strip shows a count or nothing, never a bare dot", () => {
  assert.equal(weekCountText(0), "");
  assert.equal(weekCountText(1), "1 item");
  assert.equal(weekCountText(3), "3 items");
  const now = new Date(2026, 11, 4, 9, 0, 0);
  const tomorrow = new Date(2026, 11, 5, 12);
  const strip = weekStrip([task("a", null), task("b", dayKey(tomorrow)), task("c", "2026-11-30")] as never, [{ start: new Date(2026, 11, 4, 15).toISOString() }], now);
  assert.equal(strip.length, 7);
  assert.equal(strip[0]!.text, "3 items");
  assert.equal(strip[1]!.text, "1 item");
  for (const d of strip.slice(2)) assert.equal(d.text, "");
  assert.ok(strip.every((d) => !/^\s*[·•]\s*$/.test(d.text)));
});
