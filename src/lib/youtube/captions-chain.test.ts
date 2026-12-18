// Stage B4: the native caption chain (innertube / watch-page / timedtext) through the real Stage B3 CooldownController, against a
// loopback server, cross-checked with Second Brain 1.6.8 fetchers.py outcomes. MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CAPTION_METHODS, DEFAULT_CAPTION_SETTINGS, extractPlayerResponse, fetchKeyFor, planCaptionChain, resolveCaptionSettings, runCaptionChain, terminalKind,
  type CaptionDeps, type CaptionOutcome, type CaptionSettings, type FetchLike,
} from "./captions-chain.ts";
import { CooldownController, MemoryCooldownStore, JsonFileCooldownStore, b3Policy, makeFailure } from "../../../fixtures/youtube-captions/b3-gate.ts";
import { startCaptionServer, type CaptionServer } from "../../../fixtures/youtube-captions/caption-server.ts";

const FX = new URL("../../../fixtures/youtube-captions/", import.meta.url);
const fx = (name: string) => readFileSync(new URL(name, FX), "utf8");
type Player = { name: string; player: Record<string, unknown>; timedtext?: string; timedtextBody?: string };
const PLAYERS = JSON.parse(fx("players.json")) as Player[];
const SB_PLAYERS = JSON.parse(fx("expected/players.sb.json")) as Record<string, { status: string; lang?: string; auto?: boolean; segments?: Array<[number, number | null, string]>; kind?: string; cooldown?: boolean; final?: boolean; waiting?: boolean; meta?: Record<string, unknown> }>;
const VID = "fxPlayer001";
const MIN = 60_000;

let srv: CaptionServer;
before(async () => {
  srv = await startCaptionServer();
});
after(async () => {
  await srv.close();
});
function reset() {
  srv.routes.clear();
  srv.hits.length = 0;
}
const playerJson = (p: Player, vid = VID) => JSON.stringify(p.player).replaceAll("VIDEOID", vid);
const watchHtml = (p: Player, vid = VID) => "<!DOCTYPE html><html><head><title>x</title></head><body><script>var ytInitialPlayerResponse = " + playerJson(p, vid) + ";var meta = {\"a\":\"}\"};<\/script></body></html>";
const timedBody = (p: Player) => (p.timedtextBody !== undefined ? p.timedtextBody : p.timedtext ? fx(p.timedtext) : "");
function serve(p: Player, vid = VID) {
  srv.routes.set("POST /youtubei/v1/player", { body: playerJson(p, vid) });
  srv.routes.set("GET /watch", { body: watchHtml(p, vid), type: "text/html" });
  srv.routes.set("GET /api/timedtext", { body: timedBody(p) });
}
const gate = (cfg: ConstructorParameters<typeof CooldownController>[0] = {}, store = new MemoryCooldownStore()) => new CooldownController({ minIntervalMs: 0, jitterMs: 0, ...cfg }, { store, random: () => 0 });
const settings = (s: CaptionSettings = {}): CaptionSettings => ({ origin: srv.origin, timeoutMs: { innertube: 2000, "watch-page": 2000, timedtext: 2000 }, ...s });
const deps = (g: CooldownController, extra: Partial<CaptionDeps> = {}): CaptionDeps => ({ gate: g, policy: b3Policy, ytdlp: null, ...extra });
const rows = (o: CaptionOutcome) => o.segments.map((s) => [s.start_ms, s.end_ms, s.text]);
const sbRows = (segs: Array<[number, number | null, string]>) => segs.map(([a, b, t]) => [a, b ?? a, t]);

