// Stage B1: YouTube port contract and injection. MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getYouTubePort, isYouTubePort, registerDefaultYouTubePort, setYouTubePort, YOUTUBE_PORT_METHODS, type YouTubePort } from "./port.ts";
import { createNativeYouTubePort } from "./native-adapter.ts";
import { emptySnapshot } from "./snapshot-core.ts";

const mock = (id: string): YouTubePort => ({
  id,
  loadSnapshot: async () => emptySnapshot("mock " + id),
  loadTranscript: async () => null,
  runAction: async (a) => ({ ok: true, message: "mock " + a.type, snapshot: emptySnapshot("mock") }),
  loadSavedSearches: () => [],
  saveSavedSearches: (s) => s,
});

test("no port registered: getYouTubePort says so", () => {
  assert.throws(() => getYouTubePort(), /No YouTube port is registered/);
});

test("the contract lists exactly the five YTT operations", () => {
  assert.deepEqual([...YOUTUBE_PORT_METHODS], ["loadSnapshot", "loadTranscript", "runAction", "loadSavedSearches", "saveSavedSearches"]);
});

test("the native adapter satisfies the port contract (Stage B14: the only adapter)", () => {
  const dir = mkdtempSync(join(tmpdir(), "yt-port-"));
  try {
    const p = createNativeYouTubePort({ dataDir: join(dir, "data"), setting: () => undefined, ytdlp: null, searchFile: join(dir, "s.json"), fixtureDir: () => null });
    assert.equal(isYouTubePort(p), true);
    assert.equal(p.id, "native");
    for (const m of YOUTUBE_PORT_METHODS) assert.equal(typeof p[m], "function", m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the default is made once, on first use; an injected port wins; null goes back to the default", async () => {
  let made = 0;
  registerDefaultYouTubePort(() => { made++; return mock("default"); });
  assert.equal(made, 0);
  const a = getYouTubePort(); const b = getYouTubePort();
  assert.equal(a, b); assert.equal(made, 1); assert.equal(a.id, "default");
  setYouTubePort(mock("injected"));
  assert.equal(getYouTubePort().id, "injected");
  assert.equal((await getYouTubePort().runAction({ type: "sync" })).message, "mock sync");
  setYouTubePort(null);
  assert.equal(getYouTubePort().id, "default"); assert.equal(made, 1);
});

test("setYouTubePort refuses something that is not a port", () => {
  assert.throws(() => setYouTubePort({ id: "x" } as unknown as YouTubePort), /Not a YouTube port/);
  assert.equal(isYouTubePort(null), false);
  assert.equal(isYouTubePort({ ...mock("m"), runAction: 1 }), false);
});
