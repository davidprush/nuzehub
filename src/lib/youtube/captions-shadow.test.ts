// Stage B4: the caption shadow comparator (native chain vs Second Brain transcript_dict), strictly read-only. MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { test } from "node:test";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAPTION_SHADOW_SCHEMA, compareCaptions, jaccard, runCaptionShadow, segmentShapeOk, type BrainTranscriptLike } from "./captions-shadow.ts";
import { runCaptionChain, type CaptionOutcome } from "./captions-chain.ts";
import { YtDlpAdapter } from "./captions-ytdlp.ts";
import { CooldownController, MemoryCooldownStore, b3Policy } from "../../../fixtures/youtube-captions/b3-gate.ts";
import { startCaptionServer } from "../../../fixtures/youtube-captions/caption-server.ts";

const FX = new URL("../../../fixtures/youtube-captions/", import.meta.url);
const fx = (name: string) => readFileSync(new URL(name, FX), "utf8");
const SB_PLAYERS = JSON.parse(fx("expected/players.sb.json")) as Record<string, { status: string; lang?: string; auto?: boolean; segments?: Array<[number, number | null, string]> }>;
const VID = "fxPlayer001";
const gate = () => new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: new MemoryCooldownStore(), random: () => 0 });

/** What "brain youtube transcript --json" gives for a done video (transcripts.py transcript_dict) built from Second Brain's own segments. */
function brainDict(vid: string, name: string, status = "done"): BrainTranscriptLike {
  const w = SB_PLAYERS[name];
  const segs = (w.segments ?? []).map(([start, end, text], idx) => ({ idx, anchor: "s" + String(idx).padStart(4, "0"), start_ms: start, end_ms: end, t: Math.floor(start / 1000), url: "https://www.youtube.com/watch?v=" + vid + "&t=" + Math.floor(start / 1000) + "s", text }));
  return { video_id: vid, status, transcript_source: "innertube", language: w.lang ?? null, captions: w.auto ? "auto" : w.lang ? "manual" : null, segments: segs };
}

async function nativeFor(name: string, vid = VID): Promise<CaptionOutcome> {
  const players = JSON.parse(fx("players.json")) as Array<{ name: string; player: unknown; timedtext?: string }>;
  const p = players.find((x) => x.name === name)!;
  const srv = await startCaptionServer();
  try {
    srv.routes.set("POST /youtubei/v1/player", { body: JSON.stringify(p.player).replaceAll("VIDEOID", vid) });
    srv.routes.set("GET /api/timedtext", { body: p.timedtext ? fx(p.timedtext) : "" });
    return await runCaptionChain(vid, { origin: srv.origin, methods: ["innertube"] }, { gate: gate(), policy: b3Policy, ytdlp: null });
  } finally {
    await srv.close();
  }
}

test("native chain output matches Second Brain's transcript for the same videos (manual, rolling auto, srv3)", async () => {
  for (const name of ["manual-en", "auto-only", "srv3-body"]) {
    const row = compareCaptions(await nativeFor(name), brainDict(VID, name));
    assert.equal(row.verdict, "match", name);
    assert.equal(row.statusMatch, true);
    assert.equal(row.languageMatch, true);
    assert.equal(row.captionsMatch, true);
    assert.equal(row.segments.textSimilarity, 1);
    assert.equal(row.segments.firstDiff, null);
    assert.equal(row.shapeOk, true);
  }
});

test("differences are reported precisely: changed text, shifted timing (and tolerance), missing lines", async () => {
  const nat = await nativeFor("manual-en");
  const b = brainDict(VID, "manual-en");
  const changed = structuredClone(b);
  changed.segments![2].text = "something else entirely";
  const r1 = compareCaptions(nat, changed);
  assert.equal(r1.verdict, "text-diff");
  assert.deepEqual(r1.segments.firstDiff, { idx: 2, native: nat.segments[2].text, brain: "something else entirely" });
  assert.ok(r1.segments.textSimilarity < 1 && r1.segments.textSimilarity > 0.5);
  const shifted = structuredClone(b);
  for (const s of shifted.segments!) s.start_ms += 40;
  assert.equal(compareCaptions(nat, shifted).verdict, "timing-diff");
  assert.equal(compareCaptions(nat, shifted, { timingToleranceMs: 50 }).verdict, "match");
  const shorter = structuredClone(b);
  shorter.segments!.pop();
  const r3 = compareCaptions(nat, shorter);
  assert.equal(r3.verdict, "text-diff");
  assert.equal(r3.segments.nativeOnly, 1);
  assert.equal(r3.segments.brainOnly, 0);
});

