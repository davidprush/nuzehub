// Stage B3: cooldown and politeness core (errors, per-method exponential cool-down, hourly cap, jitter, the gate). MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  backoffLadder,
  backoffMs,
  classifyBody,
  classifyHttp,
  classifyMessage,
  classifyPlayability,
  classifyThrown,
  classifyTranscriptApiError,
  classifyUrl,
  configFromRateSettings,
  CooldownController,
  emptyState,
  ERROR_CLASSES,
  fetchKey,
  isValidMethod,
  makeFailure,
  MemoryCooldownStore,
  parseRetryAfter,
  RATE_DEFAULTS,
  sanitizeState,
  scrubMessage,
  YtNetError,
  YT_METHODS,
  HOUR_MS,
  type CooldownConfig,
  type CooldownDeps,
  type YtErrorClass,
  type YtFailure,
} from "./cooldown.ts";
import { backoffText, pausedMessage } from "./queue.ts";
import type { FetcherHealth } from "./types.ts";
import { startLoopback, type Loopback } from "../../../fixtures/youtube-cooldown/loopback.ts";

const T0 = Date.UTC(2026, 11, 12, 15, 0, 0);
const SEC = 1000;
const MIN = 60 * SEC;

function fakeClock(start = T0) {
  let t = start;
  const sleeps: number[] = [];
  return {
    now: () => t,
    advance: (ms: number) => void (t += ms),
    set: (v: number) => void (t = v),
    sleeps,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}
type Clock = ReturnType<typeof fakeClock>;
function make(cfg: CooldownConfig = {}, deps: CooldownDeps = {}, clock: Clock = fakeClock()) {
  const c = new CooldownController({ minIntervalMs: 0, jitterMs: 0, ...cfg }, { now: clock.now, sleep: clock.sleep, random: () => 0, ...deps });
  return { c, clock };
}
/** a Lcg so "random" tests are repeatable */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let lb: Loopback;
before(async () => {
  lb = await startLoopback();
});
after(async () => {
  await lb.close();
});

const fetchPath = (p: string) => ({ signal }: { signal: AbortSignal }) => fetch(lb.url(p), { signal });

// --- typed errors from real HTTP responses (loopback) ---------------------------------------------------------------------------
type Row = { path: string; cls: YtErrorClass; sb: string; cooldown: boolean; retryable: boolean; scope?: "video" | "method"; expect?: "xml" | "json" | "any"; notFoundScope?: "video" | "method" };
const TABLE: Row[] = [
  { path: "/429", cls: "rate-limited", sb: "rate-limited", cooldown: true, retryable: true },
  { path: "/429-retry-120", cls: "rate-limited", sb: "rate-limited", cooldown: true, retryable: true },
  { path: "/429-captcha", cls: "bot-check", sb: "rate-limited", cooldown: true, retryable: true },
  { path: "/bot-check", cls: "bot-check", sb: "rate-limited", cooldown: true, retryable: true },
  { path: "/confirm-bot", cls: "bot-check", sb: "rate-limited", cooldown: true, retryable: true },
  { path: "/consent", cls: "bot-check", sb: "rate-limited", cooldown: true, retryable: true },
  { path: "/empty", cls: "empty-body", sb: "bad-payload", cooldown: false, retryable: true },
  { path: "/html-page", cls: "bad-payload", sb: "bad-payload", cooldown: false, retryable: true, expect: "xml" },
  { path: "/401", cls: "auth", sb: "auth", cooldown: false, retryable: false },
  { path: "/403", cls: "auth", sb: "auth", cooldown: false, retryable: false },
  { path: "/403-quota", cls: "quota", sb: "rate-limited", cooldown: true, retryable: true },
  { path: "/404", cls: "not-found", sb: "not-found", cooldown: false, retryable: false, scope: "video" },
  { path: "/410", cls: "unavailable", sb: "unavailable", cooldown: false, retryable: false, scope: "video" },
  { path: "/408", cls: "timeout", sb: "unreachable", cooldown: false, retryable: true },
  { path: "/418", cls: "http-error", sb: "error", cooldown: false, retryable: false },
  { path: "/500", cls: "transient", sb: "error", cooldown: false, retryable: true },
  { path: "/502", cls: "transient", sb: "error", cooldown: false, retryable: true },
  { path: "/503", cls: "transient", sb: "error", cooldown: false, retryable: true },
];
for (const row of TABLE) {
  test("typed error: " + row.path + " -> " + row.cls + " (Second Brain: " + row.sb + ", cool-down " + row.cooldown + ")", async () => {
    const before = lb.count();
    const { c } = make({ methods: ["rss"] });
    const r = await c.guardRequest("rss", fetchPath(row.path), { expect: row.expect });
    assert.equal(lb.count() - before, 1);
    assert.equal(r.dispatched, true);
    assert.equal(r.ok, false);
    if (!r.dispatched || r.ok) return;
    assert.equal(r.failure.class, row.cls);
    assert.equal(r.failure.sbKind, row.sb);
    assert.equal(r.failure.cooldown, row.cooldown);
    assert.equal(r.failure.retryable, row.retryable);
    assert.equal(r.failure.scope, row.scope ?? "method");
    assert.equal(c.canRequest("rss").allowed, !row.cooldown);
    assert.equal(r.cooldownUntilMs !== null, row.cooldown);
    const h = c.toFetcherHealth("rss");
    assert.equal(h.cooling_down, row.cooldown);
    if (row.scope === "video") assert.deepEqual([h.failures, h.last_error_class], [0, null], "a video-specific outcome leaves the method's health alone");
    else assert.deepEqual([h.failures, h.last_error_class], [1, row.sb]);
  });
}

test("a good response is a success and is not mistaken for a failure", async () => {
  const { c } = make();
  const r = await c.guardRequest("rss", fetchPath("/ok"), { expect: "xml" });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(await (r.value as Response).text(), '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>fixture</title></feed>');
  assert.equal(c.toFetcherHealth("rss").last_ok, new Date(T0).toISOString());
});

test("a 404 on the method's own endpoint (notFoundScope method) counts as a failure but still starts no cool-down", async () => {
  const { c } = make();
  const r = await c.guardRequest("rss", fetchPath("/404"), { notFoundScope: "method" });
  assert.ok(r.dispatched && !r.ok);
  assert.equal(c.toFetcherHealth("rss").failures, 1);
  assert.equal(c.toFetcherHealth("rss").cooling_down, false);
});

test("bodies, URLs and unit classification", () => {
  assert.equal(classifyBody("", { status: 200 })?.class, "empty-body");
  assert.equal(classifyBody("   \n ", { status: 200 })?.class, "empty-body");
  assert.equal(classifyBody(new Uint8Array(0))?.class, "empty-body");
  assert.equal(classifyBody("<feed/>", { expect: "xml" }), null);
  assert.equal(classifyBody('{"a":1}', { expect: "json" }), null);
  assert.equal(classifyBody("<!doctype html><html>captcha</html>")?.class, "bot-check");
  assert.equal(classifyBody("<html>Before you continue to YouTube</html>")?.class, "bot-check");
  assert.equal(classifyBody('{"note":"talks about a captcha"}', { expect: "json" }), null, "plain data that merely mentions a captcha is not a wall");
  assert.equal(classifyUrl("https://consent.youtube.com/m?continue=x")?.class, "bot-check");
  assert.equal(classifyUrl("https://consent.google.com/ml")?.class, "bot-check");
  assert.equal(classifyUrl("https://www.google.com/sorry/index?continue=x")?.class, "bot-check");
  assert.equal(classifyUrl("https://www.youtube.com/feeds/videos.xml?channel_id=UCx"), null);
  assert.equal(classifyUrl("not a url"), null);
  assert.equal(classifyHttp({ status: 200, body: "x" }).class, "http-error");
});

test("a response that ended on a consent / sorry URL is a bot check even when it says 200", async () => {
  const { c } = make();
  const fake = { status: 200, url: "https://consent.youtube.com/m?continue=https%3A%2F%2Fwww.youtube.com", text: async () => "<html></html>", clone() { return this; } };
  const r = await c.guardRequest("rss", async () => fake);
  assert.ok(r.dispatched && !r.ok);
  if (r.dispatched && !r.ok) assert.equal(r.failure.class, "bot-check");
  assert.equal(c.canRequest("rss").allowed, false);
});

test("Retry-After: seconds, HTTP date, garbage, huge", () => {
  assert.equal(parseRetryAfter("120", T0), 120_000);
  assert.equal(parseRetryAfter("1.5", T0), 1500);
  assert.equal(parseRetryAfter(new Date(T0 + 90_000).toUTCString(), T0), 90_000);
  assert.equal(parseRetryAfter(new Date(T0 - 90_000).toUTCString(), T0), null);
  assert.equal(parseRetryAfter("soon", T0), null);
  assert.equal(parseRetryAfter("", T0), null);
  assert.equal(parseRetryAfter(null, T0), null);
  assert.equal(parseRetryAfter("0", T0), null);
  assert.equal(parseRetryAfter("99999999999", T0), null, "more than 9 digits is not a plausible Retry-After");
  assert.equal(parseRetryAfter("999999999", T0), 7 * 24 * HOUR_MS, "capped at 7 days");
  const f = classifyHttp({ status: 429, headers: { "Retry-After": "45" } }, { now: T0 });
  assert.equal(f.retryAfterMs, 45_000);
  const g = classifyHttp({ status: 429, headers: new Headers({ "retry-after": "7" }) }, { now: T0 });
  assert.equal(g.retryAfterMs, 7000);
  assert.equal(classifyHttp({ status: 429 }, { now: T0 }).retryAfterMs, null);
});

test("429 without Retry-After uses the ladder; with Retry-After it can only lengthen the wait", async () => {
  const a = make({ backoffBaseMs: 900 * SEC });
  await a.c.guardRequest("rss", fetchPath("/429"));
  const plain = a.c.canRequest("rss");
  assert.ok(!plain.allowed);
  if (!plain.allowed) assert.equal(plain.retryAfterMs, 900 * SEC);

  const b = make({ backoffBaseMs: 900 * SEC });
  const rb = await b.c.guardRequest("rss", fetchPath("/429-retry-120"));
  assert.ok(rb.dispatched && !rb.ok && rb.failure.retryAfterMs === 120_000);
  const shorter = b.c.canRequest("rss");
  if (!shorter.allowed) assert.equal(shorter.retryAfterMs, 900 * SEC, "Retry-After 120 s must not shorten the 900 s back-off");

  const d = make({ backoffBaseMs: 60 * SEC });
  await d.c.guardRequest("rss", fetchPath("/429-retry-120"));
  const longer = d.c.canRequest("rss");
  if (!longer.allowed) assert.equal(longer.retryAfterMs, 120_000, "Retry-After 120 s beats a 60 s back-off");

  const e = make({ backoffBaseMs: 60 * SEC, backoffMaxMs: 10 * MIN });
  await e.c.guardRequest("rss", fetchPath("/429-retry-huge"));
  const capped = e.c.canRequest("rss");
  if (!capped.allowed) assert.equal(capped.retryAfterMs, 10 * MIN, "a huge Retry-After is bounded by the back-off cap");

  const g = make({ backoffBaseMs: 60 * SEC }, {}, fakeClock(Date.now())); // the server writes the date from the real clock
  await g.c.guardRequest("rss", fetchPath("/429-retry-date"));
  const dated = g.c.canRequest("rss");
  assert.ok(!dated.allowed);
  if (!dated.allowed) assert.ok(dated.retryAfterMs >= 60 * SEC && dated.retryAfterMs <= 91 * SEC, "an HTTP-date Retry-After about 90 s ahead: " + dated.retryAfterMs);
});

test("thrown errors: AbortError / TimeoutError / ETIMEDOUT are timeouts; refused / reset / DNS are unreachable", async () => {
  const abort = Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
  const tmo = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  const etimedout = Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
  const undici = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
  const dns = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
  const nestedTimeout = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code: "UND_ERR_CONNECT_TIMEOUT" }) });
  for (const [err, cls] of [[abort, "timeout"], [tmo, "timeout"], [etimedout, "timeout"], [nestedTimeout, "timeout"], [undici, "unreachable"], [dns, "unreachable"], [new Error("boom"), "unknown"], ["a string", "unknown"], [null, "unknown"]] as Array<[unknown, YtErrorClass]>) {
    assert.equal(classifyThrown(err).class, cls, String((err as { message?: string } | null)?.message ?? err));
  }
  const sb = classifyThrown(etimedout);
  assert.equal(sb.sbKind, "unreachable");
  assert.equal(sb.retryable, true);
  assert.equal(sb.cooldown, false);
  const own = makeFailure("quota", { message: "mine" });
  assert.equal(classifyThrown(new YtNetError(own)), own);
});

