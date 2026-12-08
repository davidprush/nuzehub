import assert from "node:assert/strict";
import test from "node:test";
import { DENSITY_STEPS, pickDensity } from "./sitrep-density.ts";

test("1.2.12 fix 2: the first step that fits wins, and the steps only ever give up more", () => {
  assert.equal(pickDensity(() => true), 0);
  assert.equal(pickDensity((_, i) => i >= 3), 3);
  assert.equal(pickDensity(() => false), DENSITY_STEPS.length - 1);
  const keys = ["noSource", "noHazardTop", "inlineStats", "tight", "noGreeting", "noHazards"] as const;
  for (let i = 1; i < DENSITY_STEPS.length; i++) for (const key of keys) assert.ok(!DENSITY_STEPS[i - 1]![key] || DENSITY_STEPS[i]![key], `${key} is dropped again at step ${i}`);
});
