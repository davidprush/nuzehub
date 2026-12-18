/** Stage B10 (YTT Stage 2): the inbox shell logic. Reads only through the YouTube port; one fixture folder with four channels and
 * two playlists, plus the fresh-machine empty state, plus the Stage 1 RUN NOW / status text. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_SCOPE, activeItem, buildRail, channelScope, cleanText, nextKey, playlistScope, railKeys, resolveScope, rowMeta, scopeItems, shortDate, statusInfo } from "./inbox.ts";
import { createNativeYouTubePort } from "./native-adapter.ts";
import { getYouTubePort, setYouTubePort, type YouTubePort } from "./port.ts";
import { emptySnapshot, normalizeSnapshot, type Snapshot } from "./snapshot-core.ts";
import { startFakeYoutube, ALPHA, BRAVO } from "../../../fixtures/youtube-native/fake-youtube.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURES = join(ROOT, "fixtures", "youtube-inbox");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const N = "UCfixtureNorthlight0001", H = "UCfixtureHarbor0000002", Q = "UCfixtureQuiet00000003", F = "UCfixtureField00000004";
const DEEP = "PLfixtureDeepDive0001", SHORT = "PLfixtureShortTalks002";

async function fixtureSnapshot(): Promise<Snapshot> {
  const port = createNativeYouTubePort({ dataDir: join(tmpdir(), "b10-unused-data"), setting: () => undefined, ytdlp: null, searchFile: join(tmpdir(), "b10-unused-searches.json"), fixtureDir: () => FIXTURES });
  return port.loadSnapshot();
}

test("B10 case 1: the rail reads the snapshot the port returns: All plus every channel and playlist with its count", async () => {
  const snap = await fixtureSnapshot();
  assert.equal(snap.items.length, 14);
  const rail = buildRail(snap);
  assert.deepEqual({ key: rail.all.key, label: rail.all.label, count: rail.all.count }, { key: "all", label: "All", count: 14 });
  assert.deepEqual(rail.channels.map((e) => [e.label, e.count]), [["Field Recordings Weekly", 2], ["Harbor Notes", 4], ["Northlight Science", 5], ["Quiet Machines", 3]]);
  assert.deepEqual(rail.playlists.map((e) => [e.label, e.count]), [["Deep Dive Series", 3], ["Short Talks", 2]]);
  assert.equal(rail.channels.reduce((n, e) => n + e.count, 0), 14, "every transcript belongs to exactly one channel");
  assert.deepEqual(railKeys(rail), ["all", channelScope(F), channelScope(H), channelScope(N), channelScope(Q), playlistScope(DEEP), playlistScope(SHORT)]);
});

test("B10 case 2: port only: a mock port is read through loadSnapshot, nothing else is called, and the inbox files import no brain, AUT or host code", async () => {
  const calls: string[] = [];
  const real = await fixtureSnapshot();
  const mock: YouTubePort = {
    id: "mock",
    loadSnapshot: async () => { calls.push("loadSnapshot"); return real; },
    loadTranscript: async () => { calls.push("loadTranscript"); return null; },
    runAction: async () => { calls.push("runAction"); return { ok: true, message: "", snapshot: real }; },
    loadSavedSearches: () => { calls.push("loadSavedSearches"); return []; },
    saveSavedSearches: (s) => { calls.push("saveSavedSearches"); return s; },
  };
  setYouTubePort(mock);
  try {
    const snap = await getYouTubePort().loadSnapshot();
    const rail = buildRail(snap);
    scopeItems(snap, channelScope(N));
    assert.equal(rail.channels.length, 4);
    assert.deepEqual(calls, ["loadSnapshot"], "the shell's data is one port read; building the rail, list and reader header calls nothing else");
  } finally {
    setYouTubePort(null);
  }
  for (const file of ["src/lib/youtube/inbox.ts", "src/components/desk/ytt-inbox.tsx"]) {
    const src = stripComments(read(file));
    const imports = [...src.matchAll(/^import[^;]*from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
    for (const spec of imports) {
      assert.ok(!/brain|automate|automation|host\/|\.server|node:|cli(\.ts)?$|native-engine|native-adapter|store(\.ts)?$/.test(spec), file + " must not import " + spec);
    }
    assert.ok(!/\bbrain\b/i.test(src), file + " never mentions brain in code");
  }
  const page = read("src/components/desk/transcripts.tsx");
  assert.ok(!/from "@\/lib\/desk\/automate|from "@\/components\/desk\/automate/.test(page), "YTT page does not link to the AUT page");
  assert.ok(/from "@\/lib\/youtube\/client"/.test(page), "the page still gets its data through client.ts (-> server fns -> host -> port)");
});

test("B10 case 3: channel and playlist filtering: newest first, stable, nothing leaks between scopes", async () => {
  const snap = await fixtureSnapshot();
  const all = scopeItems(snap, ALL_SCOPE);
  assert.equal(all.length, 14);
  assert.equal(all[0].title, "How tidal lagoons hold heat through a cold week");
  const stamps = all.map((i) => String(i.published));
  assert.deepEqual(stamps, [...stamps].sort().reverse(), "newest first");
  const north = scopeItems(snap, channelScope(N));
  assert.equal(north.length, 5);
  assert.ok(north.every((i) => i.channel_id === N));
  assert.equal(scopeItems(snap, channelScope(H)).length, 4);
  assert.equal(scopeItems(snap, channelScope(Q)).length, 3);
  assert.equal(scopeItems(snap, channelScope(F)).length, 2);
  const deep = scopeItems(snap, playlistScope(DEEP));
  assert.deepEqual(deep.map((i) => i.video_id), ["vidInbox001", "vidInbox003", "vidInbox005"]);
  assert.deepEqual(scopeItems(snap, playlistScope(SHORT)).map((i) => i.video_id), ["vidInbox007", "vidInbox009"]);
  assert.deepEqual(scopeItems(snap, channelScope("UCnobody")), []);
  assert.deepEqual(scopeItems(snap, ALL_SCOPE).map((i) => i.item_id), all.map((i) => i.item_id), "same order every time");
  assert.equal(resolveScope(snap, channelScope(N)), channelScope(N));
  assert.equal(resolveScope(snap, channelScope("UCgone")), ALL_SCOPE, "a scope that no longer exists falls back to All");
  const trimmed = { ...snap, channels: snap.channels.map((c) => (c.channel_id === Q ? { ...c, removed: true } : c)) };
  assert.ok(!buildRail(trimmed).channels.some((e) => e.key === channelScope(Q)), "removed channels leave the rail");
});

test("B10 case 4: row selection: chosen row when it is in the scope, else the first, else none; keyboard movement", async () => {
  const snap = await fixtureSnapshot();
  const rows = scopeItems(snap, channelScope(H));
  assert.equal(activeItem(rows, null)?.item_id, rows[0].item_id);
  assert.equal(activeItem(rows, rows[2].item_id)?.item_id, rows[2].item_id);
  assert.equal(activeItem(rows, "youtube:vidInbox001")?.item_id, rows[0].item_id, "an item from another scope is not selected");
  assert.equal(activeItem([], "x"), null);
  const keys = ["a", "b", "c"];
  assert.equal(nextKey(keys, "a", "ArrowDown"), "b");
  assert.equal(nextKey(keys, "c", "ArrowDown"), "c");
  assert.equal(nextKey(keys, "b", "ArrowUp"), "a");
  assert.equal(nextKey(keys, "a", "ArrowUp"), "a");
  assert.equal(nextKey(keys, "b", "Home"), "a");
  assert.equal(nextKey(keys, "b", "End"), "c");
  assert.equal(nextKey(keys, null, "ArrowDown"), "a");
  assert.equal(nextKey(keys, "b", "x"), null);
  assert.equal(nextKey([], "a", "ArrowDown"), null);
});

test("B10 case 5: clean row text: tidy titles, readable dates, status words and tones", async () => {
  assert.equal(cleanText("  A   spaced \n title "), "A spaced title");
  assert.equal(cleanText(undefined), "");
  assert.equal(shortDate("2026-11-10"), "Nov 10, 2026");
  assert.equal(shortDate("2026-12-01T08:00:00Z"), "Dec 1, 2026");
  assert.equal(shortDate("last week"), "last week");
  assert.equal(shortDate(undefined), "");
  const snap = await fixtureSnapshot();
  const byId = (id: string) => snap.items.find((i) => i.video_id === id)!;
  assert.deepEqual(statusInfo(byId("vidInbox001")), { label: "Transcript", tone: "ok" });
  assert.deepEqual(statusInfo(byId("vidInbox004")), { label: "No captions", tone: "warn" });
  assert.deepEqual(statusInfo(byId("vidInbox008")), { label: "Queued", tone: "wait" });
  assert.deepEqual(statusInfo(byId("vidInbox011")), { label: "Retrying", tone: "wait" });
  assert.deepEqual(statusInfo(byId("vidInbox012")), { label: "Restricted", tone: "warn" });
  const meta = rowMeta(byId("vidInbox001"));
  assert.deepEqual({ channel: meta.channel, date: meta.date, duration: meta.duration, source: meta.source, lines: meta.lines }, { channel: "Northlight Science", date: "Dec 10, 2026", duration: "18:42", source: "yt-dlp-manual", lines: 3 });
  assert.equal(rowMeta({ ...byId("vidInbox001"), title: "", video_id: "" }).title, "Untitled");
});

test("B10 case 6: fresh-machine empty state: no engine, no data: All 0, no channels, an empty list and an empty reader, no crash", async () => {
  for (const snap of [emptySnapshot("nothing yet"), normalizeSnapshot(null), normalizeSnapshot({ items: "nope", channels: 7 })]) {
    const rail = buildRail(snap);
    assert.equal(rail.all.count, 0);
    assert.deepEqual([rail.channels, rail.playlists], [[], []]);
    assert.deepEqual(railKeys(rail), ["all"]);
    assert.deepEqual(scopeItems(snap, ALL_SCOPE), []);
    assert.equal(activeItem(scopeItems(snap, ALL_SCOPE), null), null);
    assert.equal(resolveScope(snap, channelScope(N)), ALL_SCOPE);
  }
  // the real empty port (Stage B14: the native engine is the only one) with an empty folder (no database is created by reading)
  const d = mkdtempSync(join(tmpdir(), "b10-empty-"));
  try {
    const nativePort = createNativeYouTubePort({ dataDir: join(d, "data"), setting: () => undefined, ytdlp: null, cooldown: { minIntervalMs: 0, jitterMs: 0 }, searchFile: join(d, "data", "s.json"), fixtureDir: () => null });
    const s = await nativePort.loadSnapshot();
    assert.equal(s.message, undefined);
    assert.equal(s.available, true);
    assert.equal(buildRail(s).all.count, 0);
    assert.equal(existsSync(join(d, "data", "youtube", "state.sqlite")), false, "reading creates nothing");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("B10 case 7: the native SQLite engine behind the port: two followed channels, synced against the local fake YouTube, fill the rail with real counts", async () => {
  const yt = await startFakeYoutube();
  const d = mkdtempSync(join(tmpdir(), "b10-native-"));
  try {
    const env: Record<string, string> = { NUZEHUB_YT_TEST_ORIGIN: yt.origin };
    const port = createNativeYouTubePort({ dataDir: join(d, "data"), setting: (n) => env[n], ytdlp: null, cooldown: { minIntervalMs: 0, jitterMs: 0 }, searchFile: join(d, "data", "s.json"), fixtureDir: () => null });
    assert.equal((await port.runAction({ type: "add", ref: ALPHA })).ok, true);
    assert.equal((await port.runAction({ type: "add", ref: BRAVO })).ok, true);
    const r = await port.runAction({ type: "sync" });
    assert.equal(r.ok, true);
    const snap = await port.loadSnapshot();
    const rail = buildRail(snap);
    assert.equal(rail.channels.length, 2);
    assert.deepEqual(rail.channels.map((e) => e.key).sort(), [channelScope(ALPHA), channelScope(BRAVO)].sort());
    assert.equal(rail.all.count, snap.items.length);
    assert.ok(rail.all.count >= 4, "synced transcripts exist");
    assert.equal(rail.channels.reduce((n, e) => n + e.count, 0), rail.all.count);
    for (const entry of rail.channels) assert.equal(scopeItems(snap, entry.key).length, entry.count);
    const first = activeItem(scopeItems(snap, ALL_SCOPE), null);
    assert.ok(first && rowMeta(first).title.length > 0 && rowMeta(first).statusLabel === "Transcript");
  } finally {
    await yt.close();
    rmSync(d, { recursive: true, force: true });
  }
});

test("B10 case 8: Stage 1 is preserved: RUN NOW still sits in the page header, its status words and the Sync and health numbers are untouched, and RUN NOW answers through the port", async () => {
  const page = read("src/components/desk/transcripts.tsx");
  assert.match(page, /<HudButton variant="primary" disabled=\{Boolean\(busy\)\} onClick=\{\(\) => void act\(\{ type: "sync" \}\)\}>\s*\{busy === "sync" \? "Syncing…" : "Run now"\}\s*<\/HudButton>/);
  for (const label of ['<Stat label="Queue"', '<Stat label="Backoff"', '<Stat label="Notes"', "Sync and health", "<LastRun"]) assert.ok(page.includes(label), label);
  const css = read("src/styles.css");
  assert.match(css, /\.hud-btn/, "the shared button style is still there");
  // the inbox header repeats the numbers from the snapshot (nothing new is computed)
  const comp = read("src/components/desk/ytt-inbox.tsx");
  assert.ok(comp.includes("Queue {queue} · Backoff {backoff}"));
  const port = createNativeYouTubePort({ dataDir: join(tmpdir(), "b10-unused-data"), setting: () => undefined, ytdlp: null, searchFile: join(tmpdir(), "b10-unused-searches.json"), fixtureDir: () => FIXTURES });
  const r = await port.runAction({ type: "sync" });
  assert.equal(r.ok, true);
  assert.equal(r.message, "Fixture mode: sync recorded (no network).");
  assert.equal(r.snapshot.status.queue_depth, 3);
  assert.equal(r.snapshot.status.backoff, "next try 4:15 PM ET");
  assert.equal(buildRail(r.snapshot).all.count, 14);
});

test("B10 case 9: scope guard: no B11-B13 features and no locked-theme edits crept in", () => {
  const comp = stripComments(read("src/components/desk/ytt-inbox.tsx"));
  // Stage B12: the manual download and the note reader (with deep-link landing) are B12's own modules, mounted by the shell.
  assert.ok(!/per-channel|ChannelSettings|Advanced/i.test(comp), "no per-channel settings or Advanced view in the shell");
  assert.ok(!/postDownload|fetchTranscript|landingAnchor/.test(comp), "the shell only mounts the B12 modules; their logic stays in ytt-download.tsx and ytt-reader.tsx");
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(comp), "no hard-coded colours: theme tokens only");
  assert.ok(!/#fff\b|#ffffff|\bbg-white\b|\btext-white\b/i.test(comp));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(read("src/lib/youtube/inbox.ts")));
});
