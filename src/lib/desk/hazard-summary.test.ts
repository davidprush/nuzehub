import { test } from "node:test";
import assert from "node:assert/strict";
import { hazardSummary } from "./hazard-summary.ts";

// 1.2.7: the Sitrep hazards line names its window so 24h and 7d counts are not mistaken for a disagreement.
test("hazards line names its window", () => {
  assert.equal(hazardSummary(55, 2, "7d"), "55 M5+ (7d) \u00b7 2 storms");
  assert.equal(hazardSummary(8, 1, "24h"), "8 M5+ (24h) \u00b7 1 storm");
  assert.notEqual(hazardSummary(8, 0, "24h"), hazardSummary(8, 0, "7d"));
});
