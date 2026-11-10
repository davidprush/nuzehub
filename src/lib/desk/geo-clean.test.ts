import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanGeometry, isUsableRing } from "./geo-clean.ts";

const sliver = [[130.78, 42.21], [130.78, 42.21], [130.78, 42.21], [130.78, 42.21]];
const square = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];

test("isUsableRing", () => {
  assert.equal(isUsableRing(sliver), false);
  assert.equal(isUsableRing(square), true);
  assert.equal(isUsableRing([[0, 0], [1, 1]]), false);
});

test("cleanGeometry drops zero-area MultiPolygon parts (world-atlas North Korea)", () => {
  const out = cleanGeometry({ type: "MultiPolygon", coordinates: [[sliver], [square]] });
  assert.deepEqual(out, { type: "MultiPolygon", coordinates: [[square]] });
  assert.equal(cleanGeometry({ type: "MultiPolygon", coordinates: [[sliver]] }), null);
  assert.equal(cleanGeometry({ type: "Polygon", coordinates: [sliver] }), null);
  assert.deepEqual(cleanGeometry({ type: "Polygon", coordinates: [square] }), { type: "Polygon", coordinates: [square] });
});
