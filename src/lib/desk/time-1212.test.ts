import assert from "node:assert/strict";
import test from "node:test";
import { clockET } from "./time.ts";

test("1.2.12 fix 4: the Alerts ribbon time is 24 hour America/New_York with an ET label", () => {
  assert.equal(clockET("2026-12-04T20:47:09Z"), "15:47 ET");
  assert.equal(clockET("2026-07-04T17:05:09Z"), "13:05 ET");
  assert.equal(clockET("2026-12-05T05:00:00Z"), "00:00 ET");
  assert.equal(clockET("not a date"), "");
});
