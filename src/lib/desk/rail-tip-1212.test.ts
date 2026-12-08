import assert from "node:assert/strict";
import test from "node:test";
import { tipPlace } from "./rail-tip.ts";

const tip = { top: 500, bottom: 524, left: 58, right: 128 };
const layers = { top: 340, bottom: 760, left: 68, right: 372 };
const overlap = (a: typeof tip, b: typeof tip) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

test("1.2.12 fix 3: a tooltip over the Layers rows moves right, clear of the whole panel", () => {
  const { dx, dy } = tipPlace(tip, [layers], 1280, 800);
  assert.ok(dx > 0);
  const box = { top: tip.top + dy, bottom: tip.bottom + dy, left: tip.left + dx, right: tip.right + dx };
  assert.ok(!overlap(box, layers), JSON.stringify(box));
});

test("1.2.12 fix 3: a clear spot stays where it is", () => {
  assert.deepEqual(tipPlace(tip, [{ top: 10, bottom: 40, left: 68, right: 372 }], 1280, 800), { dx: 0, dy: 0 });
});

test("1.2.12 fix 3: a panel in the way on the right is cleared vertically", () => {
  const alerts = { top: 490, bottom: 530, left: 380, right: 900 };
  const { dx, dy } = tipPlace(tip, [layers, alerts], 1280, 800);
  const box = { top: tip.top + dy, bottom: tip.bottom + dy, left: tip.left + dx, right: tip.right + dx };
  assert.ok(!overlap(box, layers) && !overlap(box, alerts), JSON.stringify(box));
});

test("1.2.12 fix 3: with no room on the right it falls back to the vertical shift", () => {
  const { dx } = tipPlace(tip, [{ ...layers, right: 1250 }], 1280, 800);
  assert.equal(dx, 0);
});
