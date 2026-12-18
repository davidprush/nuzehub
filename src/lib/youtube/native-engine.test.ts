/** Stage B9: native-engine.ts against a loopback stand-in for YouTube (fixtures/youtube-native/fake-youtube.ts). Every test
 * works in its own temp folder and removes it. MIT, David P. Rush <davidprush@gmail.com> */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { NativeEngine, expandHome, parseSourceRef, parseVideoRef, testOrigin, feedFailure, LOCK_KEY, CAPTION_KEYS, runScheduledTarget } from "./native-engine.ts";
import { YoutubeStateStore } from "./state-store.ts";
import { makeFailure } from "./cooldown.ts";
import { syncMessage, pausedMessage } from "./queue.ts";
import { readNoteText } from "./note-format.ts";
import { startFakeYoutube, ALPHA, ALPHA_VIDEOS, type FakeYoutube } from "../../../fixtures/youtube-native/fake-youtube.ts";

let yt: FakeYoutube;
before(async () => {
  yt = await startFakeYoutube();
});
after(async () => {
  await yt.close();
});
const scratch = (tag: string): string => mkdtempSync(join(tmpdir(), "b9-" + tag + "-"));
function reset(): void {
  yt.hits.length = 0;
  yt.clients.length = 0;
  yt.noCaptions.clear();
  yt.limited.on = false;
}
function engine(dir: string, extra: Record<string, string> = {}): NativeEngine {
  const env: Record<string, string> = { NUZEHUB_YT_TEST_ORIGIN: yt.origin, ...extra };
  return new NativeEngine({ dataDir: join(dir, "data"), setting: (n) => env[n], ytdlp: null, cooldown: { minIntervalMs: 0, jitterMs: 0 } });
}
function follow(e: NativeEngine, id = ALPHA): void {
  const s = e.open();
  s.manualAdd(id);
  s.close();
}
function files(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    if (!existsSync(d)) return;
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      if (ent.isDirectory()) walk(join(d, ent.name), rel + ent.name + "/");
      else out.push(rel + ent.name);
    }
  };
  walk(dir, "");
  return out.sort();
}

