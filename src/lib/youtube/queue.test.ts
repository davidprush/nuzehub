import assert from "node:assert/strict";
import { test } from "node:test";
import { backoffText, etTime, pausedMessage, syncMessage, type Cooldown } from "./queue.ts";

// Stage B14: the brain JSON parsing (videoRows, cooldownFrom) is gone; the texts are checked from a Cooldown directly.
const NOW = Date.parse("2026-12-10T14:40:00Z"); // 9:40 AM ET

test("fetchers cooling down with a next try: Backoff and RUN NOW give the ET time", () => {
  const c: Cooldown = { cooling: true, until: new Date(NOW + 12 * 60_000).toISOString(), why: "fetchers" };
  assert.equal(etTime(c.until as string, NOW), "9:52 AM ET");
  assert.equal(backoffText(c, NOW), "until 9:52 AM ET");
  assert.equal(pausedMessage(c, NOW), "Paused by YouTube — next try 9:52 AM ET. No pass was started, so no attempts were used.");
});

test("a whole-chain cool-down on another day reads as a date and a time", () => {
  const c: Cooldown = { cooling: true, until: "2026-12-11T15:00:00.000Z", why: "chain" };
  assert.equal(backoffText(c, NOW), "until Dec 11, 10:00 AM ET");
});

test("no cool-down: Backoff keeps its dash", () => {
  assert.equal(backoffText({ cooling: false, until: null, why: null }, NOW), null);
});

test("cooling with no readable time", () => {
  const c: Cooldown = { cooling: true, until: null, why: "fetchers" };
  assert.equal(backoffText(c, NOW), "cooling down");
  assert.match(pausedMessage(c, NOW), /^Paused by YouTube — the transcript fetchers are cooling down\./);
});

test("sync report -> plain result", () => {
  assert.equal(syncMessage({ found: 15, queued: 0, errors: 0, transcripts: { written: 3, retry: 12, errors: 1 } }), "Synced: 15 found, 0 queued, 3 fetched, 1 error, 12 waiting to retry");
  assert.equal(syncMessage({ found: 2, queued: 2, errors: 0, transcripts: { written: 2, retry: 0, errors: 0 } }), "Synced: 2 found, 2 queued, 2 fetched, 0 errors");
  assert.equal(syncMessage({ paused: true, errors: 0 }), "Paused (retrieval paused in Second Brain): nothing was polled.");
  assert.equal(syncMessage(undefined), null);
});
