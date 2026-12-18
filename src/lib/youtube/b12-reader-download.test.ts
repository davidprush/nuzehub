/**
 * Modular Plan Stage B12 (YTT Stage 4): transcript list, reader and manual download.
 * The reader opens a note through the port, a timestamp deep link lands on its line, a manual download respects the
 * cooldown and says so, and the pieces stay modular (no brain, no AUT, no host code in the page parts).
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createNativeYouTubePort } from "./native-adapter.ts";
import { downloadThroughPort } from "./download-host.ts";
import { cooldownMessage, downloadAction, downloadCooldown, parseDownloadRef, PLAYLIST_FIRST_DEFAULT } from "./manual-download.ts";
import type { YouTubeActionInput, YouTubePort } from "./port.ts";
import { landingAnchor, lineClock, lineKey, timestampSeconds } from "./reader.ts";
import { emptySnapshot, type Snapshot } from "./snapshot.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
// Stage B14: the vault notes are read by the native port (the brain adapter is gone): NUZEHUB_VAULT plus the notes root.
const vaultPort = (dir: string | null, scratch: string) =>
  createNativeYouTubePort({ dataDir: join(scratch, "nz-data"), setting: (n) => (n === "NUZEHUB_VAULT" && dir ? dir : undefined), ytdlp: null, searchFile: join(scratch, "searches.json"), fixtureDir: () => null });

function pad(n: number, w = 2) {
  return String(n).padStart(w, "0");
}
/** A note in the exact format the real Macs' vault notes use (front matter, transcript bullets with ^anchors), 40 lines 5 s apart. */
function realNote(vid: string, lines = 40): string {
  const rows: string[] = [];
  for (let i = 0; i < lines; i++) {
    const t = i * 5;
    const stamp = "00:" + pad(Math.floor(t / 60)) + ":" + pad(t % 60);
    rows.push("- [" + stamp + "](https://www.youtube.com/watch?v=" + vid + "&t=" + t + "s) Line " + (i + 1) + " of the B12 test note. ^s" + pad(i, 4));
  }
  return [
    "---",
    "id: 01M8JJ6FYBEHNYZ80D3HCJB12A",
    'title: "B12 reader test note"',
    'tags: ["youtube", "transcript"]',
    "privacy: local",
    "source: youtube-transcripts",
    'url: "https://www.youtube.com/watch?v=' + vid + '"',
    "captions: manual",
    "channel: Test Channel",
    "channel_id: UCfixtureB12Test000000000",
    'duration: "03:20"',
    'item_id: "youtube:' + vid + '"',
    "language: en",
    "origin: subscribed",
    "platform: youtube",
    "published: 2026-12-01",
    "segments: " + lines,
    "transcript_source: yt-dlp-manual",
    "video_id: " + vid,
    'watch_url: "https://www.youtube.com/watch?v=' + vid + '"',
    "---",
    "",
    "# B12 reader test note",
    "",
    "## Transcript",
    "",
    ...rows,
    "",
  ].join("\n");
}

