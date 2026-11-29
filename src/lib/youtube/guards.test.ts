import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTION_CSRF, ACTION_LOCKED, ACTION_LOOPBACK_ONLY, assertYoutubeAction, assertYoutubeRead } from "./guards.ts";

test("reads require an open session only", () => {
  assert.doesNotThrow(() => assertYoutubeRead({ open: true, sameOrigin: false, requestIp: "8.8.8.8" }));
  assert.throws(() => assertYoutubeRead({ open: false, sameOrigin: true, requestIp: "127.0.0.1" }), (err: Error) => err.message === ACTION_LOCKED);
});

test("actions require same-origin CSRF, an open session, and a loopback socket", () => {
  const ok = { open: true, sameOrigin: true, requestIp: "127.0.0.1" };
  assert.doesNotThrow(() => assertYoutubeAction(ok));
  assert.doesNotThrow(() => assertYoutubeAction({ ...ok, requestIp: "::1" }));
  assert.throws(() => assertYoutubeAction({ ...ok, sameOrigin: false }), (err: Error) => err.message === ACTION_CSRF);
  assert.throws(() => assertYoutubeAction({ ...ok, open: false }), (err: Error) => err.message === ACTION_LOCKED);
  assert.throws(() => assertYoutubeAction({ ...ok, requestIp: "192.0.2.10" }), (err: Error) => err.message === ACTION_LOOPBACK_ONLY);
});
