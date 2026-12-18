/**
 * Modular Plan Stage B13 (YTT Stage 5): the YTT Advanced view (saved searches, source health, queue detail).
 * data/youtube-searches.json still loads through the YouTube port (both adapters); an existing, a missing and a malformed
 * file each give rows or a clean empty state; source health and queue detail render from the port's snapshot; the view
 * stays modular (no brain, no AUT, no host code) and closed by default.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanFilters, fetcherHealth, filterSummary, queueDetail, savedSearchRows, sourceHealth } from "./advanced.ts";
import { createNativeYouTubePort } from "./native-adapter.ts";
import type { YouTubePort } from "./port.ts";
import { emptySnapshot, type Snapshot } from "./snapshot.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURES = join(ROOT, "fixtures", "youtube-inbox");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Both adapters, reading the searches file the host gives them (data/youtube-searches.json under the app folder). */
function ports(searchFile: string, dir: string): YouTubePort[] {
  return [
    createNativeYouTubePort({ dataDir: join(dir, "data"), setting: () => undefined, ytdlp: null, cooldown: { minIntervalMs: 0, jitterMs: 0 }, searchFile, fixtureDir: () => null }),
  ];
}
function withSearchFile(content: string | null, run: (file: string, dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "b13-searches-"));
  try {
    const file = join(dir, "data", "youtube-searches.json");
    mkdirSync(dirname(file), { recursive: true });
    if (content !== null) writeFileSync(file, content);
    run(file, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const EXISTING = JSON.stringify([
  { id: "s1", name: "Lagoon walls", filters: { query: "lagoon", channel: "Harbor Notes", sort: "date" } },
  { id: "s2", name: "Short science", filters: { durationMaxS: 600, tags: ["science", " tides "], origin: "subscribed", sort: "relevance" } },
], null, 2);

test("B13 searches: an existing data/youtube-searches.json still loads through the port (brain and native) into rows", () => {
  withSearchFile(EXISTING, (file, dir) => {
    for (const port of ports(file, dir)) {
      const raw = port.loadSavedSearches();
      assert.equal(raw.length, 2, port.id);
      const list = savedSearchRows(raw);
      assert.equal(list.skipped, 0);
      assert.deepEqual(list.rows.map((r) => [r.id, r.name]), [["s1", "Lagoon walls"], ["s2", "Short science"]]);
      assert.equal(list.rows[0].summary, "text: lagoon · channel: Harbor Notes");
      assert.equal(list.rows[1].summary, "origin: subscribed · up to 10 min · tags: science, tides · best match first");
      assert.deepEqual(list.rows[1].filters, { origin: "subscribed", durationMaxS: 600, tags: ["science", "tides"], sort: "relevance" });
    }
  });
});

test("B13 searches: a missing file gives the clean empty state (no rows, nothing skipped, nothing written)", () => {
  withSearchFile(null, (file, dir) => {
    for (const port of ports(file, dir)) {
      const raw = port.loadSavedSearches();
      assert.deepEqual(raw, [], port.id);
      assert.deepEqual(savedSearchRows(raw), { rows: [], skipped: 0 });
    }
    assert.throws(() => readFileSync(file), /ENOENT/, "loading never creates the file");
  });
});

test("B13 searches: a malformed file (not JSON, not a list, junk entries) never throws and gives an empty or cleaned list", () => {
  for (const bad of ["{ not json", "", "{\"searches\": []}", "42", "null"]) {
    withSearchFile(bad, (file, dir) => {
      for (const port of ports(file, dir)) {
        const raw = port.loadSavedSearches();
        assert.deepEqual(raw, [], port.id + " " + JSON.stringify(bad));
        assert.deepEqual(savedSearchRows(raw), { rows: [], skipped: 0 });
      }
      assert.equal(readFileSync(file, "utf8"), bad, "the malformed file is left exactly as it was");
    });
  }
  withSearchFile(JSON.stringify([null, 7, "x", [], { name: { evil: 1 }, filters: "nope" }, { id: "dup", name: "A" }, { id: "dup", name: "B", filters: { durationMinS: "300", tags: [1, null, "ok"], sort: "sideways", query: { $ne: 1 } } }]), (file, dir) => {
    for (const port of ports(file, dir)) {
      const list = savedSearchRows(port.loadSavedSearches());
      assert.equal(list.skipped, 4, port.id);
      assert.deepEqual(list.rows.map((r) => r.name), ["Untitled search", "A", "B"]);
      assert.equal(new Set(list.rows.map((r) => r.id)).size, 3, "ids stay unique");
      assert.equal(list.rows[0].summary, "all transcripts");
      assert.deepEqual(list.rows[2].filters, { durationMinS: 300, tags: ["ok"] });
    }
  });
  assert.deepEqual(savedSearchRows(undefined), { rows: [], skipped: 0 });
  assert.deepEqual(savedSearchRows({ rows: [1] }), { rows: [], skipped: 0 });
  assert.deepEqual(cleanFilters(null), {});
  assert.equal(filterSummary({ durationMinS: 300, durationMaxS: 1800 }), "5 min to 30 min");
  assert.equal(filterSummary({ durationMinS: 120 }), "at least 2 min");
});

async function fixtureSnapshot(): Promise<Snapshot> {
  const port = createNativeYouTubePort({ dataDir: join(tmpdir(), "b13-unused-data"), setting: () => undefined, ytdlp: null, searchFile: join(tmpdir(), "b13-unused-searches.json"), fixtureDir: () => FIXTURES });
  return port.loadSnapshot();
}

test("B13 source health: one row per channel and playlist in rail order, with notes, queued, missing and a state word", async () => {
  const snap = await fixtureSnapshot();
  const rows = sourceHealth(snap);
  assert.ok(rows.length >= 2, "channels and playlists");
  const total = rows.filter((r) => r.kind === "channel").reduce((n, r) => n + r.total, 0);
  assert.equal(total, snap.items.filter((i) => i.channel_id).length, "every transcript counted under its channel once");
  for (const r of rows) {
    assert.ok(r.queued + r.issues <= r.total, r.label);
    assert.ok(["OK", "Paused", "No transcripts yet", "Needs attention", "Catching up", "Some missing"].includes(r.state), r.state);
    if (r.queued > 0) assert.equal(r.state, "Catching up", r.label);
  }
  assert.ok(rows.some((r) => r.kind === "playlist"));
  const paused: Snapshot = { ...snap, channels: snap.channels.length ? snap.channels.map((c, i) => (i === 0 ? { ...c, paused: true } : c)) : [{ channel_id: "UCpaused", title: "Paused One", platform: "youtube", sources: ["manual"], paused: true }] };
  assert.ok(sourceHealth(paused).some((r) => r.state === "Paused" && r.tone === "wait"));
  assert.deepEqual(sourceHealth(emptySnapshot("")), [], "empty state: no rows");
});

test("B13 source health: fetcher, instance and source health from the engine status, odd values made safe", () => {
  const rows = fetcherHealth({
    fetchers: { "youtube-transcript-api": { last_ok: "2026-12-13T09:02:00-05:00", failures: 0 }, "yt-dlp": { cooling_down: true, failures: 3 }, whisper: { last_error_class: "RateLimited", failures: "2" } },
    instances: { invidious: { last_ok: null } },
    sources: { rss: "junk" },
  }, (iso) => "at " + iso.slice(11, 16));
  assert.deepEqual(rows.map((r) => [r.name, r.group, r.state, r.tone, r.failures, r.lastOk]), [
    ["youtube-transcript-api", "fetcher", "OK", "ok", 0, "at 09:02"],
    ["yt-dlp", "fetcher", "Cooling down", "wait", 3, "—"],
    ["whisper", "fetcher", "RateLimited", "warn", 2, "—"],
    ["invidious", "instance", "No report yet", "wait", null, "—"],
    ["rss", "source", "No report yet", "wait", null, "—"],
  ]);
  assert.deepEqual(fetcherHealth(undefined), []);
  assert.deepEqual(fetcherHealth({ fetchers: [1, 2] }), []);
});

test("B13 queue detail: depth, state, backoff and last run from the status; a count per status; waiting and not-fetched rows", async () => {
  const snap = await fixtureSnapshot();
  const q = queueDetail(snap, (iso) => iso);
  assert.equal(q.depth, 3);
  assert.equal(q.running, "Idle");
  assert.equal(q.backoff, "next try 4:15 PM ET");
  assert.match(q.lastRun, /^Sync, finished /);
  const pending = snap.items.filter((i) => i.status === "pending" || i.status === "retry").length;
  const missing = snap.items.filter((i) => ["error", "no-captions", "restricted"].includes(i.status)).length;
  assert.equal(q.waiting.length, pending);
  assert.equal(q.issues.length, missing);
  assert.ok(q.waiting.every((r) => r.label === "Queued" || r.label === "Retrying"));
  assert.equal(q.byStatus.reduce((n, s) => n + s.count, 0), snap.items.length);
  assert.equal(q.byStatus[0].key, "pending", "queued first, done last");
  assert.equal(q.byStatus[q.byStatus.length - 1].key, "done");
  const empty = queueDetail(emptySnapshot(""));
  assert.deepEqual([empty.depth, empty.running, empty.backoff, empty.lastRun, empty.byStatus.length, empty.waiting.length, empty.issues.length], [0, "Idle", "—", "No run yet", 0, 0, 0]);
  const odd = queueDetail({ ...emptySnapshot(""), status: { queue_depth: "x", backoff: { a: 1 }, in_progress: true, by_status: { done: "nope" } } as never });
  assert.deepEqual([odd.depth, odd.running, odd.backoff], [0, "Running", "—"]);
});

test("B13 modular: the Advanced view talks only to the port through client.ts; no brain, no AUT, no host code, no styles", () => {
  for (const f of ["src/components/desk/ytt-advanced.tsx", "src/lib/youtube/advanced.ts"]) {
    const src = stripComments(read(f));
    assert.doesNotMatch(src, /automate|automation|brain-adapter|native-adapter|native-engine|child_process|desk\/automate|schedule-|host-scheduler|second ?brain|vault/i, f);
    const imports = [...src.matchAll(/^import[^;]*from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
    for (const spec of imports) assert.doesNotMatch(spec, /brain|automate|host\/|\.server|node:|cli(\.ts)?$|store(\.ts)?$/, f + " imports " + spec);
  }
  const ui = stripComments(read("src/components/desk/ytt-advanced.tsx"));
  assert.doesNotMatch(ui, /style=\{|#[0-9a-fA-F]{3,8}\b|postSavedSearches|postYoutube|postSchedule|postDownload/);
  assert.match(ui, /from "@\/lib\/youtube\/client"/);
  const page = read("src/components/desk/transcripts.tsx");
  assert.match(page, /const \[advancedOpen, setAdvancedOpen\] = useState\(false\);/, "closed by default");
  assert.match(page, /\{advancedOpen \? \(\s*<div ref=\{advancedRef\} data-ytt-advanced>/);
  assert.equal((page.match(/Advanced view<\/HudButton>/g) || []).length, 1, "one control");
  assert.ok(!/from "@\/lib\/desk\/automate|from "@\/components\/desk\/automate/.test(page), "no link to the AUT page");
});
