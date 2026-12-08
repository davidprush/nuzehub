import assert from "node:assert/strict";
import test from "node:test";
import { tipPlace } from "./rail-tip.ts";

// 1.2.13 fix 3: the rail tooltip is a chip over its own icon: left edge 4 px left of the 44 px button (button at x 6), at
// most 64 px wide, so it ends at x 66, before the HUD panels start at x 68.
const panels = [{ top: 100, bottom: 700, left: 68, right: 372 }];

test("1.2.13 fix 3: the chip over its icon needs no move (it ends before the panels begin)", () => {
  const chip = { top: 560, bottom: 582, left: 2, right: 66 };
  assert.deepEqual(tipPlace(chip, panels, 1280, 800), { dx: 0, dy: 0 });
});

test("1.2.13 fix 3: the old beside-the-icon spot (x 58) does reach the panels, so it is not used", () => {
  const beside = { top: 560, bottom: 582, left: 58, right: 130 };
  assert.notDeepEqual(tipPlace(beside, panels, 1280, 800), { dx: 0, dy: 0 });
});

test("1.2.13 fix 3: the longest label still fits the 64 px chip at its size", () => {
  // monospace advance 0.6 em + 0.02 em tracking, 8 px for labels over 8 letters, 3 px padding each side, 1 px borders
  const width = (label: string, size: number) => label.length * size * 0.62 + 8;
  const size = (label: string) => (label.length > 8 ? 8 : label.length > 7 ? 9 : 9.5);
  for (const label of ["Ops", "Hazards", "Points", "Brief", "News", "Markets", "Chat", "Day", "Ideas", "Brain", "Transcripts", "History", "Automate", "Settings"]) {
    assert.ok(width(label, size(label)) <= 64, `${label} ${width(label, size(label)).toFixed(1)} px`);
  }
});
