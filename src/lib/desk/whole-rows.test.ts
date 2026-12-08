import { test } from "node:test";
import assert from "node:assert/strict";
import { rowsSpan, wholeRowCut } from "./whole-rows.ts";

const rows = (heights: number[]) => {
  let y = 0;
  return heights.map((h) => {
    const box = { top: y, bottom: y + h };
    y += h;
    return box;
  });
};

// 1.2.7 item 6.
test("item 6: a row cut by the viewport bottom is clipped whole", () => {
  const list = rows([56, 56, 56, 56, 56]);
  // Viewport 150px: rows 0-1 whole (112), row 2 cut at 150 -> clip 38px.
  assert.equal(wholeRowCut(list, 0, 150), 38);
  // Scrolled to a row boundary with an exact fit: nothing to clip.
  assert.equal(wholeRowCut(list, 56, 168), 0);
  // Mixed heights (one- and two-line titles).
  assert.equal(wholeRowCut(rows([40, 58, 40, 58]), 0, 120), 22);
});

test("item 6: never hides a row taller than the viewport, or an empty list", () => {
  assert.equal(wholeRowCut(rows([300]), 0, 150), 0);
  assert.equal(wholeRowCut([], 0, 150), 0);
  assert.equal(wholeRowCut(rows([56, 56]), 0, 0), 0);
  // Content shorter than the viewport.
  assert.equal(wholeRowCut(rows([56, 56]), 0, 400), 0);
});


test("1.2.11 fix 14: rowsSpan reserves room for three whole World Developments rows", () => {
  const rows = [
    { top: 0, bottom: 54 },
    { top: 60, bottom: 96 },
    { top: 102, bottom: 156.4 },
    { top: 162, bottom: 216 },
  ];
  assert.equal(rowsSpan(rows, 3), 157);
  assert.equal(rowsSpan(rows.slice(0, 2), 3), 96);
  assert.equal(rowsSpan([], 3), 0);
});