test("a real refused connection (closed loopback port) is unreachable and starts no cool-down", async () => {
  const dead = await startLoopback();
  const url = dead.url("/ok");
  await dead.close();
  const { c } = make();
  const r = await c.guardRequest("rss", ({ signal }) => fetch(url, { signal }));
  assert.ok(r.dispatched && !r.ok);
  if (r.dispatched && !r.ok) assert.equal(r.failure.class, "unreachable");
  assert.equal(c.canRequest("rss").allowed, true);
  assert.equal(c.toFetcherHealth("rss").failures, 1);
});

test("a request that never answers times out (AbortSignal fired, request counted, no cool-down)", async () => {
  const { c } = make();
  let aborted = false;
  const before = lb.count();
  const r = await c.guardRequest(
    "rss",
    ({ signal }) => {
      signal.addEventListener("abort", () => (aborted = true));
      return fetch(lb.url("/hang"), { signal });
    },
    { timeoutMs: 120 },
  );
  assert.ok(r.dispatched && !r.ok);
  if (r.dispatched && !r.ok) assert.equal(r.failure.class, "timeout");
  assert.equal(aborted, true);
  assert.equal(lb.count() - before, 1);
  assert.equal(c.canRequest("rss").allowed, true);
  assert.equal(c.used("rss"), 1);
});

