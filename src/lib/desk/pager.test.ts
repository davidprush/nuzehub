import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPage, needsPager, pageCount, pageLabel, pageOfIndex, pageSlice } from "./pager.ts";

test("pageCount", () => {
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(10), 1);
  assert.equal(pageCount(11), 2);
  assert.equal(pageCount(30), 3);
  assert.equal(pageCount(31), 4);
  assert.equal(pageCount(5, 2), 3);
});

test("clampPage keeps the page inside the list after removals", () => {
  assert.equal(clampPage(2, 30), 2);
  assert.equal(clampPage(2, 20), 1);
  assert.equal(clampPage(5, 0), 0);
  assert.equal(clampPage(-3, 25), 0);
  assert.equal(clampPage(Number.NaN, 25), 0);
});

test("pageOfIndex finds the page of a newly added item", () => {
  assert.equal(pageOfIndex(0), 0);
  assert.equal(pageOfIndex(9), 0);
  assert.equal(pageOfIndex(10), 1);
  assert.equal(pageOfIndex(20), 2);
});

test("pageSlice", () => {
  const items = Array.from({ length: 23 }, (_, i) => i);
  assert.deepEqual(pageSlice(items, 0), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(pageSlice(items, 2), [20, 21, 22]);
  assert.deepEqual(pageSlice(items, 9), [20, 21, 22]);
});

test("pager visibility and label", () => {
  assert.equal(needsPager(10), false);
  assert.equal(needsPager(11), true);
  assert.equal(pageLabel(0, 23), "1 / 3");
  assert.equal(pageLabel(7, 23), "3 / 3");
});
