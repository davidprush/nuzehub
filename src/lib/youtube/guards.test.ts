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

test("1.3.4: a trusted device (socket address on NUZEHUB_TRUSTED_IPS) may act; an untrusted keyed remote may not", () => {
  const base = { open: true, sameOrigin: true };
  assert.doesNotThrow(() => assertYoutubeAction({ ...base, requestIp: "192.0.2.105", trustedPeer: true }));
  assert.doesNotThrow(() => assertYoutubeAction({ ...base, requestIp: undefined, trustedPeer: true }));
  assert.throws(() => assertYoutubeAction({ ...base, requestIp: "192.0.2.50", trustedPeer: false }), (err: Error) => err.message === ACTION_LOOPBACK_ONLY);
  assert.throws(() => assertYoutubeAction({ ...base, requestIp: "192.0.2.50" }), (err: Error) => err.message === ACTION_LOOPBACK_ONLY);
  assert.throws(() => assertYoutubeAction({ ...base, requestIp: undefined }), (err: Error) => err.message === ACTION_LOOPBACK_ONLY);
  // truthy-but-not-true values never count
  assert.throws(() => assertYoutubeAction({ ...base, requestIp: "192.0.2.50", trustedPeer: "yes" as unknown as boolean }), (err: Error) => err.message === ACTION_LOOPBACK_ONLY);
});

test("1.3.4: a trusted device still needs same-origin and an open session", () => {
  const trusted = { requestIp: "192.0.2.105", trustedPeer: true };
  assert.throws(() => assertYoutubeAction({ ...trusted, open: true, sameOrigin: false }), (err: Error) => err.message === ACTION_CSRF);
  assert.throws(() => assertYoutubeAction({ ...trusted, open: false, sameOrigin: true }), (err: Error) => err.message === ACTION_LOCKED);
});