test("a function that ignores the signal still ends at the timeout", async () => {
  const { c } = make();
  const r = await c.guardRequest("rss", () => new Promise<string>(() => undefined), { timeoutMs: 60 });
  assert.ok(r.dispatched && !r.ok);
  if (r.dispatched && !r.ok) assert.equal(r.failure.class, "timeout");
});

test("messages from tools (yt-dlp, helper) and playability / transcript-api names follow Second Brain's patterns", () => {
  const cases: Array<[string, YtErrorClass]> = [
    ["ERROR: [youtube] abc: HTTP Error 429: Too Many Requests", "rate-limited"],
    ["Too many requests, slow down", "rate-limited"],
    ["ERROR: Sign in to confirm you\u2019re not a bot. Use --cookies", "bot-check"],
    ["Our systems have detected unusual traffic", "bot-check"],
    ["ERROR: Sign in to confirm your age. This video may be inappropriate", "restricted"],
    ["Join this channel to get access to members-only content", "restricted"],
    ["Private video. Sign in if you've been granted access", "restricted"],
    ["Video unavailable. This video has been removed by the uploader", "unavailable"],
    ["This live event will begin in 2 hours", "live"],
    ["Premieres in 3 days", "live"],
    ["read timed out", "timeout"],
    ["something else entirely", "unknown"],
  ];
  for (const [text, cls] of cases) assert.equal(classifyMessage(text).class, cls, text);
  assert.equal(classifyTranscriptApiError("IpBlocked")?.class, "rate-limited");
  assert.equal(classifyTranscriptApiError("RequestBlocked")?.class, "rate-limited");
  assert.equal(classifyTranscriptApiError("VideoUnavailable")?.class, "unavailable");
  assert.equal(classifyTranscriptApiError("InvalidVideoId")?.class, "unavailable");
  assert.equal(classifyTranscriptApiError("AgeRestricted")?.class, "restricted");
  assert.equal(classifyTranscriptApiError("VideoUnplayable")?.class, "restricted");
  assert.equal(classifyTranscriptApiError("TranscriptsDisabled"), null);
  assert.equal(classifyTranscriptApiError("NoTranscriptFound"), null);
  assert.equal(classifyTranscriptApiError("Whatever")?.class, "unknown");
  assert.equal(classifyPlayability("OK"), null);
  assert.equal(classifyPlayability("LOGIN_REQUIRED", "Sign in to confirm you're not a bot")?.class, "bot-check");
  assert.equal(classifyPlayability("LOGIN_REQUIRED", "This video is private")?.class, "restricted");
  assert.equal(classifyPlayability("AGE_CHECK_REQUIRED")?.class, "restricted");
  assert.equal(classifyPlayability("UNPLAYABLE", "This video is private")?.class, "restricted");
  assert.equal(classifyPlayability("UNPLAYABLE", "The page needs to be reloaded")?.class, "bad-payload");
  assert.equal(classifyPlayability("LIVE_STREAM_OFFLINE")?.class, "live");
  assert.equal(classifyPlayability("ERROR", "Video unavailable")?.class, "unavailable");
  assert.equal(classifyPlayability("WHAT")?.class, "bad-payload");
});

test("every class has a Second Brain name, explicit retryability and cool-down eligibility; only rate-limited / bot-check / quota cool down", () => {
  const cooling = new Set<YtErrorClass>(["rate-limited", "bot-check", "quota"]);
  assert.equal(ERROR_CLASSES.length, 16);
  for (const cls of ERROR_CLASSES) {
    const f = makeFailure(cls);
    assert.equal(typeof f.sbKind, "string");
    assert.equal(typeof f.retryable, "boolean");
    assert.equal(f.cooldown, cooling.has(cls), cls);
    assert.equal(f.countsAsFailure, f.scope === "method", cls);
  }
  for (const cls of ["not-found", "unavailable", "restricted", "live"] as YtErrorClass[]) assert.equal(makeFailure(cls).scope, "video", cls);
  assert.equal(makeFailure("not-found", { scope: "method" }).scope, "method");
  assert.equal(makeFailure("restricted").retryable, false);
  assert.equal(makeFailure("live").retryable, true);
});

test("messages never carry tokens, keys or cookies (net.scrub)", () => {
  const raw = "GET https://x/?key=AIzaSyA1234567890123456789012345&access_token=ya29.abcDEF-123 Authorization: Bearer abc.def.ghi SAPISID=secretvalue GOCSPX-abcDEF123_- 1//0gAbCdEfGhIjKlM";
  const clean = scrubMessage(raw);
  for (const secret of ["AIzaSyA1234567890123456789012345", "ya29.abcDEF-123", "abc.def.ghi", "secretvalue", "GOCSPX-abcDEF123_-", "1//0gAbCdEfGhIjKlM"]) assert.ok(!clean.includes(secret), secret);
  const f = makeFailure("unknown", { message: raw });
  assert.ok(!f.message.includes("secretvalue"));
});

// --- the exponential ladder --------------------------------------------------------------------------------------------------------
test("back-off ladder matches Second Brain's net.backoff_s: 900 s doubling to a 86400 s cap", () => {
  const sec = backoffLadder(900 * SEC, 86_400 * SEC, 10).map((ms) => ms / SEC);
  assert.deepEqual(sec, [900, 1800, 3600, 7200, 14400, 28800, 57600, 86400, 86400, 86400]);
  assert.equal(backoffMs(0, 900 * SEC, 86_400 * SEC), 900 * SEC);
  assert.equal(backoffMs(1, 900 * SEC, 86_400 * SEC), 900 * SEC);
  assert.equal(backoffMs(1_000_000, 900 * SEC, 86_400 * SEC), 86_400 * SEC, "no overflow for a huge failure count");
  assert.equal(backoffMs(Number.NaN, 5, 100), 5);
  assert.deepEqual(RATE_DEFAULTS, { minIntervalMs: 2000, jitterMs: 1000, maxPerHour: 300, maxPerHourPerMethod: 0, backoffBaseMs: 900_000, backoffMaxMs: 86_400_000, timeoutMs: 15_000 });
});