function vault() {
  const dir = mkdtempSync(join(tmpdir(), "b12-vault-"));
  mkdirSync(join(dir, "30 Resources", "YouTube", "Test Channel"), { recursive: true });
  writeFileSync(join(dir, "30 Resources", "YouTube", "Test Channel", "b12-reader-test.md"), realNote("vidB12Note1"));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function mockPort(status: Record<string, unknown>) {
  const calls: YouTubeActionInput[] = [];
  const snap = { ...emptySnapshot("mock"), status: { ...emptySnapshot("mock").status, ...status } } as Snapshot;
  const port: YouTubePort = {
    id: "mock",
    loadSnapshot: async () => snap,
    loadTranscript: async () => null,
    runAction: async (action) => {
      calls.push(action);
      return { ok: true, message: "Synced: 1 found, 1 queued, 1 fetched, 0 errors", snapshot: snap };
    },
    loadSavedSearches: () => [],
    saveSavedSearches: (s) => s,
  };
  return { port, calls };
}

test("B12 reader: the port opens a transcript note from the notes folder (no brain on PATH)", async () => {
  const v = vault();
  try {
    const port = vaultPort(v.dir, v.dir);
    const snap = await port.loadSnapshot();
    assert.ok(snap.items.some((i) => i.item_id === "youtube:vidB12Note1"));
    const note = await port.loadTranscript("youtube:vidB12Note1");
    assert.ok(note, "note opened");
    assert.equal(note!.segments.length, 40);
    assert.equal(note!.segments[17].anchor, "s0017");
    assert.match(note!.segments[17].text, /Line 18 of the B12 test note/);
  } finally {
    v.done();
  }
});

test("B12 reader: a timestamp deep link lands on the right line", async () => {
  const v = vault();
  try {
    const port = vaultPort(v.dir, v.dir);
    const segs = (await port.loadTranscript("youtube:vidB12Note1"))!.segments;
    assert.equal(landingAnchor(segs, "s0017"), "s0017");
    assert.equal(landingAnchor(segs, "t=95"), "s0019");
    assert.equal(landingAnchor(segs, "95s"), "s0019");
    assert.equal(landingAnchor(segs, "1:35"), "s0019");
    assert.equal(landingAnchor(segs, "1m37s"), "s0019");
    assert.equal(landingAnchor(segs, "t=0"), "s0000");
    assert.equal(landingAnchor(segs, "9999"), "s0039");
    assert.equal(landingAnchor(segs, "s9999"), null);
    assert.equal(landingAnchor([], "s0001"), null);
    assert.equal(landingAnchor(segs, null), null);
    assert.equal(timestampSeconds("1:02:03"), 3723);
    assert.equal(lineClock(95), "01:35");
    assert.equal(lineClock(3723), "1:02:03");
    assert.equal(lineKey("youtube:vidB12Note1", "s0019"), "transcripts:youtube:vidB12Note1:s0019");
  } finally {
    v.done();
  }
});

test("B12 download: the cooldown is respected (nothing asked of YouTube) and the message says so", async () => {
  const { port, calls } = mockPort({ backoff: "next try 4:15 PM ET" });
  const r = await downloadThroughPort(port, { ref: "https://www.youtube.com/watch?v=abcdefghijk" });
  assert.equal(r.ok, false);
  assert.equal(r.cooling, true);
  assert.equal(r.kind, "video");
  assert.equal(calls.length, 0);
  assert.match(r.message, /cooling down \(next try 4:15 PM ET\)/);
  assert.match(r.message, /Nothing was downloaded/);
  const pl = await downloadThroughPort(port, { ref: "https://www.youtube.com/playlist?list=PLabcdefghijklmnop" });
  assert.equal(pl.cooling, true);
  assert.match(pl.message, /the playlist can be downloaded after the cooldown ends/);
  assert.equal(calls.length, 0);
  const f = mockPort({ backoff: null, fetchers: { player: { cooling_down: true }, timedtext: { cooling_down: true } } });
  const rf = await downloadThroughPort(f.port, { ref: "abcdefghijk" });
  assert.equal(rf.cooling, true);
  assert.equal(f.calls.length, 0);
  assert.match(cooldownMessage({ cooling: true, until: null }, "video"), /^YouTube is cooling down\. Nothing was downloaded/);
});

test("B12 download: with no cooldown, one video or one playlist is one grab through the port", async () => {
  const { port, calls } = mockPort({ backoff: null, fetchers: { player: { cooling_down: false }, timedtext: { cooling_down: true } } });
  const r = await downloadThroughPort(port, { ref: "https://youtu.be/abcdefghijk?t=4" });
  assert.equal(r.ok, true);
  assert.equal(r.cooling, false);
  assert.deepEqual(calls[0], { type: "grab", url: "https://www.youtube.com/watch?v=abcdefghijk" });
  assert.match(r.message, /^Video download: Synced/);
  const p = await downloadThroughPort(port, { ref: "https://www.youtube.com/playlist?list=PLabcdefghijklmnop" });
  assert.equal(p.kind, "playlist");
  assert.deepEqual(calls[1], { type: "grab", url: "https://www.youtube.com/playlist?list=PLabcdefghijklmnop", first: PLAYLIST_FIRST_DEFAULT });
  assert.equal((downloadAction({ kind: "playlist", url: "u" }, 9999) as { first: number }).first, 200);
  const bad = await downloadThroughPort(port, { ref: "https://example.com/watch?v=abcdefghijk" });
  assert.equal(bad.ok, false);
  assert.equal(bad.snapshot, null);
  assert.equal(calls.length, 2);
});

test("B12 download: link parsing (video wins over list on a watch link; shorts, live, bare ids; others refused)", () => {
  assert.deepEqual(parseDownloadRef("https://www.youtube.com/watch?v=abcdefghijk&list=PLabcdefghijklmnop"), { ok: true, kind: "video", id: "abcdefghijk", url: "https://www.youtube.com/watch?v=abcdefghijk" });
  assert.equal((parseDownloadRef("youtube.com/shorts/abcdefghijk") as { kind: string }).kind, "video");
  assert.equal((parseDownloadRef("https://m.youtube.com/live/abcdefghijk") as { kind: string }).kind, "video");
  assert.equal((parseDownloadRef("PLabcdefghijklmnop") as { kind: string }).kind, "playlist");
  assert.equal(parseDownloadRef("").ok, false);
  assert.equal(parseDownloadRef("https://rumble.com/v123").ok, false);
  assert.equal(parseDownloadRef("not a link at all").ok, false);
  assert.equal(downloadCooldown({ backoff: "—" } as never).cooling, false);
  assert.equal(downloadCooldown(undefined).cooling, false);
});

test("B12 empty: an empty or missing notes folder gives a clean empty state, and the reader finds no note without throwing", async () => {
  const empty = mkdtempSync(join(tmpdir(), "b12-empty-"));
  try {
    for (const dir of [empty, join(empty, "does-not-exist"), null]) {
      const port = vaultPort(dir, empty);
      const snap = await port.loadSnapshot();
      assert.equal(snap.items.length, 0);
      assert.equal(await port.loadTranscript("youtube:vidB12Note1"), null);
    }
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("B12 modular: the page parts talk only to the port through client.ts; no brain, no AUT, no host code, no styles", () => {
  for (const f of ["src/components/desk/ytt-reader.tsx", "src/components/desk/ytt-download.tsx", "src/lib/youtube/manual-download.ts", "src/lib/youtube/download-host.ts", "src/lib/youtube/reader.ts"]) {
    const src = stripComments(read(f));
    assert.doesNotMatch(src, /automate|brain-adapter|native-adapter|child_process|desk\/automate|schedule-|host-scheduler/i, f);
  }
  for (const f of ["src/components/desk/ytt-reader.tsx", "src/components/desk/ytt-download.tsx"]) {
    const ui = stripComments(read(f));
    assert.doesNotMatch(ui, /@\/lib\/host|node:|style=\{|#[0-9a-fA-F]{3,8}\b/, f);
    assert.match(ui, /from "@\/lib\/youtube\/client"/, f);
  }
  for (const f of ["src/lib/youtube/manual-download.ts", "src/lib/youtube/reader.ts"]) assert.doesNotMatch(stripComments(read(f)), /from "node:/, f);
  assert.match(read("src/lib/youtube/download-host.ts"), /from "\.\/port\.ts"/);
});

test("B12 fix1 reader: the note header is pinned and a deep link puts the landed line at the top of the lines", () => {
  const src = stripComments(read("src/components/desk/ytt-reader.tsx"));
  // The pane's scroll area becomes a fixed column and the note article fills it, so the title and details stay in view.
  assert.match(src, /SCROLLER_PIN = \["flex", "flex-col", "overflow-hidden", "pb-0"\]/);
  assert.match(src, /ARTICLE_PIN = \["flex", "min-h-0", "flex-1", "flex-col"\]/);
  assert.match(src, /scroller\.classList\.add\(\.\.\.SCROLLER_PIN\)/);
  assert.match(src, /article\.classList\.add\(\.\.\.ARTICLE_PIN\)/);
  assert.match(src, /scroller\.classList\.remove\(\.\.\.SCROLLER_PIN\)/);
  // Only the lines list scrolls.
  assert.match(src, /<ol[^>]*className="hud-scroll flex min-h-0 flex-1 flex-col overflow-y-auto"/);
  // The landed line goes to the top of the lines list (right below the pinned header), with no one-third offset that could cut a line above.
  assert.match(src, /list\.scrollTop \+= line\.getBoundingClientRect\(\)\.top - list\.getBoundingClientRect\(\)\.top;/);
  assert.doesNotMatch(src, /\/ 3\)/);
  assert.doesNotMatch(src, /style=\{/);
});
