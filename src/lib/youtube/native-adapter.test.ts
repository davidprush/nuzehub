/** Stage B9: native-adapter.ts (the YouTube port over NuzeHub's own engine): snapshot, transcript, every action, and not one
 * brain call. MIT, David P. Rush <davidprush@gmail.com> */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNativeYouTubePort, NOT_IN_NATIVE, parseSettingValue } from "./native-adapter.ts";
import { isYouTubePort } from "./port.ts";
import { syncMessage } from "./queue.ts";
import { existsSync as fbExists, mkdtempSync as fbMkdtemp, readFileSync as fbRead, rmSync as fbRm, writeFileSync as fbWrite } from "node:fs";
import { tmpdir as fbTmp } from "node:os";
import { join as fbJoin } from "node:path";
// Stage B14: cli.ts (and its setRunner) is gone, so a brain process could only come from PATH: a fake brain first on PATH logs every call.
const fakeBrain = (() => {
  const dir = fbMkdtemp(fbJoin(fbTmp(), "b14-fake-brain-"));
  const log = fbJoin(dir, "calls.log");
  const oldPath = process.env.PATH;
  return {
    install() {
      fbWrite(fbJoin(dir, "brain"), "#!/bin/sh\necho \"$*\" >> '" + log + "'\nexit 127\n", { mode: 0o755 });
      process.env.PATH = dir + ":" + (oldPath ?? "");
    },
    calls(): string[] {
      return fbExists(log) ? fbRead(log, "utf8").split("\n").filter(Boolean) : [];
    },
    remove() {
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
      fbRm(dir, { recursive: true, force: true });
    },
  };
})();
import { startFakeYoutube, ALPHA, type FakeYoutube } from "../../../fixtures/youtube-native/fake-youtube.ts";

let yt: FakeYoutube;
before(async () => {
  yt = await startFakeYoutube();
  // Any brain process would land here: the native port must never get to it.
  fakeBrain.install();
});
after(async () => {
  const brainCalls = fakeBrain.calls();
  fakeBrain.remove();
  await yt.close();
  assert.deepEqual(brainCalls, [], "zero brain calls in the whole file");
});
const scratch = () => mkdtempSync(join(tmpdir(), "b9-adapter-"));
function port(dir: string, extra: Record<string, string> = {}) {
  const env: Record<string, string> = { NUZEHUB_YT_TEST_ORIGIN: yt.origin, ...extra };
  return createNativeYouTubePort({ dataDir: join(dir, "data"), setting: (n) => env[n], ytdlp: null, cooldown: { minIntervalMs: 0, jitterMs: 0 }, searchFile: join(dir, "data", "youtube-searches.json"), fixtureDir: () => null });
}