test("per method: failure 1 -> 2 -> 3 -> cap, each cool-down exactly the next rung, then reset on one success", async () => {
  const { c, clock } = make({ backoffBaseMs: 10 * MIN, backoffMaxMs: 40 * MIN });
  const rungs = [10, 20, 40, 40, 40];
  for (let i = 0; i < rungs.length; i++) {
    const r = await c.guardRequest("rss", fetchPath("/429"));
    assert.ok(r.dispatched && !r.ok);
    if (!r.dispatched || r.ok) return;
    assert.equal(r.cooldownUntilMs, clock.now() + rungs[i] * MIN, "failure " + (i + 1));
    assert.equal(c.toFetcherHealth("rss").failures, i + 1);
    const d = c.canRequest("rss");
    assert.ok(!d.allowed && d.reason === "cooling_down");
    if (!d.allowed) {
      assert.equal(d.retryAfterMs, rungs[i] * MIN);
      assert.equal(d.retryAt, new Date(clock.now() + rungs[i] * MIN).toISOString());
    }
    clock.advance(rungs[i] * MIN);
    assert.equal(c.canRequest("rss").allowed, true, "open again exactly when the cool-down ends");
  }
  const ok = await c.guardRequest("rss", fetchPath("/ok"), { expect: "xml" });
  assert.equal(ok.ok, true);
  const h = c.toFetcherHealth("rss");
  assert.deepEqual([h.failures, h.last_error_class, h.cooling_down], [0, null, false]);
  assert.equal(c.snapshot().methods.rss.cooldownUntil, null);
  const again = await c.guardRequest("rss", fetchPath("/429"));
  if (again.dispatched && !again.ok) assert.equal(again.cooldownUntilMs, clock.now() + 10 * MIN, "after a success the ladder starts again at the base");
});

test("methods are isolated: rss cooling does not block innertube, player, timedtext or yt-dlp", async () => {
  const { c } = make();
  await c.guardRequest("rss", fetchPath("/429"));
  assert.equal(c.canRequest("rss").allowed, false);
  for (const m of ["innertube", "player", "timedtext", "yt-dlp"]) {
    let ran = 0;
    const r = await c.guardRequest(m, () => ++ran, { inspect: false });
    assert.equal(r.ok, true, m);
    assert.equal(ran, 1);
  }
  await c.guardRequest("innertube", fetchPath("/bot-check"));
  assert.equal(c.canRequest("innertube").allowed, false);
  assert.equal(c.canRequest("player").allowed, true);
  assert.equal(c.toFetcherHealth("player").failures, 0);
});

test("timeouts, 5xx, empty bodies, auth and bad payloads fail only that call: counted, no cool-down; they still raise the rung of the next 429 (as source_failed does)", async () => {
  const { c, clock } = make({ backoffBaseMs: 10 * MIN });
  for (const p of ["/500", "/empty", "/401"]) {
    const r = await c.guardRequest("rss", fetchPath(p));
    assert.ok(r.dispatched && !r.ok);
    assert.equal(c.canRequest("rss").allowed, true, p);
  }
  assert.equal(c.toFetcherHealth("rss").failures, 3);
  const r = await c.guardRequest("rss", fetchPath("/429"));
  if (r.dispatched && !r.ok) assert.equal(r.cooldownUntilMs, clock.now() + 80 * MIN, "failures 3 + 1 = rung 4: 10, 20, 40, 80 min");
});

test("video-specific outcomes (404, unavailable, restricted, live) never start a method cool-down and never count against the method", async () => {
  const { c } = make();
  const before = JSON.stringify(c.snapshot().methods);
  for (const f of [classifyHttp({ status: 404 }), makeFailure("unavailable"), makeFailure("restricted"), makeFailure("live"), classifyMessage("Private video"), classifyPlayability("LIVE_STREAM_OFFLINE")!]) {
    const r = await c.guardRequest("innertube", () => {
      throw new YtNetError(f);
    });
    assert.ok(r.dispatched && !r.ok);
    if (r.dispatched && !r.ok) {
      assert.equal(r.cooldownUntilMs, null);
      assert.equal(r.failure.scope, "video");
    }
    assert.equal(c.canRequest("innertube").allowed, true);
  }
  const h = c.toFetcherHealth("innertube");
  assert.deepEqual([h.failures, h.last_error_class, h.cooling_down], [0, null, false]);
  assert.notEqual(before, undefined);
  assert.equal(c.used("innertube"), 6, "they were real requests, so they count toward the hourly cap");
});

test("a success never lengthens, and a second failure during a cool-down never shortens it", () => {
  const { c, clock } = make({ backoffBaseMs: 10 * MIN });
  const first = c.recordFailure("rss", makeFailure("rate-limited"));
  const until1 = first.cooldownUntilMs as number;
  clock.advance(MIN);
  const second = c.recordFailure("rss", makeFailure("rate-limited", { retryAfterMs: 1000 }));
  assert.ok((second.cooldownUntilMs as number) >= until1);
  assert.equal(second.failures, 2);
});

