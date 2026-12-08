import assert from "node:assert/strict";
import test from "node:test";
import { DENSITY_STEPS, pickDensity } from "./sitrep-density.ts";

test("1.2.13 fix 4: step 1 only tightens, so the button may cost it without losing anything", () => {
  const one = DENSITY_STEPS[1]!;
  assert.equal(one.tight, true);
  assert.equal(one.noSource || one.noHazardTop || one.inlineStats || one.noGreeting || one.noHazards, false);
});

test("1.2.13 fix 4: the hazard line outlives the source lines, the stat tiles and the greeting", () => {
  const first = (key: keyof (typeof DENSITY_STEPS)[number]) => DENSITY_STEPS.findIndex((step) => step[key]);
  assert.ok(first("noHazardTop") > first("noSource"));
  assert.ok(first("noHazardTop") > first("inlineStats"));
  assert.ok(first("noHazardTop") > first("noGreeting"));
  assert.ok(first("noHazards") > first("noHazardTop"));
});

test("1.2.13 fix 4: a fit that holds at step 1 is taken before any step that drops something", () => {
  assert.equal(pickDensity((_, i) => i >= 1), 1);
  assert.equal(pickDensity((step) => !step.noSource), 0);
});
