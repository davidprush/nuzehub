import assert from "node:assert/strict";
import { test } from "node:test";
import { loadFixtureSnapshot } from "./snapshot.ts";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/youtube-notes");

test("fixture snapshot loads three synthetic notes and default last-50 / whisper-off settings", () => {
  const snap = loadFixtureSnapshot(FIXTURES);
  assert.equal(snap.available, true);
  assert.equal(snap.items.length, 3);
  assert.ok(snap.channels.some((ch) => ch.channel_id === "UCfixtureDemo00000000000" && ch.sources.includes("manual")));
  assert.ok(snap.channels.some((ch) => ch.sources.includes("one-off")));
  const lastN = snap.settings.find((row) => row.key === "retrieval.last_n");
  const whisper = snap.settings.find((row) => row.key === "retrieval.whisper");
  assert.equal(lastN?.value, 50);
  assert.equal(whisper?.value, false);
  assert.equal(whisper?.group, "aut");
});