// --- whole-chain cool-down ----------------------------------------------------------------------------------------------------------
test("whole chain: not paused until EVERY configured method cools; then until = the earliest next try; contract matches queue.ts (Backoff / Paused by YouTube)", () => {
  const { c, clock } = make({ methods: ["rss", "innertube", "yt-dlp"], backoffBaseMs: 10 * MIN });
  assert.deepEqual([c.chainCooldown().cooling, c.chainCooldown().until, c.chainCooldown().why], [false, null, null]);
  assert.equal(backoffText(c.chainCooldown(), clock.now()), null);
  c.recordFailure("rss", makeFailure("rate-limited"));
  clock.advance(MIN);
  c.recordFailure("innertube", makeFailure("bot-check"));
  assert.equal(c.chainCooldown().cooling, false, "two of three");
  clock.advance(MIN);
  c.recordFailure("yt-dlp", makeFailure("quota"));
  const chain = c.chainCooldown();
  assert.equal(chain.cooling, true);
  assert.equal(chain.why, "fetchers");
  assert.equal(chain.untilMs, T0 + 10 * MIN, "rss was first, so its end is the earliest next try");
  assert.equal(chain.until, new Date(T0 + 10 * MIN).toISOString());
  assert.equal(chain.retryAfterMs, 10 * MIN - 2 * MIN);
  assert.deepEqual(chain.methods.map((m) => [m.method, m.blocked, m.reason]), [["rss", true, "cooling_down"], ["innertube", true, "cooling_down"], ["yt-dlp", true, "cooling_down"]]);
  assert.match(backoffText(chain, clock.now()) ?? "", /^until \d{1,2}:\d{2} [AP]M ET$|^until [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M ET$/);
  assert.match(pausedMessage(chain, clock.now()), /^Paused by YouTube — next try /);
  clock.set(T0 + 10 * MIN);
  assert.equal(c.chainCooldown().cooling, false, "rss is open again");
  assert.equal(c.chainCooldown(["innertube", "yt-dlp"]).cooling, true, "an explicit list is honoured");
  assert.equal(c.chainCooldown([]).cooling, false, "an empty chain is never paused");
});

test("whole chain also counts a method that is over its hourly cap", () => {
  const { c } = make({ methods: ["a", "b"], maxPerHourPerMethod: 1, backoffBaseMs: 10 * MIN });
  c.recordFailure("a", makeFailure("rate-limited"));
  return c.guardRequest("b", () => 1, { inspect: false }).then(() => {
    const ch = c.chainCooldown();
    assert.equal(ch.cooling, true);
    assert.deepEqual(ch.methods.map((m) => m.reason), ["cooling_down", "hourly_cap"]);
    assert.equal(ch.untilMs, T0 + 10 * MIN);
  });
});

test("run-level cool-down (agent.py consecutive_limits): ladder, reset on a clean run, why = chain", () => {
  const { c, clock } = make({ backoffBaseMs: 10 * MIN, backoffMaxMs: 40 * MIN });
  assert.equal(c.canRun().allowed, true);
  const a = c.recordChainRun({ limited: true });
  assert.deepEqual([a.consecutiveLimits, a.cooldownUntilMs], [1, T0 + 10 * MIN]);
  const d = c.canRun();
  assert.ok(!d.allowed && d.reason === "cooling_down" && d.retryAfterMs === 10 * MIN);
  const ch = c.chainCooldown(["rss"]);
  assert.equal(ch.why, "chain");
  assert.equal(ch.until, new Date(T0 + 10 * MIN).toISOString());
  clock.advance(10 * MIN);
  assert.equal(c.canRun().allowed, true);
  assert.equal(c.recordChainRun({ limited: true }).cooldownUntilMs, clock.now() + 20 * MIN);
  clock.advance(20 * MIN);
  assert.equal(c.recordChainRun({ limited: true }).cooldownUntilMs, clock.now() + 40 * MIN);
  clock.advance(40 * MIN);
  assert.equal(c.recordChainRun({ limited: true }).cooldownUntilMs, clock.now() + 40 * MIN, "capped");
  const ok = c.recordChainRun({ limited: false });
  assert.deepEqual([ok.consecutiveLimits, ok.cooldownUntilMs], [0, null]);
  assert.equal(c.canRun().allowed, true);
});

// --- hourly cap ---------------------------------------------------------------------------------------------------------------------
test("hourly cap (global): requests up to the cap run, the next is blocked with the exact retryAt, nothing is dispatched", async () => {
  const { c, clock } = make({ maxPerHour: 5 });
  let ran = 0;
  const stamps: number[] = [];
  for (let i = 0; i < 5; i++) {
    stamps.push(clock.now());
    const r = await c.guardRequest("rss", () => ++ran, { inspect: false });
    assert.equal(r.ok, true, "request " + (i + 1));
    clock.advance(7 * MIN);
  }
  const before = ran;
  const r = await c.guardRequest("rss", () => ++ran, { inspect: false });
  assert.equal(ran, before, "fn not called");
  assert.ok(!r.dispatched);
  if (!r.dispatched) {
    assert.equal(r.decision.reason, "hourly_cap");
    assert.equal(r.decision.retryAtMs, stamps[0] + HOUR_MS, "the oldest request leaves the window first");
    assert.equal(r.decision.retryAt, new Date(stamps[0] + HOUR_MS).toISOString());
    assert.equal(r.decision.retryAfterMs, stamps[0] + HOUR_MS - clock.now());
    assert.equal(r.decision.limit, 5);
    assert.equal(r.decision.used, 5);
    assert.equal(r.decision.detail, "global");
  }
  assert.equal(c.canRequest("innertube").allowed, false, "the global cap covers every method");
  clock.set(stamps[0] + HOUR_MS - 1);
  assert.equal(c.canRequest("rss").allowed, false, "1 ms early");
  clock.set(stamps[0] + HOUR_MS);
  assert.equal(c.canRequest("rss").allowed, true, "the window rolled over");
  const ok = await c.guardRequest("rss", () => ++ran, { inspect: false });
  assert.equal(ok.ok, true);
  const again = c.canRequest("rss");
  assert.ok(!again.allowed, "the cap is full again with the new request");
  if (!again.allowed) assert.equal(again.retryAtMs, stamps[1] + HOUR_MS);
});

test("hourly cap per method is independent; the global cap still applies on top; both report 'both'", async () => {
  const { c, clock } = make({ maxPerHourPerMethod: 2, maxPerHour: 4 });
  for (let i = 0; i < 2; i++) await c.guardRequest("rss", () => 1, { inspect: false });
  const blocked = c.canRequest("rss");
  assert.ok(!blocked.allowed && blocked.reason === "hourly_cap");
  if (!blocked.allowed) assert.equal(blocked.detail, "method");
  for (let i = 0; i < 2; i++) assert.equal((await c.guardRequest("innertube", () => 1, { inspect: false })).ok, true);
  const global = c.canRequest("player");
  assert.ok(!global.allowed);
  if (!global.allowed) assert.equal(global.detail, "global");
  const both = c.canRequest("rss");
  if (!both.allowed) assert.equal(both.detail, "both");
  clock.advance(HOUR_MS);
  assert.equal(c.canRequest("rss").allowed, true);
  assert.equal(c.used(), 0);
});

test("per-method overrides: its own cap and its own ladder", async () => {
  const { c } = make({ perMethod: { rss: { maxPerHour: 1, backoffBaseMs: 5 * MIN } }, backoffBaseMs: 30 * MIN });
  await c.guardRequest("rss", () => 1, { inspect: false });
  assert.equal(c.canRequest("rss").allowed, false);
  assert.equal(c.canRequest("innertube").allowed, true);
  c.recordFailure("innertube", makeFailure("rate-limited"));
  c.recordFailure("rss", makeFailure("rate-limited"));
  const a = c.canRequest("innertube");
  assert.ok(!a.allowed && a.retryAfterMs === 30 * MIN);
});

test("a capped method is not marked failing and starts no cool-down (SB would raise RateLimited; here it is a plain pause)", async () => {
  const { c } = make({ maxPerHour: 1 });
  await c.guardRequest("rss", () => 1, { inspect: false });
  const r = await c.guardRequest("rss", () => 1, { inspect: false });
  assert.ok(!r.dispatched);
  const h = c.toFetcherHealth("rss");
  assert.deepEqual([h.failures, h.cooling_down, h.last_error_class], [0, false, null]);
});

test("requests that fail still count toward the hour (they reached YouTube)", async () => {
  const { c } = make({ maxPerHour: 3 });
  for (let i = 0; i < 3; i++) await c.guardRequest("rss", fetchPath("/500"));
  assert.equal(c.used("rss"), 3);
  assert.equal(c.canRequest("rss").allowed, false);
});

// --- politeness spacing and jitter -------------------------------------------------------------------------------------------------
test("spacing: min interval 2000 ms + jitter drawn in [0, 1000): back-to-back calls wait exactly the gap", async () => {
  const draws = [0, 0.5, 0.999999];
  let i = 0;
  const { c, clock } = make({ minIntervalMs: 2000, jitterMs: 1000 }, { random: () => draws[i++ % draws.length] });
  const t = clock.now();
  const run = () => c.guardRequest("rss", () => clock.now(), { inspect: false });
  const r1 = await run();
  assert.ok(r1.ok && r1.waitedMs === 0 && r1.value === t, "the first request goes at once");
  const d1 = c.canRequest("rss");
  assert.ok(d1.allowed && d1.waitMs === 2000, "gap 1 = 2000 + floor(0 * 1000)");
  const r2 = await run();
  assert.ok(r2.ok && r2.waitedMs === 2000 && r2.value === t + 2000);
  const d2 = c.canRequest("rss");
  assert.ok(d2.allowed && d2.waitMs === 2500);
  const r3 = await run();
  assert.ok(r3.ok && r3.waitedMs === 2500 && r3.value === t + 4500);
  const d3 = c.canRequest("rss");
  assert.ok(d3.allowed && d3.waitMs === 2999, "0.999999 -> 999 ms of jitter, never 1000");
  assert.deepEqual(clock.sleeps, [2000, 2500]);
  clock.advance(1500);
  const d4 = c.canRequest("rss");
  assert.ok(d4.allowed && d4.waitMs === 1499, "waiting is reduced by the time that already passed");
  clock.advance(5000);
  const d5 = c.canRequest("rss");
  assert.ok(d5.allowed && d5.waitMs === 0);
});

test("jitter stays strictly inside its bounds over 1200 draws, and out-of-range random values are clamped", async () => {
  const rnd = lcg(42);
  const { c, clock } = make({ minIntervalMs: 500, jitterMs: 400, maxPerHour: 0 }, { random: rnd });
  const gaps: number[] = [];
  for (let i = 0; i < 1200; i++) {
    await c.guardRequest("rss", () => 1, { inspect: false });
    const d = c.canRequest("rss");
    assert.ok(d.allowed);
    if (d.allowed) gaps.push(d.waitMs);
    clock.advance(0);
  }
  assert.ok(gaps.every((g) => g >= 500 && g < 900), "min " + Math.min(...gaps) + " max " + Math.max(...gaps));
  assert.ok(new Set(gaps).size > 100, "the jitter really varies");
  for (const bad of [1, 2, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const x = make({ minIntervalMs: 100, jitterMs: 50, maxPerHour: 0 }, { random: () => bad });
    await x.c.guardRequest("rss", () => 1, { inspect: false });
    const d = x.c.canRequest("rss");
    assert.ok(d.allowed && d.waitMs >= 100 && d.waitMs < 150, "random=" + bad + " gave " + (d.allowed ? d.waitMs : "blocked"));
  }
});

test("spacing scope: global spaces different methods apart, per-method lets them go at once", async () => {
  const g = make({ minIntervalMs: 1000, jitterMs: 0 });
  await g.c.guardRequest("rss", () => 1, { inspect: false });
  const dg = g.c.canRequest("innertube");
  assert.ok(dg.allowed && dg.waitMs === 1000);
  const p = make({ minIntervalMs: 1000, jitterMs: 0, spacingScope: "per-method" });
  await p.c.guardRequest("rss", () => 1, { inspect: false });
  const dp = p.c.canRequest("innertube");
  assert.ok(dp.allowed && dp.waitMs === 0);
  const dr = p.c.canRequest("rss");
  assert.ok(dr.allowed && dr.waitMs === 1000);
});

test("concurrent callers are serialised: five at once are spaced one gap apart, and a cap of three lets exactly three through", async () => {
  const { c, clock } = make({ minIntervalMs: 1000, jitterMs: 0, maxPerHour: 3 });
  let ran = 0;
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => c.guardRequest("rss", () => void ran++, { inspect: false })));
  void clock;
  assert.equal(rs.filter((r) => r.dispatched).length, 3);
  assert.equal(rs.filter((r) => !r.dispatched).length, 2);
  assert.equal(ran, 3);
  const at = c.snapshot().requests.map((r) => r[1]);
  assert.deepEqual(at.map((t) => t - at[0]), [0, 1000, 2000]);
});