// --- 1. innertube vs Second Brain InnertubeFetcher on every player fixture --------------------------------------------------------------------
for (const p of PLAYERS) {
  test("innertube matches Second Brain fetchers.py on fixture '" + p.name + "' (" + SB_PLAYERS[p.name].status + ")", async () => {
    reset();
    serve(p);
    const g = gate();
    const o = await runCaptionChain(VID, settings({ methods: ["innertube"], innertubeClient: "WEB" }), deps(g)); // Second Brain's client (B9 default is ANDROID -> IOS)
    const want = SB_PLAYERS[p.name];
    const health = g.toFetcherHealth(fetchKeyFor("innertube"));
    if (want.status === "done") {
      assert.equal(o.status, "done");
      assert.equal(o.kind, "ok");
      assert.equal(o.language, want.lang);
      assert.equal(o.captions, want.auto ? "auto" : "manual");
      assert.equal(o.source, "innertube");
      assert.deepEqual(rows(o), sbRows(want.segments!));
      assert.equal(o.requests, 2);
      assert.deepEqual(o.tried, ["innertube: ok"]);
      if (want.meta && Object.keys(want.meta).length) assert.deepEqual(o.meta, want.meta);
      assert.equal(health.failures, 0);
    } else if (want.status === "fall-through") {
      assert.equal(o.status, "retry");
      assert.match(o.error, /^every transcript fetcher failed: innertube: /);
      assert.equal(o.attempts[0].result, "failed");
      assert.equal(health.cooling_down, want.cooldown === true, "cool-down only for rate limits / bot checks");
      assert.equal(health.failures, 1);
      assert.equal(o.kind, want.cooldown ? "bot_check" : "error");
    } else {
      assert.equal(o.status, want.status);
      assert.equal(o.final, want.final === true);
      if (want.waiting) assert.match(o.error, /^waiting-for-vod: /);
      assert.equal(health.failures, 0, "a video-specific outcome never counts against the method");
      assert.equal(health.cooling_down, false);
    }
  });
}

test("the finer outcome kinds: private, members_only, age_restricted, restricted, unavailable, upcoming, live, no_captions", async () => {
  const want: Record<string, string> = { private: "private", "members-only": "members_only", "age-restricted": "age_restricted", "age-check-required": "age_restricted", "content-check": "restricted", deleted: "unavailable", unavailable: "unavailable", "premiere-offline": "upcoming", "upcoming-flag": "upcoming", "live-now": "live", "no-captions": "no_captions", "no-captions-empty-list": "no_captions" };
  for (const [name, kind] of Object.entries(want)) {
    reset();
    serve(PLAYERS.find((p) => p.name === name)!);
    const o = await runCaptionChain(VID, settings({ methods: ["innertube"] }), deps(gate()));
    assert.equal(o.kind, kind, name);
  }
  assert.equal(terminalKind(makeFailure("restricted", { message: "yt-dlp: subscriber_only (members only)" })), "members_only");
});

test("watch-page reads ytInitialPlayerResponse and reaches the same outcome as innertube on every fixture", async () => {
  for (const p of PLAYERS) {
    reset();
    serve(p);
    const a = await runCaptionChain(VID, settings({ methods: ["innertube"] }), deps(gate()));
    const b = await runCaptionChain(VID, settings({ methods: ["watch-page"] }), deps(gate()));
    assert.equal(b.status, a.status, p.name);
    assert.equal(b.kind, a.kind, p.name);
    assert.deepEqual(rows(b), rows(a), p.name);
    if (b.status === "done") assert.equal(b.source, "watch-page");
  }
  assert.equal(extractPlayerResponse("<html>nothing</html>"), null);
  assert.deepEqual(extractPlayerResponse("ytInitialPlayerResponse = {\"a\": \"{\\\"}\"};"), { a: "{\"}" });
  assert.deepEqual(extractPlayerResponse("x ytInitialPlayerResponse = {\"a\":{\"b\":\"}\"}};var y"), { a: { b: "}" } });
});

// --- 2. fall-through and the B3 gate ---------------------------------------------------------------------------------------------------------
const MANUAL = PLAYERS.find((p) => p.name === "manual-en")!;

test("429 on method 1 cools it down and the chain falls through to method 2; the next run makes 0 requests to the cooling method", async () => {
  reset();
  serve(MANUAL);
  srv.routes.set("POST /youtubei/v1/player", { status: 429, body: "Too Many Requests" });
  const g = gate({ backoffBaseMs: 15 * MIN });
  const o1 = await runCaptionChain(VID, settings({ methods: ["innertube", "watch-page"] }), deps(g));
  assert.equal(o1.status, "done");
  assert.equal(o1.method, "watch-page");
  assert.deepEqual(o1.tried.map((t) => t.split(":")[0]), ["innertube", "watch-page"]);
  assert.match(o1.tried[0], /^innertube: rate-limited: /);
  assert.equal(g.canRequest(fetchKeyFor("innertube")).allowed, false);
  assert.equal(g.toFetcherHealth(fetchKeyFor("innertube")).last_error_class, "rate-limited");
  const playerHits = srv.count("/youtubei/v1/player");
  assert.equal(playerHits, 1);
  const o2 = await runCaptionChain(VID, settings({ methods: ["innertube", "watch-page"] }), deps(g));
  assert.equal(o2.status, "done");
  assert.equal(o2.attempts[0].result, "cooling_down");
  assert.equal(o2.attempts[0].requests, 0);
  assert.equal(srv.count("/youtubei/v1/player"), playerHits, "0 requests to the cooling method");
});

