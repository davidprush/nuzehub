import assert from "node:assert/strict";
import test from "node:test";
import { tipShift } from "./rail-tip.ts";

const tip = { top: 500, bottom: 522, left: 58, right: 140 };

test("1.2.11 fix 13: a tooltip clear of every header stays put", () => {
  assert.equal(tipShift(tip, [{ top: 100, bottom: 126, left: 68, right: 372 }], 900), 0);
});

test("1.2.11 fix 13: a tooltip over the Layers header moves clear of it", () => {
  const head = { top: 505, bottom: 531, left: 68, right: 372 };
  const shift = tipShift(tip, [head], 900);
  assert.notEqual(shift, 0);
  const top = tip.top + shift;
  const bottom = tip.bottom + shift;
  assert.ok(bottom <= head.top || top >= head.bottom, `still overlaps: ${top}-${bottom}`);
});

test("1.2.11 fix 13: near the bottom edge it goes above the header", () => {
  const low = { top: 870, bottom: 892, left: 58, right: 140 };
  const head = { top: 872, bottom: 898, left: 68, right: 372 };
  const shift = tipShift(low, [head], 900);
  assert.ok(low.bottom + shift <= head.top);
});