test("status-level comparisons: both no-captions, restricted vs restricted, native-only, brain-only, native retry", async () => {
  const noCaps = await nativeFor("no-captions");
  assert.equal(compareCaptions(noCaps, { video_id: VID, status: "no-captions", segments: [] }).verdict, "both-empty");
  const priv = await nativeFor("private");
  const rp = compareCaptions(priv, { video_id: VID, status: "restricted", segments: [] });
  assert.equal(rp.verdict, "both-empty");
  assert.equal(rp.statusMatch, true);
  assert.equal(compareCaptions(priv, { video_id: VID, status: "no-captions", segments: [] }).verdict, "status-diff");
  const ok = await nativeFor("manual-en");
  assert.equal(compareCaptions(ok, null).verdict, "native-only");
  assert.equal(compareCaptions(ok, { video_id: VID, status: "retry", segments: [] }).verdict, "native-only");
  const bot = await nativeFor("bot-check");
  assert.equal(compareCaptions(bot, brainDict(VID, "manual-en")).verdict, "native-error");
  assert.equal(compareCaptions(noCaps, brainDict(VID, "manual-en")).verdict, "brain-only");
});

test("runCaptionShadow: totals and an overall verdict over several videos", async () => {
  const outcomes: Record<string, CaptionOutcome> = { aaaaaaaaaaa: await nativeFor("manual-en", "aaaaaaaaaaa"), bbbbbbbbbbb: await nativeFor("no-captions", "bbbbbbbbbbb") };
  const brains: Record<string, BrainTranscriptLike> = { aaaaaaaaaaa: brainDict("aaaaaaaaaaa", "manual-en"), bbbbbbbbbbb: { video_id: "bbbbbbbbbbb", status: "no-captions", segments: [] } };
  const rep = await runCaptionShadow({ videos: ["aaaaaaaaaaa", "bbbbbbbbbbb"], runNative: async (id) => outcomes[id], brain: (id) => brains[id] });
  assert.equal(rep.schema, CAPTION_SHADOW_SCHEMA);
  assert.equal(rep.readOnly, true);
  assert.equal(rep.verdict, "match");
  assert.equal(rep.totals.match, 1);
  assert.equal(rep.totals["both-empty"], 1);
  const rep2 = await runCaptionShadow({ videos: ["aaaaaaaaaaa"], runNative: async (id) => outcomes[id], brain: () => null });
  assert.equal(rep2.verdict, "diff");
});

test("helpers: jaccard and the TranscriptSegment shape check", async () => {
  assert.equal(jaccard("a b c", "a b c"), 1);
  assert.equal(jaccard("", ""), 1);
  assert.equal(jaccard("a b", "c d"), 0);
  const nat = await nativeFor("manual-en");
  assert.equal(segmentShapeOk(VID, nat.segments), true);
  const bad = structuredClone(nat.segments);
  bad[1].anchor = "s0007";
  assert.equal(segmentShapeOk(VID, bad), false);
});

// --- read-only proof ---------------------------------------------------------------------------------------------------------------------
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) {
        out.push("d " + p);
        walk(p);
      } else out.push("f " + p + " " + st.size + " " + st.mtimeMs);
    }
  };
  walk(dir);
  return out;
}