// --- the gate: zero requests while blocked -----------------------------------------------------------------------------------------
test("GATE: after a 429 the loopback server sees exactly one request however many are attempted while cooling", async () => {
  const { c } = make({ methods: ["rss"] });
  const before = lb.count();
  const first = await c.guardRequest("rss", fetchPath("/429"));
  assert.ok(first.dispatched);
  let invoked = 0;
  for (let i = 0; i < 25; i++) {
    const r = await c.guardRequest("rss", (ctx) => {
      invoked++;
      return fetch(lb.url("/ok"), { signal: ctx.signal });
    });
    assert.ok(!r.dispatched);
    if (!r.dispatched) {
      assert.equal(r.decision.reason, "cooling_down");
      assert.ok(r.decision.retryAfterMs > 0 && r.decision.retryAfterMs <= 900_000);
      assert.equal(r.decision.retryAt, new Date(r.decision.retryAtMs).toISOString());
    }
  }
  assert.equal(invoked, 0, "fn was never called");
  assert.equal(lb.count() - before, 1, "0 further HTTP requests reached the server");
});

test("GATE: bot-check HTML on a 200 also silences the method (loopback counter)", async () => {
  const { c } = make();
  const before = lb.count();
  await c.guardRequest("innertube", fetchPath("/bot-check"));
  for (let i = 0; i < 5; i++) await c.guardRequest("innertube", fetchPath("/ok"));
  assert.equal(lb.count() - before, 1);
});

test("GATE: over the hourly cap the loopback server sees exactly cap requests", async () => {
  const { c } = make({ maxPerHour: 4 });
  const before = lb.count();
  for (let i = 0; i < 12; i++) await c.guardRequest("rss", fetchPath("/ok"), { expect: "xml" });
  assert.equal(lb.count() - before, 4);
});

test("GATE: canRequest never writes or calls anything", () => {
  const store = new MemoryCooldownStore();
  const { c } = make({}, { store });
  const saves = store.saves;
  for (let i = 0; i < 50; i++) c.canRequest("rss");
  assert.equal(store.saves, saves);
  assert.equal(c.used(), 0);
});

test("guardRequest never throws: fn that throws, rejects, or returns garbage is classified", async () => {
  const { c } = make();
  const a = await c.guardRequest("rss", () => {
    throw new Error("sync boom");
  });
  const b = await c.guardRequest("innertube", async () => {
    throw Object.assign(new Error("reset"), { code: "ECONNRESET" });
  });
  const d = await c.guardRequest("player", () => undefined as unknown as string);
  assert.ok(a.dispatched && !a.ok && a.failure.class === "unknown");
  assert.ok(b.dispatched && !b.ok && b.failure.class === "unreachable");
  assert.ok(d.dispatched && d.ok);
});