test("bot check (LOGIN_REQUIRED ... not a bot) and a consent wall start a cool-down and fall through", async () => {
  reset();
  serve(MANUAL);
  srv.routes.set("POST /youtubei/v1/player", { body: playerJson(PLAYERS.find((p) => p.name === "bot-check")!) });
  srv.routes.set("GET /watch", { body: "<!DOCTYPE html><html><body><h1>Before you continue to YouTube</h1><form action=\"https://consent.youtube.com/save\"></form></body></html>", type: "text/html" });
  const g = gate();
  const o = await runCaptionChain(VID, settings(), deps(g));
  assert.equal(o.status, "done");
  assert.equal(o.method, "timedtext");
  assert.equal(o.attempts.find((a) => a.method === "innertube")!.errorClass, "bot-check");
  assert.equal(o.attempts.find((a) => a.method === "watch-page")!.errorClass, "bot-check");
  assert.equal(g.canRequest(fetchKeyFor("innertube")).allowed, false);
  assert.equal(g.canRequest(fetchKeyFor("watch-page")).allowed, false);
  assert.equal(o.attempts.find((a) => a.method === "yt-dlp")!.result, "unavailable-method");
});

test("a redirect to consent.youtube.com (final URL) is a bot check, never followed into a parse", async () => {
  const seen: string[] = [];
  const fake: FetchLike = async (url) => {
    seen.push(url);
    return { status: 200, url: "https://consent.youtube.com/m?continue=x", text: async () => "<html>consent</html>" };
  };
  const g = gate();
  const o = await runCaptionChain(VID, { methods: ["watch-page"] }, deps(g, { fetch: fake }));
  assert.equal(o.status, "retry");
  assert.equal(o.kind, "bot_check");
  assert.equal(seen.length, 1);
  assert.equal(g.toFetcherHealth(fetchKeyFor("watch-page")).cooling_down, true);
});

test("empty body (HTTP 200, nothing) is a method failure without a cool-down; the next method runs", async () => {
  reset();
  serve(MANUAL);
  srv.routes.set("POST /youtubei/v1/player", { body: "" });
  const g = gate();
  const o = await runCaptionChain(VID, settings({ methods: ["innertube", "watch-page"], innertubeClient: "WEB" }), deps(g)); // one client (B9's ANDROID -> IOS chain is tested below)
  assert.equal(o.method, "watch-page");
  assert.equal(o.attempts[0].errorClass, "empty-body");
  assert.equal(g.toFetcherHealth(fetchKeyFor("innertube")).cooling_down, false);
  assert.equal(g.toFetcherHealth(fetchKeyFor("innertube")).failures, 1);
});

test("timeout: a stalled server is cut off at the method's timeout and the chain moves on (kind timeout when nothing else works)", async () => {
  reset();
  srv.routes.set("POST /youtubei/v1/player", { hang: true });
  srv.routes.set("GET /watch", { hang: true });
  const g = gate();
  const t0 = Date.now();
  const o = await runCaptionChain(VID, settings({ methods: ["innertube", "watch-page"], timeoutMs: { innertube: 300, "watch-page": 300 } }), deps(g));
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(o.status, "retry");
  assert.equal(o.kind, "timeout");
  assert.deepEqual(o.attempts.map((a) => a.errorClass), ["timeout", "timeout"]);
  assert.equal(g.toFetcherHealth(fetchKeyFor("innertube")).cooling_down, false);
});

test("every method cooling down: status retry, kind cooling_down, retryAtMs set, and the server sees 0 requests", async () => {
  reset();
  serve(MANUAL);
  const g = gate();
  for (const m of CAPTION_METHODS) g.recordFailure(fetchKeyFor(m), makeFailure("rate-limited", { message: "seeded" }));
  const o = await runCaptionChain(VID, settings(), deps(g));
  assert.equal(o.status, "retry");
  assert.equal(o.kind, "cooling_down");
  assert.equal(o.requests, 0);
  assert.equal(srv.count(), 0);
  assert.ok(typeof o.retryAtMs === "number" && o.retryAtMs > Date.now());
  assert.deepEqual(o.tried, ["yt-dlp: yt-dlp not installed", "innertube: cooling down", "watch-page: cooling down", "timedtext: cooling down"]);
});