test("read-only: full shadow runs (pure methods + fake yt-dlp, success, diffs, failures) create and change nothing on disk, vault or data/", async () => {
  const work = mkdtempSync(join(tmpdir(), "b4-shadow-ro-"));
  const side = mkdtempSync(join(tmpdir(), "b4-shadow-side-"));
  const vault = join(work, "vault");
  mkdirSync(join(vault, "30 Resources", "YouTube"), { recursive: true });
  writeFileSync(join(vault, "30 Resources", "YouTube", "note.md"), "keep me");
  writeFileSync(join(work, "state.sqlite"), "state");
  const fake = join(side, "yt-dlp");
  copyFileSync(new URL("fake-yt-dlp.mjs", FX), fake);
  chmodSync(fake, 0o755);
  const ytTmp = join(side, "tmp");
  mkdirSync(ytTmp);
  const dataDir = new URL("../../../data/", import.meta.url).pathname;
  const dataBefore = snapshot(dataDir);
  const before = snapshot(work);
  const cwd = process.cwd();
  const srv = await startCaptionServer();
  const players = JSON.parse(fx("players.json")) as Array<{ name: string; player: unknown }>;
  srv.routes.set("POST /youtubei/v1/player", { body: JSON.stringify(players[0].player).replaceAll("VIDEOID", VID) });
  srv.routes.set("GET /api/timedtext", { body: fx("manual.json3") });
  srv.routes.set("GET /watch", { status: 429, body: "slow" });
  try {
    process.chdir(work);
    const y = new YtDlpAdapter({ binary: fake, tmpBase: ytTmp });
    const run = (id: string) => runCaptionChain(id, { origin: srv.origin, methods: ["yt-dlp", "watch-page", "innertube", "timedtext"] }, { gate: gate(), policy: b3Policy, ytdlp: y });
    const rep = await runCaptionShadow({ videos: ["fxManual001", "fxPrivate01", "fxRateLim01", VID], runNative: run, brain: (id) => (id === VID ? brainDict(VID, "manual-en") : null) });
    assert.equal(rep.rows.length, 4);
    assert.deepEqual(snapshot(work), before);
    assert.deepEqual(snapshot(dataDir), dataBefore);
    assert.deepEqual(readdirSync(ytTmp), [], "yt-dlp temp folders are gone");
    assert.equal(readFileSync(join(vault, "30 Resources", "YouTube", "note.md"), "utf8"), "keep me");
  } finally {
    process.chdir(cwd);
    await srv.close();
    rmSync(work, { recursive: true, force: true });
    rmSync(side, { recursive: true, force: true });
  }
});

// --- shadow only: nothing in NuzeHub uses the B4 modules yet; hygiene ----------------------------------------------------------------------
const here = new URL(".", import.meta.url).pathname;
const B4 = ["captions-parse.ts", "captions-chain.ts", "captions-ytdlp.ts", "captions-shadow.ts"];
test("nothing in NuzeHub imports the B4 caption modules yet (server, port, adapter, AUT, CLI, components, other modules)", () => {
  const own = new Set([...B4, "captions-parse.test.ts", "captions-chain.test.ts", "captions-ytdlp.test.ts", "captions-shadow.test.ts", "native-engine.ts", "native-adapter.ts", "native-engine.test.ts", "native-adapter.test.ts"]); // Stage B9: the native engine (NUZEHUB_YT_ENGINE=native) is the sanctioned user
  const root = here + "../../";
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js)$/.test(name) && !own.has(name) && /from\s+["'][^"']*captions-(parse|chain|ytdlp|shadow)/.test(readFileSync(p, "utf8"))) hits.push(p);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
  const server = readFileSync(here + "../host/youtube.server.ts", "utf8");
  assert.ok(!/captions-/.test(server));
});

test("the B4 files carry no secrets, IPs (other than loopback), MACs, e-mail (other than the MIT author line) or personal paths", () => {
  const PATH_PARTS = ["/" + "Users/", "/" + "home/", "/" + "Volumes/", "C:" + "\\"];
  const files = [...B4, "captions-parse.test.ts", "captions-chain.test.ts", "captions-ytdlp.test.ts", "captions-shadow.test.ts"].map((f) => here + f);
  const fxDir = new URL("../../../fixtures/youtube-captions/", import.meta.url).pathname;
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk(fxDir);
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const bad of PATH_PARTS) assert.ok(!text.includes(bad), f + ": personal path " + bad);
    const ips = (text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) ?? []).filter((ip) => ip !== "127.0.0.1");
    assert.deepEqual(ips, [], f + ": IP address");
    assert.ok(!/\b[0-9a-f]{2}(:[0-9a-f]{2}){5}\b/i.test(text), f + ": MAC address");
    assert.ok(!new RegExp("AIza[0-9A-Za-z_-]{30,}|ya29\\.[0-9A-Za-z_-]{20,}|-----" + "BEGIN|sk-[A-Za-z0-9]{20,}").test(text), f + ": secret");
    const mails = (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []).filter((m) => m !== "davidprush@gmail.com");
    assert.deepEqual(mails, [], f + ": e-mail");
  }
});