test("inspect hook decides what a returned value means", async () => {
  const { c } = make();
  const r = await c.guardRequest("player", () => ({ playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you're not a bot" } }), {
    inspect: (v) => classifyPlayability(v.playabilityStatus.status, v.playabilityStatus.reason),
  });
  assert.ok(r.dispatched && !r.ok && r.failure.class === "bot-check");
  assert.equal(c.canRequest("player").allowed, false);
  const ok = await c.guardRequest("timedtext", () => ({ playabilityStatus: { status: "OK", reason: "" } }), { inspect: (v) => classifyPlayability(v.playabilityStatus.status, v.playabilityStatus.reason) });
  assert.equal(ok.ok, true);
});

test("an invalid method name is a programming error (RangeError), including prototype-pollution names", async () => {
  const { c } = make();
  for (const bad of ["", "__proto__", "a b", "../x", "x".repeat(65), "naïve"]) {
    assert.equal(isValidMethod(bad), false, bad);
    await assert.rejects(() => c.guardRequest(bad, () => 1), RangeError);
    assert.throws(() => c.canRequest(bad), RangeError);
  }
  assert.equal(isValidMethod("constructor"), true);
  assert.equal(c.canRequest("constructor").allowed, true);
  await c.guardRequest("constructor", () => 1, { inspect: false });
  assert.equal(c.toFetcherHealth("toString").failures, 0);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.ok(YT_METHODS.every(isValidMethod));
  assert.equal(fetchKey("innertube"), "fetch:innertube");
  assert.ok(isValidMethod(fetchKey("yt-dlp-manual")));
});

// --- FetcherHealth -----------------------------------------------------------------------------------------------------------------
test("toFetcherHealth matches FetcherHealth in types.ts and Second Brain's source_runs fields", async () => {
  const { c, clock } = make({ methods: ["rss", "innertube"] });
  const fresh: FetcherHealth = c.toFetcherHealth("rss");
  assert.deepEqual(fresh, { last_ok: null, last_error_class: null, failures: 0, cooling_down: false });
  await c.guardRequest("rss", fetchPath("/ok"), { expect: "xml" });
  clock.advance(MIN);
  await c.guardRequest("innertube", fetchPath("/429"));
  await c.guardRequest("rss", fetchPath("/500"));
  const rss: FetcherHealth = c.toFetcherHealth("rss");
  assert.deepEqual(rss, { last_ok: new Date(T0).toISOString(), last_error_class: "error", failures: 1, cooling_down: false });
  const inner = c.toFetcherHealth("innertube");
  assert.deepEqual(inner, { last_ok: null, last_error_class: "rate-limited", failures: 1, cooling_down: true });
  assert.deepEqual(Object.keys(c.toFetcherHealthMap()), ["rss", "innertube"]);
  assert.deepEqual(c.toFetcherHealthMap(["rss"]), { rss });
  clock.advance(2 * HOUR_MS);
  assert.equal(c.toFetcherHealth("innertube").cooling_down, false, "cooling_down turns false by itself when the time passes");
  assert.equal(c.snapshot().methods.innertube.lastErrorDetail, "rate-limited");
});

test("configFromRateSettings reads Second Brain's rate table (seconds -> ms) and falls back to its defaults", () => {
  assert.deepEqual(configFromRateSettings({ min_interval_s: 2.0, jitter_s: 1.0, max_per_hour: 300, backoff_base_s: 900, backoff_max_s: 86400, timeout_s: 15 }), {
    minIntervalMs: 2000, jitterMs: 1000, maxPerHour: 300, backoffBaseMs: 900_000, backoffMaxMs: 86_400_000, timeoutMs: 15_000,
  });
  assert.deepEqual(configFromRateSettings({}), { minIntervalMs: 2000, jitterMs: 1000, maxPerHour: 300, backoffBaseMs: 900_000, backoffMaxMs: 86_400_000, timeoutMs: 15_000 });
  const c = new CooldownController(configFromRateSettings({ min_interval_s: 0.5, max_per_hour: 7 }));
  assert.equal(c.cfg.minIntervalMs, 500);
  assert.equal(c.cfg.maxPerHour, 7);
});

// --- state: restart (memory store), clamping, saving problems -------------------------------------------------------------------------
test("a new controller on the same store reloads the cool-down, the ladder rung and the hour's history", async () => {
  const store = new MemoryCooldownStore();
  const clock = fakeClock();
  const a = new CooldownController({ minIntervalMs: 0, jitterMs: 0, maxPerHour: 4, backoffBaseMs: 10 * MIN }, { store, now: clock.now, sleep: clock.sleep });
  await a.guardRequest("rss", fetchPath("/429"));
  await a.guardRequest("innertube", () => 1, { inspect: false });
  const b = new CooldownController({ minIntervalMs: 0, jitterMs: 0, maxPerHour: 4, backoffBaseMs: 10 * MIN }, { store, now: clock.now, sleep: clock.sleep });
  const d = b.canRequest("rss");
  assert.ok(!d.allowed && d.reason === "cooling_down" && d.retryAfterMs === 10 * MIN);
  assert.equal(b.used(), 2);
  assert.equal(b.toFetcherHealth("rss").failures, 1);
  let called = 0;
  const r = await b.guardRequest("rss", () => ++called);
  assert.ok(!r.dispatched);
  assert.equal(called, 0);
  clock.advance(10 * MIN);
  const again = await b.guardRequest("rss", fetchPath("/429"));
  if (again.dispatched && !again.ok) assert.equal(again.cooldownUntilMs, clock.now() + 20 * MIN, "the rung survived the restart");
});

test("sanitizeState drops junk, clamps a runaway clock and bad numbers", () => {
  const now = T0;
  const limits = { backoffMaxMs: 86_400_000, minIntervalMs: 2000, jitterMs: 1000 };
  assert.equal(sanitizeState(null, now, limits), null);
  assert.equal(sanitizeState({ schema: "other" }, now, limits), null);
  assert.equal(sanitizeState("x", now, limits), null);
  const far = Date.UTC(3000, 0, 1);
  const s = sanitizeState(
    {
      schema: "nuzehub-youtube-cooldown/1",
      methods: {
        rss: { failures: -5, lastErrorClass: 7, lastOkAt: far, cooldownUntil: far, paceAt: far, paceGapMs: 9e12 },
        "bad name": { failures: 1 },
        __proto__: { failures: 9 },
        innertube: { failures: 3, lastErrorClass: "rate-limited", lastErrorDetail: "bot-check", cooldownUntil: now + 1000 },
      },
      requests: [["rss", far], ["rss", now - 2 * HOUR_MS], ["innertube", now - 1000], ["x y", now], ["rss", "no"], "junk", ["rss", -1]],
      pace: { at: far, gapMs: 1e9 },
      chain: { consecutiveLimits: 4, cooldownUntil: far },
      updatedAt: far,
    },
    now,
    limits,
  );
  assert.ok(s);
  if (!s) return;
  assert.deepEqual(Object.keys(s.methods).sort(), ["innertube", "rss"]);
  assert.equal(s.methods.rss.failures, 0);
  assert.equal(s.methods.rss.lastErrorClass, null);
  assert.equal(s.methods.rss.lastOkAt, now);
  assert.equal(s.methods.rss.cooldownUntil, now + 86_400_000, "a cool-down is never longer than the back-off cap, whatever the file says");
  assert.equal(s.methods.rss.paceGapMs, 3000);
  assert.equal(s.methods.innertube.cooldownUntil, now + 1000);
  assert.deepEqual(s.requests, [["innertube", now - 1000], ["rss", now]]);
  assert.deepEqual(s.pace, { at: now, gapMs: 3000 });
  assert.equal(s.chain.cooldownUntil, now + 86_400_000);
  assert.equal(s.updatedAt, now);
  assert.deepEqual(sanitizeState(emptyState(now), now, limits), emptyState(now));
});

test("a controller never trusts a store: a hand-edited year-3000 cool-down opens again within the cap", () => {
  const store = new MemoryCooldownStore();
  const st = emptyState(T0);
  st.methods.rss = { failures: 9, lastErrorClass: "rate-limited", lastErrorDetail: null, lastOkAt: null, lastAttemptAt: null, cooldownUntil: Date.UTC(3000, 0, 1), paceAt: null, paceGapMs: 0 };
  store.save(st);
  const { c, clock } = make({ backoffMaxMs: 3 * HOUR_MS }, { store });
  const d = c.canRequest("rss");
  assert.ok(!d.allowed && d.retryAfterMs === 3 * HOUR_MS);
  clock.advance(3 * HOUR_MS);
  assert.equal(c.canRequest("rss").allowed, true);
});

test("a failing store never stops the controller: saveError is reported, the gate keeps working in memory", async () => {
  const bad = { kind: "readonly", load: () => ({ state: null, issue: null }), save: () => { throw new Error("EROFS: read-only file system, open /private/x?token=abc123"); } };
  const { c } = make({ backoffBaseMs: 10 * MIN }, { store: bad });
  const r = await c.guardRequest("rss", fetchPath("/429"));
  assert.ok(r.dispatched);
  assert.match(c.saveError ?? "", /EROFS/);
  assert.ok(!(c.saveError ?? "").includes("abc123"), "even an error message is scrubbed");
  assert.equal(c.canRequest("rss").allowed, false);
});

test("a throwing load is reported as loadIssue and the controller starts clean", () => {
  const bad = { kind: "x", load: () => { throw new Error("disk gone"); }, save: () => undefined };
  const { c } = make({}, { store: bad });
  assert.match(c.loadIssue ?? "", /^load-failed/);
  assert.equal(c.canRequest("rss").allowed, true);
  const weird = { kind: "x", load: () => ({ state: { schema: "nope" } as never, issue: null }), save: () => undefined };
  assert.equal(make({}, { store: weird }).c.loadIssue, "unsupported-state");
});

test("reset() clears every cool-down and the hour", async () => {
  const { c } = make({ maxPerHour: 1 });
  await c.guardRequest("rss", fetchPath("/429"));
  c.recordChainRun({ limited: true });
  c.reset();
  assert.equal(c.canRequest("rss").allowed, true);
  assert.equal(c.canRun().allowed, true);
  assert.equal(c.used(), 0);
});

// --- hygiene -----------------------------------------------------------------------------------------------------------------------
const here = new URL(".", import.meta.url).pathname;
const PATH_PARTS = ["/" + "Users/", "/" + "home/", "/" + "Volumes/", "C:" + "\\"];
const MODULES = ["cooldown.ts", "cooldown-store.ts", "cooldown-sqlite-store.ts"];

test("the new modules carry no secrets, IPs (other than loopback), MACs, e-mail (other than the MIT author line) or personal paths", () => {
  for (const f of MODULES.concat(["cooldown.test.ts", "cooldown-store.test.ts", "../../../fixtures/youtube-cooldown/loopback.ts", "../../../fixtures/youtube-cooldown/restart-child.ts"])) {
    const text = readFileSync(here + f, "utf8");
    for (const bad of PATH_PARTS) assert.ok(!text.includes(bad), f + ": personal path " + bad);
    const ips = (text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) ?? []).filter((ip) => ip !== "127.0.0.1");
    assert.deepEqual(ips, [], f + ": IP address");
    assert.ok(!/\b[0-9a-f]{2}(:[0-9a-f]{2}){5}\b/i.test(text), f + ": MAC address");
    assert.ok(!new RegExp("AIza[0-9A-Za-z_-]{30,}|ya29\\.[0-9A-Za-z_-]{20,}|-----" + "BEGIN|sk-[A-Za-z0-9]{20,}").test(text), f + ": secret");
    const mails = (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []).filter((m) => m !== "davidprush@gmail.com");
    assert.deepEqual(mails, [], f + ": e-mail");
  }
});

