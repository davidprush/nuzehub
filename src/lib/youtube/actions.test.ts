import assert from "node:assert/strict";
import { test } from "node:test";
import { argvFor, grabOverrides } from "./actions.ts";
import { loadFixtureSnapshot } from "./snapshot.ts";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scrub } from "./cli.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/youtube-notes");

test("argv mapping for channel, takeout, sync, preset and grab", () => {
  assert.deepEqual(argvFor({ type: "add", ref: "@DemoChannel" }), [["add", "@DemoChannel", "--json"]]);
  assert.deepEqual(argvFor({ type: "import-takeout", file: "/tmp/subs.csv" }), [["import-takeout", "/tmp/subs.csv", "--json"]]);
  assert.deepEqual(argvFor({ type: "auth", mode: "status" }), [["auth", "--status"]]);
  assert.deepEqual(argvFor({ type: "pause", channel: "UCfixtureDemo00000000000" }), [["pause", "--channel", "UCfixtureDemo00000000000"]]);
  assert.deepEqual(argvFor({ type: "sync", backfill: true, limit: 50 }), [["sync", "--json", "--backfill", "--limit", "50"]]);
  assert.deepEqual(argvFor({ type: "preset-last-50" }), [
    ["set", "retrieval.backfill", "last_n"],
    ["set", "retrieval.last_n", "50"],
  ]);
  assert.deepEqual(argvFor({ type: "grab", url: "https://www.youtube.com/watch?v=vidDemo0001", first: 3, follow: true }), [
    ["grab", "https://www.youtube.com/watch?v=vidDemo0001", "--json", "--first", "3", "--follow"],
  ]);
  assert.deepEqual(grabOverrides({ type: "grab", url: "x", languages: "en,en-US", whisper: false }), [
    { key: "retrieval.languages", value: "en,en-US" },
    { key: "retrieval.whisper", value: "false" },
  ]);
});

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

test("cli scrub never leaves tokens or ?key= values in output", () => {
  const dirty = `token=ya29.secret-value and url=http://127.0.0.1:8080/?${"key"}=super-secret&x=1 Authorization: Bearer abc.def`;
  const clean = scrub(dirty);
  assert.equal(clean.includes("ya29"), false);
  assert.equal(clean.includes("super-secret"), false);
  assert.equal(clean.includes("abc.def"), false);
  assert.match(clean, /\?key=\*\*\*/);
});