test("hourly cap per method: once innertube used its budget it is skipped (0 requests) and the next method serves the video", async () => {
  reset();
  serve(MANUAL);
  const g = gate({ perMethod: { [fetchKeyFor("innertube")]: { maxPerHour: 2 } } });
  const a = await runCaptionChain(VID, settings({ methods: ["innertube", "watch-page"] }), deps(g));
  assert.equal(a.method, "innertube");
  const before = srv.count("/youtubei/v1/player");
  const b = await runCaptionChain(VID, settings({ methods: ["innertube", "watch-page"] }), deps(g));
  assert.equal(b.method, "watch-page");
  assert.equal(b.attempts[0].result, "hourly_cap");
  assert.equal(srv.count("/youtubei/v1/player"), before);
});

test("a cool-down saved by one process holds for the next (JSON store): the new controller refuses innertube before any request", async () => {
  const dir = mkdtempSync(join(tmpdir(), "b4-cool-"));
  try {
    reset();
    serve(MANUAL);
    srv.routes.set("POST /youtubei/v1/player", { status: 429, body: "slow down" });
    const file = join(dir, "cooldown.json");
    const g1 = new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: new JsonFileCooldownStore(file) });
    await runCaptionChain(VID, settings({ methods: ["innertube"] }), deps(g1));
    const hits = srv.count();
    const g2 = new CooldownController({ minIntervalMs: 0, jitterMs: 0 }, { store: new JsonFileCooldownStore(file) });
    const o = await runCaptionChain(VID, settings({ methods: ["innertube"] }), deps(g2));
    assert.equal(o.kind, "cooling_down");
    assert.equal(srv.count(), hits);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("terminal video outcomes stop the chain at once: private / deleted / live never reach method 2; no-captions too", async () => {
  for (const name of ["private", "deleted", "premiere-offline", "no-captions"]) {
    reset();
    serve(PLAYERS.find((p) => p.name === name)!);
    srv.routes.set("GET /watch", { body: watchHtml(MANUAL), type: "text/html" });
    const o = await runCaptionChain(VID, settings({ methods: ["innertube", "watch-page", "timedtext"] }), deps(gate()));
    assert.equal(o.method, "innertube", name);
    assert.equal(srv.count("/watch"), 0, name);
    assert.equal(srv.count("/api/timedtext"), 0, name);
  }
});

// --- 3. settings ------------------------------------------------------------------------------------------------------------------------------
test("settings: reordering methods changes who goes first; a disabled method is never asked; unknown names are reported", async () => {
  reset();
  serve(MANUAL);
  const o = await runCaptionChain(VID, settings({ methods: ["watch-page", "innertube", "bogus"] }), deps(gate()));
  assert.equal(o.method, "watch-page");
  assert.equal(srv.count("/youtubei/v1/player"), 0);
  assert.deepEqual(o.attempts[0], { method: "bogus", result: "unknown-method", detail: "unknown method", requests: 0, errorClass: null, elapsedMs: 0 });
  reset();
  serve(MANUAL);
  const o2 = await runCaptionChain(VID, settings({ enabled: { innertube: false, "watch-page": false } }), deps(gate()));
  assert.equal(o2.method, "timedtext");
  assert.equal(srv.count("/youtubei/v1/player") + srv.count("/watch"), 0);
  assert.deepEqual(o2.attempts.map((a) => a.method + "=" + a.result), ["yt-dlp=unavailable-method", "innertube=disabled", "watch-page=disabled", "timedtext=ok"]);
  reset();
  const o3 = await runCaptionChain(VID, settings({ enabled: { innertube: false, "watch-page": false, timedtext: false } }), deps(gate()));
  assert.equal(o3.status, "retry");
  assert.equal(srv.count(), 0);
});

test("planCaptionChain is read-only and explains the order (disabled, not installed, cooling down)", () => {
  const g = gate();
  g.recordFailure(fetchKeyFor("watch-page"), makeFailure("bot-check"));
  const plan = planCaptionChain({ methods: ["timedtext", "watch-page", "yt-dlp", "innertube"], enabled: { innertube: false } }, { gate: g, ytdlp: null });
  assert.deepEqual(plan, [
    { method: "timedtext", runs: true, why: "" },
    { method: "watch-page", runs: false, why: "cooling down" },
    { method: "yt-dlp", runs: false, why: "yt-dlp not installed" },
    { method: "innertube", runs: false, why: "disabled" },
  ]);
  assert.equal(g.used(), 0);
});

test("resolveCaptionSettings: defaults match Second Brain (languages en, en-US, en-GB; manual first); bad values fall back", () => {
  const d = resolveCaptionSettings();
  assert.deepEqual(d.languages, ["en", "en-US", "en-GB"]);
  assert.deepEqual(d.methods, ["yt-dlp", "innertube", "watch-page", "timedtext"]);
  assert.equal(d.preferManual, true);
  assert.equal(d.origin, "https://www.youtube.com");
  const r = resolveCaptionSettings({ languages: ["fr", "not a lang", "fr", "pt-BR"], origin: "http://example.com", methods: ["timedtext", "timedtext"], timeoutMs: { innertube: -1, timedtext: 5 } });
  assert.deepEqual(r.languages, ["fr", "pt-BR"]);
  assert.equal(r.origin, "https://www.youtube.com", "plain http only for loopback");
  assert.deepEqual(r.methods, ["timedtext"]);
  assert.equal(r.timeoutMs.innertube, DEFAULT_CAPTION_SETTINGS.timeoutMs.innertube);
  assert.equal(r.timeoutMs.timedtext, 5);
  assert.deepEqual(resolveCaptionSettings({ languages: [] }).languages, ["en", "en-US", "en-GB"]);
});

test("innertubeClient setting (Stage B9): ANDROID by default, IOS / WEB when chosen; anything else falls back to ANDROID", async () => {
  const seen: string[] = [];
  reset();
  serve(MANUAL);
  srv.routes.set("POST /youtubei/v1/player", ({ body }) => {
    seen.push(JSON.parse(body).context.client.clientName);
    return { body: playerJson(MANUAL) };
  });
  for (const ic of [undefined, "android", "IOS", "WEB", "TV"]) {
    const o = await runCaptionChain(VID, settings({ methods: ["innertube"], innertubeClient: ic }), deps(gate()));
    assert.equal(o.status, "done");
  }
  assert.deepEqual(seen, ["ANDROID", "ANDROID", "IOS", "WEB", "ANDROID"]);
  assert.equal(resolveCaptionSettings().innertubeClient, "ANDROID");
  assert.deepEqual(resolveCaptionSettings().innertubeClients, ["ANDROID", "IOS"], "IOS is the fallback after ANDROID");
  assert.deepEqual(resolveCaptionSettings({ innertubeClient: "WEB" }).innertubeClients, ["WEB"], "WEB alone = Second Brain's exact behaviour");
  assert.deepEqual(resolveCaptionSettings({ innertubeClient: "IOS" }).innertubeClients, ["IOS"]);
  assert.deepEqual(resolveCaptionSettings({ innertubeClient: "web", innertubeFallback: ["android", "bogus", "IOS"] }).innertubeClients, ["WEB", "ANDROID", "IOS"]);
  assert.deepEqual(resolveCaptionSettings({ innertubeFallback: [] }).innertubeClients, ["ANDROID"], "an empty fallback list switches the fallback off");
});

test("innertube client chain (Stage B9): ANDROID unplayable ('page needs to be reloaded') -> IOS serves the captions in the same method attempt", async () => {
  const seen: string[] = [];
  reset();
  serve(MANUAL);
  srv.routes.set("POST /youtubei/v1/player", ({ body }) => {
    const c = JSON.parse(body).context.client.clientName;
    seen.push(c);
    if (c === "ANDROID") return { body: JSON.stringify({ playabilityStatus: { status: "UNPLAYABLE", reason: "The page needs to be reloaded." } }) };
    return { body: playerJson(MANUAL) };
  });
  const o = await runCaptionChain(VID, settings({ methods: ["innertube"] }), deps(gate()));
  assert.equal(o.status, "done");
  assert.equal(o.source, "innertube");
  assert.deepEqual(seen, ["ANDROID", "IOS"]);
  assert.equal(o.attempts.length, 1, "one innertube attempt");
  assert.equal(o.attempts[0].result, "ok");
});

test("innertube client chain (Stage B9): a rate limit on ANDROID stops at once (no IOS request), and WEB alone never falls back", async () => {
  const seen: string[] = [];
  reset();
  serve(MANUAL);
  srv.routes.set("POST /youtubei/v1/player", ({ body }) => {
    seen.push(JSON.parse(body).context.client.clientName);
    return { status: 429, body: "Too Many Requests", type: "text/plain" };
  });
  const o = await runCaptionChain(VID, settings({ methods: ["innertube"] }), deps(gate()));
  assert.equal(o.status, "retry");
  assert.deepEqual(seen, ["ANDROID"], "politeness first: no second client after a 429");
  seen.length = 0;
  srv.routes.set("POST /youtubei/v1/player", ({ body }) => {
    seen.push(JSON.parse(body).context.client.clientName);
    return { body: JSON.stringify({ playabilityStatus: { status: "UNPLAYABLE", reason: "The page needs to be reloaded." } }) };
  });
  const w = await runCaptionChain(VID, settings({ methods: ["innertube"], innertubeClient: "WEB" }), deps(gate()));
  assert.equal(w.status, "retry");
  assert.deepEqual(seen, ["WEB"]);
});

test("language preference and preferManual reach the track choice", async () => {
  reset();
  serve(MANUAL);
  const a = await runCaptionChain(VID, settings({ methods: ["innertube"], preferManual: false }), deps(gate()));
  assert.equal(a.captions, "auto");
  assert.match(srv.hits.filter((h) => h.path === "/api/timedtext").pop()!.query, /kind=asr/);
  reset();
  serve(MANUAL);
  const b = await runCaptionChain(VID, settings({ methods: ["innertube"], languages: ["de"] }), deps(gate()));
  assert.equal(b.language, "de");
  assert.equal(b.captions, "manual");
});

test("bare timedtext: tries each preferred language in order, empty bodies fall through, all empty = method failure", async () => {
  reset();
  srv.routes.set("GET /api/timedtext", ({ query }) => (query.get("lang") === "en-US" ? { body: fx("manual.json3") } : { body: "" }));
  const o = await runCaptionChain(VID, settings({ methods: ["timedtext"] }), deps(gate()));
  assert.equal(o.status, "done");
  assert.equal(o.language, "en-US");
  assert.equal(o.requests, 2);
  reset();
  srv.routes.set("GET /api/timedtext", { body: "" });
  const g = gate();
  const o2 = await runCaptionChain(VID, settings({ methods: ["timedtext"] }), deps(g));
  assert.equal(o2.status, "retry");
  assert.equal(o2.requests, 3);
  assert.equal(o2.attempts[0].errorClass, "empty-body");
});

test("a caption track URL that is not on YouTube (or the configured origin) is refused without a request", async () => {
  const seen: string[] = [];
  const player = { playabilityStatus: { status: "OK" }, videoDetails: {}, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "https://tracker.example.net/api/timedtext?v=x", languageCode: "en" }] } } };
  const fake: FetchLike = async (url) => {
    seen.push(url);
    return { status: 200, text: async () => JSON.stringify(player) };
  };
  const o = await runCaptionChain(VID, { methods: ["innertube"], innertubeClient: "WEB" }, deps(gate(), { fetch: fake })); // one client
  assert.equal(o.status, "retry");
  assert.match(o.error, /not on YouTube/);
  assert.deepEqual(seen, ["https://www.youtube.com/youtubei/v1/player?prettyPrint=false"]);
});

test("an invalid video id makes no request at all", async () => {
  reset();
  const o = await runCaptionChain("../etc/pass", settings(), deps(gate()));
  assert.equal(o.status, "error");
  assert.equal(o.final, true);
  assert.equal(o.requests, 0);
  assert.equal(srv.count(), 0);
});

test("the outcome carries no secrets: error text from the network is scrubbed by the B3 policy", async () => {
  reset();
  srv.routes.set("POST /youtubei/v1/player", { status: 403, body: "forbidden" });
  const o = await runCaptionChain(VID, settings({ methods: ["innertube"] }), deps(gate()));
  assert.equal(o.attempts[0].errorClass, "auth");
  assert.ok(!/key=|token=/.test(JSON.stringify(o)));
});