test("RUN NOW pass, data mode: feed -> queue -> captions (ANDROID, no IOS needed) -> notes in data/youtube/transcripts; 1.3.5 result line", async () => {
  reset();
  const dir = scratch("eng-data");
  try {
    const e = engine(dir);
    follow(e);
    const r = await e.pass();
    assert.equal(r.state, "ran");
    assert.equal(r.message, "Synced: 4 found, 4 queued, 4 fetched, 0 errors");
    assert.equal(r.message, syncMessage({ found: 4, queued: 4, errors: 0, transcripts: { written: 4, errors: 0, retry: 0 } }), "formatted by the 1.3.5 syncMessage");
    assert.equal(r.notesWritten, 4);
    assert.deepEqual([...new Set(yt.clients)], ["ANDROID"]);
    const notes = files(join(dir, "data", "youtube", "transcripts"));
    assert.equal(notes.filter((f) => f.startsWith("Fixture Alpha/")).length, 5, "4 notes + the channel note");
    assert.ok(notes.includes("Fixture Alpha/Fixture Alpha.md"));
    const one = readNoteText(readFileSync(join(dir, "data", "youtube", "transcripts", r.notes[0]), "utf8"));
    assert.ok(one.segments.length > 0);
    assert.equal(one.meta.source, "youtube-transcripts");
    assert.equal(one.meta.transcript_source, "innertube");
    const s = e.open();
    assert.deepEqual(s.counts().done, 4);
    const run = s.lastRun()!;
    assert.deepEqual([run.kind, run.dry_run, run.found, run.queued, run.errors, run.notes_written, run.status], ["sync", 0, 4, 4, 0, 4, "ok"]);
    assert.equal(s.db.prepare("SELECT value FROM meta WHERE key = ?").get(LOCK_KEY), undefined, "the pass lease is released");
    s.close();
    const r2 = await e.pass();
    assert.equal(r2.message, "Synced: 4 found, 0 queued, 0 fetched, 0 errors", "a second pass finds nothing new");
    assert.deepEqual(files(join(dir, "data", "youtube", "transcripts")), notes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("vault mode: NUZEHUB_VAULT puts the notes in Second Brain's layout (30 Resources/YouTube/<Channel>/), ~/ is expanded", async () => {
  reset();
  const dir = scratch("eng-vault");
  try {
    const vault = join(dir, "vault");
    mkdirSync(vault);
    const e = engine(dir, { NUZEHUB_VAULT: vault });
    follow(e);
    const r = await e.pass();
    assert.equal(r.notesWritten, 4);
    assert.ok(files(vault).every((f) => f.startsWith("30 Resources/YouTube/Fixture Alpha/")));
    assert.equal(existsSync(join(dir, "data", "youtube", "transcripts")), false, "nothing in data/youtube/transcripts when a vault is set");
    assert.equal(e.notesDir(), join(vault, "30 Resources", "YouTube"));
    assert.equal(expandHome("~/SecondBrain"), join(homedir(), "SecondBrain"));
    assert.equal(expandHome("/abs/x"), "/abs/x");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("David's own '## ' sections survive a transcript update made by the engine", async () => {
  reset();
  const dir = scratch("eng-sections");
  try {
    const e = engine(dir);
    follow(e);
    const r = await e.pass();
    const p = join(dir, "data", "youtube", "transcripts", r.notes[0]);
    writeFileSync(p, readFileSync(p, "utf8").replace("## Transcript\n", "## My notes\n\n- keep me\n\n## Transcript\n") + "\n## Follow-up\n\n- [ ] later\n");
    const s = e.open();
    const vid = String(readNoteText(readFileSync(p, "utf8")).meta.video_id);
    s.updateVideo(vid, { status: "pending" });
    s.close();
    const r2 = await e.pass();
    assert.equal(r2.transcripts.written, 1);
    const out = readFileSync(p, "utf8");
    assert.ok(out.includes("## My notes\n\n- keep me\n\n## Transcript\n"));
    assert.ok(out.endsWith("\n\n## Follow-up\n\n- [ ] later\n"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("retrieval.paused: the 1.3.5 paused line, no request at all", async () => {
  reset();
  const dir = scratch("eng-paused");
  try {
    const e = engine(dir);
    follow(e);
    const s = e.open();
    s.setSetting("global", "", "retrieval.paused", true);
    s.close();
    const r = await e.pass();
    assert.equal(r.state, "paused");
    assert.equal(r.message, "Paused (retrieval paused in Second Brain): nothing was polled.");
    assert.equal(yt.hits.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every caption fetcher cooling down: RUN NOW holds back with the 1.3.5 'Paused by YouTube' line, 0 requests, 0 attempts used", async () => {
  reset();
  const dir = scratch("eng-cool");
  try {
    let now = Date.parse("2026-12-13T14:00:00Z");
    const env: Record<string, string> = { NUZEHUB_YT_TEST_ORIGIN: yt.origin };
    const e = new NativeEngine({ dataDir: join(dir, "data"), setting: (n) => env[n], ytdlp: null, now: () => now, cooldown: { minIntervalMs: 0, jitterMs: 0 } });
    follow(e);
    const s = e.open();
    s.addVideo({ video_id: "vidAlpha001", channel_id: ALPHA }, { origin: "subscribed", discoveredBy: "test" });
    const cd = e.controller(s);
    for (const k of CAPTION_KEYS) cd.recordFailure(k, makeFailure("rate-limited", { message: "429" }));
    const cool = e.cooldownNow(s);
    s.close();
    assert.equal(cool.cooling, true);
    const r = await e.pass();
    assert.equal(r.state, "cooling");
    assert.equal(r.message, pausedMessage(cool, now));
    assert.match(r.message, /^Paused by YouTube — next try .* ET\. No pass was started, so no attempts were used\.$/);
    assert.equal(yt.hits.length, 0);
    const s2 = e.open();
    assert.equal(Number(s2.video("vidAlpha001")!.attempts), 0);
    s2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a 429 on the feed: one error, the rss method cools down, and the next pass makes no feed request", async () => {
  reset();
  const dir = scratch("eng-429");
  try {
    const e = engine(dir);
    follow(e);
    yt.limited.on = true;
    const r = await e.pass();
    assert.equal(r.message, "Synced: 0 found, 0 queued, 0 fetched, 1 error");
    assert.equal(yt.count("/feeds/videos.xml"), 1);
    yt.limited.on = false;
    const r2 = await e.pass();
    assert.equal(yt.count("/feeds/videos.xml"), 1, "rss is cooling down: no second request");
    assert.equal(r2.feedErrors.length, 1);
    assert.match(r2.feedErrors[0], /rss cooling down/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no captions: the row becomes no-captions (not an error), the others still get notes", async () => {
  reset();
  const dir = scratch("eng-nocaps");
  try {
    const e = engine(dir);
    follow(e);
    yt.noCaptions.add(ALPHA_VIDEOS[0]);
    const r = await e.pass();
    assert.equal(r.message, "Synced: 4 found, 4 queued, 3 fetched, 0 errors");
    assert.equal(r.transcripts.no_captions, 1);
    const s = e.open();
    assert.equal(s.video(ALPHA_VIDEOS[0])!.status, "no-captions");
    s.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one pass at a time: a live lease (this process) makes RUN NOW answer busy and request nothing; a dead one is taken over", async () => {
  reset();
  const dir = scratch("eng-lock");
  try {
    const e = engine(dir);
    follow(e);
    const s = e.open();
    s.db.prepare("INSERT INTO meta(key, value) VALUES (?, ?)").run(LOCK_KEY, JSON.stringify({ token: "other", pid: process.pid, at: Date.now() }));
    s.close();
    const r = await e.pass();
    assert.equal(r.state, "busy");
    assert.equal(yt.hits.length, 0);
    const s2 = e.open();
    s2.db.prepare("UPDATE meta SET value = ? WHERE key = ?").run(JSON.stringify({ token: "other", pid: 999999, at: Date.now() }), LOCK_KEY);
    s2.close();
    const r2 = await e.pass();
    assert.equal(r2.state, "ran");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduled target run (host scheduler): only that channel, no runs row of its own, notes written", async () => {
  reset();
  const dir = scratch("eng-sched");
  try {
    const e = engine(dir);
    follow(e);
    const s = e.open();
    const before = s.runs(50).length;
    const res = await runScheduledTarget({ dataDir: join(dir, "data"), setting: (n) => ({ NUZEHUB_YT_TEST_ORIGIN: yt.origin } as Record<string, string>)[n], ytdlp: null, cooldown: { minIntervalMs: 0, jitterMs: 0 } }, s, { scope: "channel", key: ALPHA });
    assert.equal(res.status, "ok");
    assert.equal(res.notesWritten, 4);
    assert.match(res.detail, /^native: Synced: 4 found, 4 queued, 4 fetched, 0 errors; 4 note\(s\) written$/);
    assert.equal(s.runs(50).length, before, "the scheduler keeps its own runs row");
    s.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("helpers: source / video refs, loopback-only test origin, feed failures map to the B3 classes", () => {
  assert.deepEqual(parseSourceRef(ALPHA), { kind: "channel", id: ALPHA });
  assert.deepEqual(parseSourceRef("https://www.youtube.com/channel/" + ALPHA + "/videos"), { kind: "channel", id: ALPHA });
  assert.deepEqual(parseSourceRef("https://www.youtube.com/playlist?list=PLfixture0000000001"), { kind: "playlist", id: "PLfixture0000000001" });
  assert.equal(parseSourceRef("@somehandle"), null);
  assert.equal(parseVideoRef("https://youtu.be/vidAlpha001"), "vidAlpha001");
  assert.equal(parseVideoRef("https://www.youtube.com/watch?v=vidAlpha001&t=3"), "vidAlpha001");
  assert.equal(parseVideoRef("https://www.youtube.com/shorts/vidAlpha001"), "vidAlpha001");
  assert.equal(parseVideoRef("nope"), null);
  assert.equal(testOrigin("http://127.0.0.1:4321/x"), "http://127.0.0.1:4321");
  assert.equal(testOrigin("https://www.youtube.com"), null, "never a public host");
  assert.equal(testOrigin(undefined), null);
  const src = { kind: "channel" as const, id: ALPHA };
  assert.equal(feedFailure({ ok: false, source: src, url: "", error: { kind: "rate-limited", message: "429", status: 429 }, elapsedMs: 0 })!.cooldown, true);
  assert.equal(feedFailure({ ok: false, source: src, url: "", error: { kind: "not-found", message: "404", status: 404 }, elapsedMs: 0 })!.scope, "video", "a gone channel never cools rss down");
});
