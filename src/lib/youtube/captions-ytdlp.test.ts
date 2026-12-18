// Stage B4: the OPTIONAL yt-dlp adapter: absent = skipped cleanly; a fake yt-dlp for every outcome, cross-checked with Second Brain
// 1.6.8 YtDlpFetcher on the same fake; temp folders always removed. MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectYtDlp, YtDlpAdapter } from "./captions-ytdlp.ts";
import { fetchKeyFor, runCaptionChain, type CaptionDeps } from "./captions-chain.ts";
import { CooldownController, MemoryCooldownStore, b3Policy } from "../../../fixtures/youtube-captions/b3-gate.ts";
import { startCaptionServer, type CaptionServer } from "../../../fixtures/youtube-captions/caption-server.ts";

const FX = new URL("../../../fixtures/youtube-captions/", import.meta.url);
const fx = (name: string) => readFileSync(new URL(name, FX), "utf8");
const SB = JSON.parse(fx("expected/ytdlp.sb.json")) as Record<string, { status: string; lang?: string; auto?: boolean; source?: string; segments?: Array<[number, number | null, string]>; kind?: string; cooldown?: boolean; final?: boolean; meta?: Record<string, unknown> }>;

let work: string;
let bin: string;
let empty: string;
let tmpBase: string;
let logFile: string;
let fake: string;
before(() => {
  work = mkdtempSync(join(tmpdir(), "b4-ytdlp-"));
  bin = join(work, "bin");
  empty = join(work, "empty-bin");
  tmpBase = join(work, "tmp");
  for (const d of [bin, empty, tmpBase]) mkdirSync(d);
  fake = join(bin, "yt-dlp");
  copyFileSync(new URL("fake-yt-dlp.mjs", FX), fake);
  chmodSync(fake, 0o755);
  logFile = join(work, "calls.log");
  process.env.FAKE_YTDLP_LOG = logFile;
});
after(() => {
  delete process.env.FAKE_YTDLP_LOG;
  rmSync(work, { recursive: true, force: true });
});
const gate = () => new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: new MemoryCooldownStore(), random: () => 0 });
const adapter = () => new YtDlpAdapter({ binary: fake, tmpBase, timeoutMs: 20_000 });
const deps = (g: CooldownController, y: YtDlpAdapter | null): CaptionDeps => ({ gate: g, policy: b3Policy, ytdlp: y });
const calls = () => (existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

test("absent: no yt-dlp on PATH and none configured -> detect null, available false, no error", () => {
  assert.equal(detectYtDlp({ pathEnv: empty }), null);
  assert.equal(detectYtDlp({ pathEnv: "" }), null);
  assert.equal(detectYtDlp({ binary: join(empty, "yt-dlp") }), null);
  const a = new YtDlpAdapter({ pathEnv: empty });
  assert.equal(a.binary, null);
  assert.equal(a.available(), false);
});

test("absent: the chain skips yt-dlp cleanly and the pure TypeScript methods still deliver the captions", async () => {
  const srv: CaptionServer = await startCaptionServer();
  try {
    srv.routes.set("GET /api/timedtext", { body: fx("manual.json3") });
    const o = await runCaptionChain("abcdefghijk", { origin: srv.origin, methods: ["yt-dlp", "timedtext"] }, deps(gate(), new YtDlpAdapter({ pathEnv: empty })));
    assert.equal(o.status, "done");
    assert.equal(o.method, "timedtext");
    assert.deepEqual(o.tried, ["yt-dlp: yt-dlp not installed", "timedtext: ok"]);
    assert.equal(o.attempts[0].result, "unavailable-method");
    assert.equal(o.attempts[0].requests, 0);
  } finally {
    await srv.close();
  }
});

test("this machine's own PATH: whatever is there, detection never throws (the A3 sandbox has no yt-dlp at all)", () => {
  const got = detectYtDlp();
  assert.ok(got === null || typeof got === "string");
  assert.equal(new YtDlpAdapter({ pathEnv: process.env.PATH ?? "" }).available(), got !== null);
});

test("detection: found on PATH; an explicit binary must be absolute and executable; a non-executable file is ignored", () => {
  assert.equal(detectYtDlp({ pathEnv: empty + ":" + bin }), fake);
  assert.equal(detectYtDlp({ pathEnv: "relative/dir:" + bin }), fake);
  assert.equal(detectYtDlp({ binary: fake }), fake);
  assert.equal(detectYtDlp({ binary: "yt-dlp" }), null);
  const plain = join(work, "not-exec");
  writeFileSync(plain, "#!/bin/sh\n");
  chmodSync(plain, 0o644);
  assert.equal(detectYtDlp({ binary: plain }), null);
  assert.equal(detectYtDlp({ binary: bin }), null, "a folder is not a binary");
});

const IDS = Object.keys(SB);
for (const vid of IDS) {
  test("yt-dlp outcome for " + vid + " vs Second Brain YtDlpFetcher (" + SB[vid].status + (SB[vid].kind ? "/" + SB[vid].kind : "") + ")", async () => {
    const g = gate();
    const y = vid === "fxSlow00001" ? new YtDlpAdapter({ binary: fake, tmpBase }) : adapter();
    const s = vid === "fxSlow00001" ? { methods: ["yt-dlp"], timeoutMs: { "yt-dlp": 1500 } } : { methods: ["yt-dlp"] };
    const o = await runCaptionChain(vid, s, deps(g, y));
    const want = SB[vid];
    const health = g.toFetcherHealth(fetchKeyFor("yt-dlp"));
    if (vid === "fxAgeGate01") {
      // deliberate: Second Brain's ytdlp.py treats "Sign in to confirm your age" as a bot check ("confirm you" + "r age");
      // B3's classifyMessage checks the age gate first, so it is a restricted video (no cool-down), as fetchers.py intends.
      assert.equal(want.status, "fall-through");
      assert.equal(o.status, "restricted");
      assert.equal(o.kind, "age_restricted");
      assert.equal(health.cooling_down, false);
      return;
    }
    if (want.status === "done") {
      assert.equal(o.status, "done");
      assert.equal(o.language, want.lang);
      assert.equal(o.captions, want.auto ? "auto" : "manual");
      assert.equal(o.source, want.source);
      assert.deepEqual(o.segments.map((x) => [x.start_ms, x.end_ms, x.text]), want.segments!.map(([a, b, t]) => [a, b ?? a, t]));
      assert.deepEqual(o.meta, want.meta);
    } else if (want.status === "fall-through") {
      assert.equal(o.status, "retry");
      assert.equal(health.cooling_down, want.cooldown === true, "cool-down only for 429 / bot check");
      assert.equal(o.kind, vid === "fxSlow00001" ? "timeout" : vid === "fxRateLim01" ? "rate_limited" : vid === "fxBotChk001" ? "bot_check" : "error");
    } else {
      assert.equal(o.status, want.status);
      assert.equal(o.final, want.final === true);
      assert.equal(health.failures, 0);
    }
    assert.equal(readdirSync(tmpBase).length, 0, "temp folder removed");
    if (y.lastTempDir) assert.equal(existsSync(y.lastTempDir), false);
  });
}

test("kinds from yt-dlp: private, members_only, unavailable (final), upcoming, live", async () => {
  const want: Record<string, [string, string]> = { fxPrivate01: ["restricted", "private"], fxMembers01: ["restricted", "members_only"], fxDeleted01: ["error", "unavailable"], fxLiveSoon1: ["retry", "upcoming"], fxLiveNow01: ["retry", "live"], fxNoCaps001: ["no-captions", "no_captions"] };
  for (const [vid, [status, kind]] of Object.entries(want)) {
    const o = await runCaptionChain(vid, { methods: ["yt-dlp"] }, deps(gate(), adapter()));
    assert.deepEqual([o.status, o.kind], [status, kind], vid);
  }
});

test("the second call for a listed-but-not-preferred track (French only): exactly 2 runs, both in fresh temp folders that are gone", async () => {
  writeFileSync(logFile, "");
  const y = adapter();
  const o = await runCaptionChain("fxFrench001", { methods: ["yt-dlp"] }, deps(gate(), y));
  assert.equal(o.language, "fr");
  assert.equal(y.runs, 2);
  const c = calls();
  assert.equal(c.length, 2);
  assert.deepEqual(c.map((x) => x.langs), [["en", "en-US", "en-GB"], ["fr"]]);
  for (const x of c) {
    assert.equal(x.tmpdir, x.dir, "TMPDIR is the private folder");
    assert.equal(x.cwd.replace(/^\/private/, ""), x.dir.replace(/^\/private/, ""), "cwd is the private folder");
    assert.ok(x.dir.startsWith(tmpBase));
    assert.equal(existsSync(x.dir), false, "removed with the stray file yt-dlp left in it");
  }
});

test("timeout: a hanging yt-dlp is killed at the method timeout, the chain moves on, the temp folder is removed", async () => {
  const srv = await startCaptionServer();
  try {
    srv.routes.set("GET /api/timedtext", { body: fx("manual.json3") });
    const y = new YtDlpAdapter({ binary: fake, tmpBase });
    const t0 = Date.now();
    const o = await runCaptionChain("fxSlow00001", { origin: srv.origin, methods: ["yt-dlp", "timedtext"], timeoutMs: { "yt-dlp": 800 } }, deps(gate(), y));
    assert.ok(Date.now() - t0 < 10_000);
    assert.equal(o.method, "timedtext");
    assert.equal(o.attempts[0].errorClass, "timeout");
    assert.equal(readdirSync(tmpBase).length, 0);
  } finally {
    await srv.close();
  }
});

test("429 from yt-dlp cools the method down: the next run does not start yt-dlp at all", async () => {
  const g = gate();
  const y = adapter();
  const o1 = await runCaptionChain("fxRateLim01", { methods: ["yt-dlp"] }, deps(g, y));
  assert.equal(o1.kind, "rate_limited");
  assert.equal(y.runs, 1);
  const o2 = await runCaptionChain("fxManual001", { methods: ["yt-dlp"] }, deps(g, y));
  assert.equal(o2.kind, "cooling_down");
  assert.equal(y.runs, 1, "0 runs while cooling");
});

test("argv: captions and info JSON only (never media, never browser cookies); only YouTube watch URLs are accepted", async () => {
  const argv = YtDlpAdapter.argv("https://www.youtube.com/watch?v=abcdefghijk", ["en", "fr"], "/x");
  assert.ok(argv.includes("--skip-download") && argv.includes("--write-subs") && argv.includes("--write-auto-subs") && argv.includes("--no-playlist"));
  assert.ok(!argv.some((a) => /cookies|^-f$|--extract-audio|^-x$/.test(a)));
  assert.equal(argv[argv.length - 2], "--");
  const y = adapter();
  const r = await y.subs("https://evil.example/watch?v=abcdefghijk", ["en"], {});
  assert.match(String(r.spawnError), /refused/);
  assert.equal(y.runs, 0);
});

test("a binary that disappears after detection is reported, never thrown", async () => {
  const gone = join(work, "gone-bin");
  mkdirSync(gone);
  const g2 = join(gone, "yt-dlp");
  copyFileSync(fake, g2);
  chmodSync(g2, 0o755);
  const y = new YtDlpAdapter({ binary: g2, tmpBase });
  rmSync(gone, { recursive: true, force: true });
  assert.equal(y.available(), false);
  const o = await runCaptionChain("fxManual001", { methods: ["yt-dlp"] }, deps(gate(), y));
  assert.equal(o.attempts[0].result, "unavailable-method");
});