test("a YouTube port with id native; empty folder: a clear empty state and no database is created by reading", async () => {
  const dir = scratch();
  try {
    const p = port(dir);
    assert.ok(isYouTubePort(p));
    assert.equal(p.id, "native");
    const s = await p.loadSnapshot();
    assert.equal(s.message, undefined, "no message block: the empty page is the same before and after the first action creates the store");
    assert.equal(s.available, true);
    assert.equal(s.items.length, 0);
    assert.equal(existsSync(join(dir, "data", "youtube", "state.sqlite")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("add -> RUN NOW -> snapshot with notes, channel, last run; transcript from the note and from the store", async () => {
  yt.hits.length = 0;
  const dir = scratch();
  try {
    const p = port(dir);
    const a = await p.runAction({ type: "add", ref: "https://www.youtube.com/channel/" + ALPHA });
    assert.deepEqual([a.ok, a.message], [true, "Added channel " + ALPHA + "."]);
    assert.equal((await p.runAction({ type: "add", ref: ALPHA })).message, "Channel " + ALPHA + " is already followed.");
    const r = await p.runAction({ type: "sync" });
    assert.deepEqual([r.ok, r.message], [true, "Synced: 4 found, 4 queued, 4 fetched, 0 errors"]);
    assert.equal(r.snapshot.items.length, 4);
    assert.ok(r.snapshot.items.every((i) => i.segments.length > 0 && i.channel === "Fixture Alpha"));
    assert.equal(r.snapshot.status.channels, 1);
    assert.ok(r.snapshot.channels.some((c) => c.channel_id === ALPHA));
    const t = await p.loadTranscript(r.snapshot.items[0].item_id);
    assert.ok(t && t.segments.length > 0);
    // A transcript whose note was removed still reads from the store.
    rmSync(join(dir, "data", "youtube", "transcripts"), { recursive: true, force: true });
    const t2 = await p.loadTranscript(r.snapshot.items[0].video_id);
    assert.ok(t2 && t2.segments.length > 0, "store lines");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pause / resume / retry / set / unset / preset / refresh / grab / remove: the store changes and nothing else", async () => {
  const dir = scratch();
  try {
    const p = port(dir);
    await p.runAction({ type: "add", ref: ALPHA });
    assert.equal((await p.runAction({ type: "pause" })).message, "Retrieval paused.");
    assert.equal((await p.runAction({ type: "sync" })).message, "Paused (retrieval paused in Second Brain): nothing was polled.");
    assert.equal((await p.runAction({ type: "resume" })).message, "Retrieval resumed.");
    assert.equal((await p.runAction({ type: "pause", channel: ALPHA })).ok, true);
    assert.equal((await p.runAction({ type: "resume", channel: ALPHA })).ok, true);
    assert.equal((await p.runAction({ type: "pause", channel: "UCnobody" })).ok, false);
    assert.equal((await p.runAction({ type: "retry" })).message, "0 videos queued to retry.");
    assert.equal((await p.runAction({ type: "set", key: "retrieval.languages", value: "en,de" })).message, "retrieval.languages set.");
    assert.equal((await p.runAction({ type: "set", key: "rate.min_interval", value: "3", channel: ALPHA })).ok, true);
    assert.equal((await p.runAction({ type: "unset", channel: ALPHA })).message, "Channel setting cleared.");
    assert.equal((await p.runAction({ type: "unset", channel: ALPHA })).message, "Nothing to clear.");
    assert.equal((await p.runAction({ type: "preset-last-50" })).message, "retrieval.last_n set.");
    assert.equal((await p.runAction({ type: "refresh" })).message, "Refreshed.");
    const g = await p.runAction({ type: "grab", url: "https://youtu.be/vidAlpha002" });
    assert.equal(g.message, "Synced: 0 found, 0 queued, 1 fetched, 0 errors");
    assert.equal((await p.runAction({ type: "grab", url: "not a link" })).ok, false);
    assert.equal((await p.runAction({ type: "remove", ref: ALPHA })).ok, true);
    assert.deepEqual(parseSettingValue("retrieval.languages", "en, de"), ["en", "de"]);
    assert.equal(parseSettingValue("retrieval.paused", "true"), true);
    assert.equal(parseSettingValue("rate.min_interval", "3"), 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("imports and sign-in are Second Brain features: a clear line, ok false, nothing changed", async () => {
  const dir = scratch();
  try {
    const p = port(dir);
    for (const a of [{ type: "import-opml", file: "x.opml" }, { type: "import-takeout", file: "t.zip" }, { type: "import-list", file: "l.txt" }] as const) {
      const r = await p.runAction(a);
      assert.deepEqual([r.ok, r.message], [false, "Importing subscriptions" + NOT_IN_NATIVE]);
    }
    assert.deepEqual([(await p.runAction({ type: "auth" })).ok, (await p.runAction({ type: "auth" })).message], [false, "YouTube sign-in" + NOT_IN_NATIVE]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saved searches round-trip in data/youtube-searches.json, like the brain adapter", async () => {
  const dir = scratch();
  try {
    const p = port(dir);
    const list = [{ id: "s1", name: "globe", query: "globe", createdAt: "2026-12-13T00:00:00.000Z" }];
    await p.saveSavedSearches(list as never);
    assert.deepEqual(await p.loadSavedSearches(), list);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("RUN NOW text parity: the same pass counts give the same line as 1.3.5's brain path (syncMessage of the sync report) and the native port", async () => {
  yt.hits.length = 0;
  const dir = scratch();
  try {
    const report = { found: 4, queued: 4, errors: 0, transcripts: { written: 4, retry: 0, errors: 0 } };
    const viaBrain = syncMessage(structuredClone(report));
    const p = port(dir);
    await p.runAction({ type: "add", ref: ALPHA });
    const viaNative = (await p.runAction({ type: "sync" })).message;
    assert.equal(viaNative, viaBrain);
    assert.equal(viaNative, "Synced: 4 found, 4 queued, 4 fetched, 0 errors");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
