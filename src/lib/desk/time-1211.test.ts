import assert from "node:assert/strict";
import test from "node:test";
import { notifyUnsupportedText, stampET } from "./time.ts";

test("1.2.11 fix 6: stamps carry an ET label in America/New_York", () => {
  assert.equal(stampET("2026-12-04T17:05:09Z"), "12/4/2026, 12:05:09 PM ET");
  assert.equal(stampET("2026-07-04T17:05:09Z"), "7/4/2026, 1:05:09 PM ET");
});

test("1.3.0: the web build has no NuzeHub.app wording", () => {
  assert.doesNotMatch(notifyUnsupportedText(), /NuzeHub\.app/);
});
