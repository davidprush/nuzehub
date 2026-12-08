import { test } from "node:test";
import assert from "node:assert/strict";
import { xLinkKicker } from "./x.ts";

// 1.2.7 item 9: never claim "linked" without a handle (synthetic handles only).
test("item 9: empty or missing handle reads Not linked", () => {
  assert.equal(xLinkKicker(null), "Not linked");
  assert.equal(xLinkKicker(undefined), "Not linked");
  assert.equal(xLinkKicker({ handle: "" }), "Not linked");
  assert.equal(xLinkKicker({ handle: "   " }), "Not linked");
  assert.equal(xLinkKicker({ handle: "not a handle!" }), "Not linked");
});

test("item 9: a stored handle reads Linked with the handle", () => {
  assert.equal(xLinkKicker({ handle: "synthetic_desk" }), "Linked on this desk \u00b7 @synthetic_desk");
  assert.equal(xLinkKicker({ handle: "@synthetic_desk" }), "Linked on this desk \u00b7 @synthetic_desk");
});