test("the core has no node: imports (it can run anywhere); only the stores touch node:fs / node:sqlite", () => {
  const core = readFileSync(here + "cooldown.ts", "utf8");
  assert.ok(!/from "node:|require\(|process\.|Buffer/.test(core));
  assert.match(readFileSync(here + "cooldown-sqlite-store.ts", "utf8"), /from "node:sqlite"/);
  assert.ok(!/node:sqlite/.test(readFileSync(here + "cooldown-store.ts", "utf8")));
});

test("nothing in NuzeHub imports the cool-down modules yet (shadow only): server, port, adapter, discovery, AUT, CLI, components", () => {
  const own = new Set(["cooldown.ts", "cooldown-store.ts", "cooldown-sqlite-store.ts", "cooldown.test.ts", "cooldown-store.test.ts", "host-scheduler.ts", "host-scheduler.test.ts", "native-engine.ts", "native-engine.test.ts", "native-adapter.test.ts", "host-scheduler-native.test.ts"]); // Stage B7: the host scheduler (shadow mode) is the one sanctioned user; Stage B9: the native engine
  const root = here + "../../";
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js)$/.test(name) && !own.has(name) && /cooldown(-store|-sqlite-store)?(\.ts|"|')/.test(readFileSync(p, "utf8")) && /from\s+["'][^"']*youtube\/cooldown|from\s+["']\.\/cooldown/.test(readFileSync(p, "utf8"))) hits.push(p);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
