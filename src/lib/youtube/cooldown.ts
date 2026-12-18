/**
 * Modular Plan Stage B3: the native YouTube cooldown and politeness core. Pure TypeScript, NOT WIRED INTO ANYTHING YET.
 *
 * It lines up with Second Brain 1.6.8 (brainlib/youtube net.py, discovery.py, fetchers.py, agent.py, state.py, settings.py):
 *   - typed errors: SB's NetError kinds (rate-limited, auth, not-found, bad-payload, unreachable, offline, error) and its
 *     outcomes (unavailable, restricted, waiting = live). Each YtErrorClass maps to the SB kind it would have in sbKind, which is
 *     what FetcherHealth.last_error_class carries. As in SB, ONLY rate-limited things start a cool-down: HTTP 429, a bot check
 *     ("unusual traffic", "confirm you're not a bot", yt-dlp "Sign in to confirm", youtube-transcript-api IpBlocked /
 *     RequestBlocked, innertube LOGIN_REQUIRED + bot) and quota (401/403 with "quota"). Timeouts, 5xx, empty bodies, bad payloads
 *     and auth failures fail only that call. Video-specific outcomes (404, unavailable, private/restricted, live) never touch the
 *     method's health, so a dead video cannot cool down a healthy method.
 *   - back-off ladder: net.backoff_s(failures, base, cap) = min(cap, base * 2^(failures-1)); SB defaults 900 s doubling to 86400 s.
 *     The failure count is per method, grows on every counted failure and is reset by one success (source_ok).
 *   - politeness: net.Throttle = min_interval_s 2.0 + uniform(0, jitter_s 1.0) between requests and max_per_hour 300 over a rolling
 *     hour. Here the gap (with its jitter) is drawn when a request is stamped and saved, so a restart keeps it.
 *   - whole-chain cool-down: agent.py's consecutive_limits ladder (recordChainRun) and the "every fetcher is cooling down" test
 *     NuzeHub's queue.ts uses for Backoff and "Paused by YouTube" (chainCooldown returns that shape: cooling / until / why).
 * Deliberate differences from SB (all make the core MORE careful, none less):
 *   - the hourly cap is checked BEFORE a request and returns a typed "hourly_cap" decision; SB raises RateLimited, which also
 *     starts a cool-down. Here a capped method is not marked as failing.
 *   - a Retry-After header on a 429 can lengthen (never shorten) the back-off, bounded by the cap.
 *   - a consent wall (consent.youtube.com, "Before you continue to YouTube") counts as a bot check; SB would see a bad payload.
 *   - "Sign in to confirm your age" is restricted (video-specific), not a bot check.
 *   - guardRequest NEVER calls fn while a method cools down or is over its cap. That is the point of this module.
 *
 * No node:* imports here (the stores are in cooldown-store.ts and cooldown-sqlite-store.ts), no module state, no secrets, no
 * network of its own. Time, randomness and sleeping are injected, so tests run on a fake clock.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */

export const COOLDOWN_SCHEMA = "nuzehub-youtube-cooldown/1";
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
const MAX_STORED_REQUESTS = 20_000;
const MAX_RETRY_AFTER_MS = 7 * DAY_MS;

/** Second Brain's settings.py "rate" table (min_interval_s 2.0, jitter_s 1.0, max_per_hour 300, backoff_base_s 900, backoff_max_s 86400, timeout_s 15), in ms. */
export const RATE_DEFAULTS = {
  minIntervalMs: 2_000,
  jitterMs: 1_000,
  maxPerHour: 300,
  maxPerHourPerMethod: 0,
  backoffBaseMs: 900_000,
  backoffMaxMs: 86_400_000,
  timeoutMs: 15_000,
} as const;

/** Method names the host knows about. Any other safe name works too ("fetch:<token>" for a fetcher, see fetchKey). */
export const YT_METHODS = ["rss", "innertube", "player", "timedtext", "yt-dlp", "youtube-transcript-api", "invidious", "piped", "data-api"] as const;

const METHOD_RE = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$/;
export function isValidMethod(name: unknown): name is string {
  return typeof name === "string" && METHOD_RE.test(name);
}
/** Second Brain keys a transcript fetcher's health as "fetch:<name>" (fetchers.py Chain). */
export function fetchKey(name: string): string {
  return "fetch:" + name;
}

// --- typed errors ------------------------------------------------------------------------------------------------------
export type YtErrorClass =
  | "rate-limited" // HTTP 429, IpBlocked / RequestBlocked
  | "bot-check" // "unusual traffic", captcha, "confirm you're not a bot", consent wall, LOGIN_REQUIRED + bot
  | "quota" // 401/403 "quota exceeded"
  | "auth" // 401/403
  | "not-found" // 404
  | "unavailable" // deleted / removed / terminated
  | "restricted" // private / members-only / age-gated
  | "live" // live or upcoming: wait for the VOD
  | "timeout"
  | "unreachable" // connection refused / reset / DNS
  | "transient" // HTTP 5xx
  | "empty-body"
  | "bad-payload"
  | "http-error" // any other HTTP status
  | "offline"
  | "unknown";

export type YtFailure = {
  class: YtErrorClass;
  /** The name Second Brain gives this (net.py NetError.kind, or its outcome name); what FetcherHealth.last_error_class shows. */
  sbKind: string;
  message: string;
  /** HTTP status, 0 when there was none. */
  status: number;
  /** Worth trying again later (the same call may succeed). */
  retryable: boolean;
  /** Starts a method-wide cool-down (only rate-limited, bot-check and quota). */
  cooldown: boolean;
  /** Counts as a failure of the method (health.failures). False for video-specific outcomes. */
  countsAsFailure: boolean;
  /** "video": about one video only, never the method's fault. "method": about the method / the network / YouTube. */
  scope: "method" | "video";
  /** A server-asked wait (Retry-After) in ms, or null. */
  retryAfterMs: number | null;
};

type Profile = { sbKind: string; retryable: boolean; cooldown: boolean; scope: "method" | "video" };
const PROFILES: Record<YtErrorClass, Profile> = {
  "rate-limited": { sbKind: "rate-limited", retryable: true, cooldown: true, scope: "method" },
  "bot-check": { sbKind: "rate-limited", retryable: true, cooldown: true, scope: "method" },
  quota: { sbKind: "rate-limited", retryable: true, cooldown: true, scope: "method" },
  auth: { sbKind: "auth", retryable: false, cooldown: false, scope: "method" },
  "not-found": { sbKind: "not-found", retryable: false, cooldown: false, scope: "video" },
  unavailable: { sbKind: "unavailable", retryable: false, cooldown: false, scope: "video" },
  restricted: { sbKind: "restricted", retryable: false, cooldown: false, scope: "video" },
  live: { sbKind: "waiting", retryable: true, cooldown: false, scope: "video" },
  timeout: { sbKind: "unreachable", retryable: true, cooldown: false, scope: "method" },
  unreachable: { sbKind: "unreachable", retryable: true, cooldown: false, scope: "method" },
  transient: { sbKind: "error", retryable: true, cooldown: false, scope: "method" },
  "empty-body": { sbKind: "bad-payload", retryable: true, cooldown: false, scope: "method" },
  "bad-payload": { sbKind: "bad-payload", retryable: true, cooldown: false, scope: "method" },
  "http-error": { sbKind: "error", retryable: false, cooldown: false, scope: "method" },
  offline: { sbKind: "offline", retryable: false, cooldown: false, scope: "method" },
  unknown: { sbKind: "error", retryable: true, cooldown: false, scope: "method" },
};
export const ERROR_CLASSES = Object.keys(PROFILES) as YtErrorClass[];

const SCRUB: Array<[RegExp, string]> = [
  [/([?&](?:key|access_token|refresh_token|code|client_secret|token)=)[^&\s"']+/gi, "$1[REDACTED]"],
  [/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]"],
  [/\bya29\.[A-Za-z0-9._-]+/g, "[REDACTED]"],
  [/\b1\/\/[A-Za-z0-9._-]{10,}/g, "[REDACTED]"],
  [/\bGOCSPX-[A-Za-z0-9_-]+/g, "[REDACTED]"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]"],
  [/((?:SAPISID|SID|HSID|SSID|APISID|LOGIN_INFO|__Secure-[0-9A-Za-z-]+)[=\t ]+)\S+/gi, "$1[REDACTED]"],
];
/** Second Brain net.scrub: token / key / cookie values never reach a message, a log or the saved state. */
export function scrubMessage(text: string): string {
  let out = String(text);
  for (const [re, rep] of SCRUB) out = out.replace(re, rep);
  return out;
}

export function makeFailure(
  cls: YtErrorClass,
  init: { message?: string; status?: number; retryAfterMs?: number | null; scope?: "method" | "video" } = {},
): YtFailure {
  const p = PROFILES[cls];
  const scope = init.scope ?? p.scope;
  const ra = typeof init.retryAfterMs === "number" && Number.isFinite(init.retryAfterMs) && init.retryAfterMs > 0 ? Math.min(init.retryAfterMs, MAX_RETRY_AFTER_MS) : null;
  return {
    class: cls,
    sbKind: p.sbKind,
    message: scrubMessage(init.message ?? cls).slice(0, 300),
    status: Number.isInteger(init.status) ? (init.status as number) : 0,
    retryable: p.retryable,
    cooldown: p.cooldown && scope === "method",
    countsAsFailure: scope === "method",
    scope,
    retryAfterMs: ra,
  };
}

/** Throw this from a request function to hand guardRequest an already-classified failure. */
export class YtNetError extends Error {
  failure: YtFailure;
  constructor(failure: YtFailure) {
    super(failure.message);
    this.name = "YtNetError";
    this.failure = failure;
  }
}

type HeadersLike = { get(name: string): string | null } | Record<string, string | string[] | undefined> | null | undefined;
function headerValue(headers: HeadersLike, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as { get?: unknown }).get === "function") return (headers as { get(n: string): string | null }).get(name);
  const rec = headers as Record<string, string | string[] | undefined>;
  for (const k of Object.keys(rec)) {
    if (k.toLowerCase() === name.toLowerCase()) {
      const v = rec[k];
      return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
    }
  }
  return null;
}

/** Retry-After: whole seconds or an HTTP date. null when absent, unreadable or not positive. Capped at 7 days. */
export function parseRetryAfter(value: string | null | undefined, now: number): number | null {
  if (value == null) return null;
  const v = String(value).trim();
  if (!v) return null;
  let ms: number;
  if (/^\d{1,9}(\.\d+)?$/.test(v)) ms = Math.round(parseFloat(v) * 1000);
  else {
    const t = Date.parse(v);
    if (!Number.isFinite(t)) return null;
    ms = t - now;
  }
  if (!(ms > 0)) return null;
  return Math.min(ms, MAX_RETRY_AFTER_MS);
}

const CONSENT_MARKERS = ["consent.youtube.com", "consent.google.com", "before you continue to youtube", "before you continue to google"];
function hasBotCheck(head: string): "consent" | "bot" | null {
  for (const m of CONSENT_MARKERS) if (head.includes(m)) return "consent";
  if (head.includes("unusual traffic") || head.includes("/sorry/") || head.includes("recaptcha") || head.includes("captcha")) return "bot";
  if (head.includes("not a robot") || head.includes("automated queries") || head.includes("automated requests")) return "bot";
  if (head.includes("confirm you") && head.includes("bot")) return "bot";
  return null;
}

/**
 * An HTTP error response. Order follows net.classify: a bot check or 429 first, then 401/403 (quota or auth), 404, the rest.
 * notFoundScope: a 404 is about one video by default (no cool-down, no health change); pass "method" when the URL itself is
 * the method's endpoint (then it counts as a failure of the method, still without a cool-down).
 */
export function classifyHttp(
  input: { status: number; body?: string; headers?: HeadersLike; where?: string },
  opts: { now?: number; notFoundScope?: "video" | "method" } = {},
): YtFailure {
  const now = opts.now ?? Date.now();
  const status = input.status;
  const head = String(input.body ?? "").slice(0, 4000).toLowerCase();
  const where = input.where ? input.where + ": " : "";
  const ra = parseRetryAfter(headerValue(input.headers, "retry-after"), now);
  const wall = hasBotCheck(head);
  if (wall === "consent") return makeFailure("bot-check", { message: where + "HTTP " + status + " consent wall", status, retryAfterMs: ra });
  if (status === 429) return makeFailure(wall ? "bot-check" : "rate-limited", { message: where + "HTTP 429 (rate limited" + (wall ? ", bot check" : "") + ")", status, retryAfterMs: ra });
  if (wall) return makeFailure("bot-check", { message: where + "HTTP " + status + " bot check", status, retryAfterMs: ra });
  if (status === 401 || status === 403) {
    if (head.includes("quota") || head.includes("dailylimitexceeded")) return makeFailure("quota", { message: where + "HTTP " + status + " quota exceeded", status, retryAfterMs: ra });
    if (head.includes("ratelimitexceeded")) return makeFailure("rate-limited", { message: where + "HTTP " + status + " rate limit exceeded", status, retryAfterMs: ra });
    return makeFailure("auth", { message: where + "HTTP " + status, status });
  }
  if (status === 404) return makeFailure("not-found", { message: where + "HTTP 404", status, scope: opts.notFoundScope ?? "video" });
  if (status === 410) return makeFailure("unavailable", { message: where + "HTTP 410 gone", status });
  if (status === 408) return makeFailure("timeout", { message: where + "HTTP 408", status });
  if (status >= 500 && status <= 599) return makeFailure("transient", { message: where + "HTTP " + status, status, retryAfterMs: ra });
  return makeFailure("http-error", { message: where + "HTTP " + status, status });
}

function looksHtml(body: string): boolean {
  return /^\s*(<!doctype\s+html|<html[\s>])/i.test(body.slice(0, 200));
}

/**
 * A 2xx body that is not what was asked for: empty, or a bot-check / consent page served with 200.
 * expect "xml" / "json": an HTML page without a known wall is a bad payload. Returns null when nothing is wrong.
 */
export function classifyBody(body: string | Uint8Array | null | undefined, opts: { status?: number; expect?: "xml" | "json" | "html" | "any" } = {}): YtFailure | null {
  const status = opts.status ?? 200;
  const text = body == null ? "" : typeof body === "string" ? body : new TextDecoder().decode(body.subarray(0, 8000));
  if (!text.trim()) return makeFailure("empty-body", { message: "empty body (HTTP " + status + ")", status });
  const html = looksHtml(text);
  const head = text.slice(0, 4000).toLowerCase();
  const wall = html ? hasBotCheck(head) : null;
  if (html && wall) return makeFailure("bot-check", { message: "HTTP " + status + (wall === "consent" ? " consent wall" : " bot check page"), status });
  if (html && (opts.expect === "xml" || opts.expect === "json")) return makeFailure("bad-payload", { message: "HTML page instead of " + opts.expect + " (HTTP " + status + ")", status });
  return null;
}

/** A redirect target / final URL that is a wall: consent.youtube.com, consent.google.com, google.com/sorry/. */
export function classifyUrl(url: string | null | undefined): YtFailure | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (host === "consent.youtube.com" || host === "consent.google.com") return makeFailure("bot-check", { message: host + ": consent wall" });
  if (u.pathname.startsWith("/sorry/") && /(^|\.)(google|youtube)\.[a-z.]+$/.test(host)) return makeFailure("bot-check", { message: host + ": bot check (/sorry/)" });
  return null;
}

const TIMEOUT_CODES = new Set(["ETIMEDOUT", "ESOCKETTIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ERR_SOCKET_CONNECTION_TIMEOUT"]);
const NET_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_SOCKET", "ECONNABORTED", "ERR_SOCKET_CLOSED"]);

/** Anything thrown by a request: AbortError / TimeoutError / ETIMEDOUT are timeouts, connection errors are unreachable. */
export function classifyThrown(err: unknown): YtFailure {
  if (err instanceof YtNetError) return err.failure;
  let cur: unknown = err;
  let message = "";
  for (let depth = 0; depth < 4 && cur != null; depth++) {
    const e = cur as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown; failure?: unknown };
    if (depth === 0) message = typeof e.message === "string" ? e.message : String(err);
    if (e.failure && typeof e.failure === "object" && "class" in (e.failure as object)) return e.failure as YtFailure;
    const name = typeof e.name === "string" ? e.name : "";
    const code = typeof e.code === "string" ? e.code : "";
    if (name === "AbortError" || name === "TimeoutError" || TIMEOUT_CODES.has(code)) return makeFailure("timeout", { message: "request timed out" + (code ? " (" + code + ")" : "") });
    if (NET_CODES.has(code)) return makeFailure("unreachable", { message: "network error (" + code + ")" });
    cur = e.cause;
  }
  if (/timed? ?out|timeout/i.test(message)) return makeFailure("timeout", { message });
  if (/fetch failed|network|socket|ECONN|ENOTFOUND/i.test(message)) return makeFailure("unreachable", { message });
  return makeFailure("unknown", { message });
}

const RESTRICTED_RE = /members[- ]only|join this channel|private video|sign in to confirm your age|age[- ]restricted|inappropriate for some users|requires payment|premium/i;
const UNAVAILABLE_RE = /video unavailable|has been removed|no longer available|account .*terminated|does not exist|incomplete youtube id/i;
const LIVE_RE = /premieres in|live event will begin|is_upcoming|this live event|is not available yet/i;
const RESTRICTED_REASON_RE = /\bprivate\b|\bmembers?\b|\bage\b|sign in|inappropriate|not available in your/i;

/** Text from a tool: yt-dlp stderr, a helper's message. Same patterns as ytdlp.py / fetchers.py (age check first, then bot check). */
export function classifyMessage(text: string): YtFailure {
  const t = String(text);
  if (/sign in to confirm your age/i.test(t)) return makeFailure("restricted", { message: t.slice(0, 200) });
  if (/HTTP Error 429|too many requests/i.test(t)) return makeFailure("rate-limited", { message: t.slice(0, 200), status: 429 });
  if (/sign in to confirm (you|that)|not a bot|unusual traffic/i.test(t)) return makeFailure("bot-check", { message: t.slice(0, 200) });
  if (RESTRICTED_RE.test(t)) return makeFailure("restricted", { message: t.slice(0, 200) });
  if (UNAVAILABLE_RE.test(t)) return makeFailure("unavailable", { message: t.slice(0, 200) });
  if (LIVE_RE.test(t)) return makeFailure("live", { message: t.slice(0, 200) });
  if (/timed? ?out/i.test(t)) return makeFailure("timeout", { message: t.slice(0, 200) });
  return makeFailure("unknown", { message: t.slice(0, 200) });
}

/** youtube-transcript-api error names (fetchers.py YtApiFetcher). null = not a failure of ours (TranscriptsDisabled etc. mean "no captions"). */
export function classifyTranscriptApiError(name: string): YtFailure | null {
  if (name === "IpBlocked" || name === "RequestBlocked") return makeFailure("rate-limited", { message: "youtube-transcript-api: " + name });
  if (name === "VideoUnavailable" || name === "InvalidVideoId") return makeFailure("unavailable", { message: "youtube-transcript-api: " + name });
  if (name === "AgeRestricted" || name === "VideoUnplayable") return makeFailure("restricted", { message: "youtube-transcript-api: " + name });
  if (name === "TranscriptsDisabled" || name === "NoTranscriptFound") return null;
  return makeFailure("unknown", { message: "youtube-transcript-api: " + name });
}

/** Innertube playabilityStatus (fetchers.py InnertubeFetcher). null = playable. */
export function classifyPlayability(status: string, reason = ""): YtFailure | null {
  if (status === "OK") return null;
  if (status === "LOGIN_REQUIRED" && /bot/i.test(reason)) return makeFailure("bot-check", { message: "innertube: " + reason.slice(0, 120) });
  if (status === "LOGIN_REQUIRED" || status === "UNPLAYABLE" || status === "AGE_CHECK_REQUIRED" || status === "CONTENT_CHECK_REQUIRED") {
    if (status !== "UNPLAYABLE" || RESTRICTED_REASON_RE.test(reason)) return makeFailure("restricted", { message: ("innertube: " + status + " " + reason.slice(0, 120)).trim() });
    return makeFailure("bad-payload", { message: ("innertube: " + status + " " + reason.slice(0, 120)).trim() });
  }
  if (status === "LIVE_STREAM_OFFLINE") return makeFailure("live", { message: "innertube: live / upcoming" });
  if (status === "ERROR") return makeFailure("unavailable", { message: "innertube: " + (reason.slice(0, 120) || "video unavailable") });
  return makeFailure("bad-payload", { message: "innertube: playability " + (status || "missing") });
}

export type ResponseLike = {
  status: number;
  ok?: boolean;
  url?: string;
  headers?: { get(name: string): string | null };
  clone?(): ResponseLike;
  text(): Promise<string>;
};
export function isResponseLike(v: unknown): v is ResponseLike {
  return typeof v === "object" && v !== null && typeof (v as ResponseLike).status === "number" && typeof (v as ResponseLike).text === "function";
}

/** Look at a fetch Response without consuming it (reads a clone): URL wall, HTTP error, empty body, bot-check page. null = fine. */
export async function inspectResponse(res: ResponseLike, opts: { expect?: "xml" | "json" | "html" | "any"; now?: number; notFoundScope?: "video" | "method" } = {}): Promise<YtFailure | null> {
  const wall = classifyUrl(res.url);
  if (wall) return wall;
  let body = "";
  try {
    body = await (typeof res.clone === "function" ? res.clone() : res).text();
  } catch (e) {
    return classifyThrown(e);
  }
  if (res.status >= 300) return classifyHttp({ status: res.status, body, headers: res.headers, where: undefined }, { now: opts.now, notFoundScope: opts.notFoundScope });
  return classifyBody(body, { status: res.status, expect: opts.expect });
}

// --- back-off ladder -------------------------------------------------------------------------------------------------------
/** net.backoff_s in ms: min(cap, base * 2^(failures-1)); failures 0 or 1 give base. */
export function backoffMs(failures: number, baseMs: number, maxMs: number): number {
  const n = Math.max(0, Math.floor(Number.isFinite(failures) ? failures : 0) - 1);
  return Math.min(maxMs, baseMs * 2 ** Math.min(n, 52));
}
export function backoffLadder(baseMs: number, maxMs: number, steps = 8): number[] {
  return Array.from({ length: steps }, (_, i) => backoffMs(i + 1, baseMs, maxMs));
}

// --- state -----------------------------------------------------------------------------------------------------------------
export type MethodState = {
  failures: number;
  /** Second Brain's name for the last failure (what FetcherHealth.last_error_class shows). */
  lastErrorClass: string | null;
  /** The finer YtErrorClass of that failure. */
  lastErrorDetail: string | null;
  lastOkAt: number | null;
  lastAttemptAt: number | null;
  cooldownUntil: number | null;
  /** Politeness: when the last request of this method was stamped and the gap (min interval + jitter) its successor owes. */
  paceAt: number | null;
  paceGapMs: number;
};
export type ChainRunState = { consecutiveLimits: number; cooldownUntil: number | null; lastErrorClass: string | null; lastOkAt: number | null };
export type CooldownState = {
  schema: typeof COOLDOWN_SCHEMA;
  methods: Record<string, MethodState>;
  /** Every dispatched request in the last hour, oldest first: [method, epoch ms]. */
  requests: Array<[string, number]>;
  pace: { at: number; gapMs: number } | null;
  chain: ChainRunState;
  updatedAt: number;
};

function freshMethod(): MethodState {
  return { failures: 0, lastErrorClass: null, lastErrorDetail: null, lastOkAt: null, lastAttemptAt: null, cooldownUntil: null, paceAt: null, paceGapMs: 0 };
}
export function emptyState(now: number = Date.now()): CooldownState {
  return { schema: COOLDOWN_SCHEMA, methods: {}, requests: [], pace: null, chain: { consecutiveLimits: 0, cooldownUntil: null, lastErrorClass: null, lastOkAt: null }, updatedAt: now };
}

export type CooldownStore = {
  readonly kind: string;
  /** state null = nothing usable (missing, or corrupt beyond repair). issue says what happened ("corrupt", "recovered-from-backup", ...). Never throws. */
  load(): { state: CooldownState | null; issue: string | null };
  /** Replace the saved state atomically. May throw (disk full, read-only); the controller then keeps going in memory. */
  save(state: CooldownState): void;
};

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function nonNeg(v: unknown): number | null {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
}
function str(v: unknown, max = 80): string | null {
  return typeof v === "string" && v.length > 0 ? scrubMessage(v).slice(0, max) : null;
}

export type Limits = { backoffMaxMs: number; minIntervalMs: number; jitterMs: number };

/** Turn whatever was read from disk into a valid state: unknown fields dropped, bad values reset, times clamped (a clock that jumped can never lock a method out for longer than the back-off cap). */
export function sanitizeState(raw: unknown, now: number, limits: Limits): CooldownState | null {
  if (typeof raw !== "object" || raw === null || (raw as { schema?: unknown }).schema !== COOLDOWN_SCHEMA) return null;
  const r = raw as Record<string, unknown>;
  const out = emptyState(now);
  const maxUntil = now + Math.max(limits.backoffMaxMs, 1);
  const gapMax = Math.max(0, limits.minIntervalMs) + Math.max(0, limits.jitterMs);
  if (typeof r.methods === "object" && r.methods !== null) {
    for (const [name, v] of Object.entries(r.methods as Record<string, unknown>)) {
      if (!isValidMethod(name) || typeof v !== "object" || v === null) continue;
      const m = v as Record<string, unknown>;
      const ms = freshMethod();
      ms.failures = Math.min(1_000_000, Math.floor(nonNeg(m.failures) ?? 0));
      ms.lastErrorClass = str(m.lastErrorClass);
      ms.lastErrorDetail = str(m.lastErrorDetail);
      const ok = nonNeg(m.lastOkAt);
      ms.lastOkAt = ok === null ? null : Math.min(ok, now);
      const at = nonNeg(m.lastAttemptAt);
      ms.lastAttemptAt = at === null ? null : Math.min(at, now);
      const cu = nonNeg(m.cooldownUntil);
      ms.cooldownUntil = cu === null || cu <= now ? null : Math.min(cu, maxUntil);
      const pa = nonNeg(m.paceAt);
      ms.paceAt = pa === null ? null : Math.min(pa, now);
      ms.paceGapMs = Math.min(nonNeg(m.paceGapMs) ?? 0, gapMax);
      out.methods[name] = ms;
    }
  }
  if (Array.isArray(r.requests)) {
    const kept: Array<[string, number]> = [];
    for (const e of r.requests) {
      if (!Array.isArray(e) || e.length !== 2 || !isValidMethod(e[0])) continue;
      const at = nonNeg(e[1]);
      if (at === null) continue;
      const t = Math.min(at, now);
      if (t > now - HOUR_MS) kept.push([e[0], t]);
    }
    kept.sort((a, b) => a[1] - b[1]);
    out.requests = kept.slice(-MAX_STORED_REQUESTS);
  }
  const p = r.pace as Record<string, unknown> | null | undefined;
  if (p && typeof p === "object") {
    const at = nonNeg(p.at);
    const gap = nonNeg(p.gapMs);
    if (at !== null && gap !== null) out.pace = { at: Math.min(at, now), gapMs: Math.min(gap, gapMax) };
  }
  const c = r.chain as Record<string, unknown> | null | undefined;
  if (c && typeof c === "object") {
    out.chain.consecutiveLimits = Math.min(1_000_000, Math.floor(nonNeg(c.consecutiveLimits) ?? 0));
    const cu = nonNeg(c.cooldownUntil);
    out.chain.cooldownUntil = cu === null || cu <= now ? null : Math.min(cu, maxUntil);
    out.chain.lastErrorClass = str(c.lastErrorClass);
    const ok = nonNeg(c.lastOkAt);
    out.chain.lastOkAt = ok === null ? null : Math.min(ok, now);
  }
  out.updatedAt = Math.min(nonNeg(r.updatedAt) ?? now, now);
  return out;
}

/** The in-memory store: same interface, nothing on disk (tests, dry runs, one-shot tools). */
export class MemoryCooldownStore implements CooldownStore {
  readonly kind = "memory";
  private saved: CooldownState | null = null;
  saves = 0;
  load(): { state: CooldownState | null; issue: string | null } {
    return { state: this.saved ? structuredClone(this.saved) : null, issue: null };
  }
  save(state: CooldownState): void {
    this.saved = structuredClone(state);
    this.saves++;
  }
}

// --- the controller --------------------------------------------------------------------------------------------------------
export type MethodOverrides = { maxPerHour?: number; backoffBaseMs?: number; backoffMaxMs?: number };
export type CooldownConfig = {
  /** The configured chain, in order (for chainCooldown / toFetcherHealthMap). */
  methods?: readonly string[];
  minIntervalMs?: number;
  jitterMs?: number;
  /** Global requests per rolling hour across all methods; 0 = no cap. */
  maxPerHour?: number;
  /** Requests per rolling hour for one method; 0 = no cap. */
  maxPerHourPerMethod?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  timeoutMs?: number;
  /** "global" (default: YouTube is one host) spaces requests of all methods; "per-method" spaces each method on its own. */
  spacingScope?: "global" | "per-method";
  perMethod?: Record<string, MethodOverrides>;
  /** Reload the saved state before each decision / record, so a second process's writes are not lost (default true). */
  reloadEachRequest?: boolean;
};

export type CooldownDeps = {
  store?: CooldownStore;
  now?: () => number;
  /** uniform [0, 1) */
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type Allowed = { allowed: true; method: string; /** ms to wait first (politeness spacing). */ waitMs: number };
export type Blocked = {
  allowed: false;
  reason: "cooling_down" | "hourly_cap";
  method: string;
  retryAtMs: number;
  /** ISO 8601 */
  retryAt: string;
  retryAfterMs: number;
  /** cooling_down: the failure that started it. hourly_cap: which cap ("method", "global" or "both"). */
  detail: string | null;
  failures: number;
  limit?: number;
  used?: number;
};
export type Decision = Allowed | Blocked;

export type GuardResult<T> =
  | { dispatched: false; ok: false; decision: Blocked }
  | { dispatched: true; ok: true; value: T; waitedMs: number }
  | { dispatched: true; ok: false; failure: YtFailure; value?: T; /** epoch ms the failure put the method on hold until, else null. */ cooldownUntilMs: number | null; waitedMs: number };

export type GuardOptions<T> = {
  /** Abort + count as a timeout after this many ms (default timeoutMs of the config; 0 = none). */
  timeoutMs?: number;
  /** Decide whether a returned value is a failure. Default: a fetch Response is inspected (HTTP error, empty body, bot-check page). false = never inspect. */
  inspect?: false | ((value: T) => YtFailure | null | Promise<YtFailure | null>);
  expect?: "xml" | "json" | "html" | "any";
  notFoundScope?: "video" | "method";
};

export type FetcherHealthShape = { last_ok: string | null; last_error_class: string | null; failures: number; cooling_down: boolean };

/** queue.ts's Cooldown ({cooling, until, why}) plus the detail behind it. */
export type ChainCooldown = {
  cooling: boolean;
  until: string | null;
  why: "chain" | "fetchers" | null;
  untilMs: number | null;
  retryAfterMs: number;
  methods: Array<{ method: string; blocked: boolean; reason: "cooling_down" | "hourly_cap" | null; retryAtMs: number | null }>;
};

type Resolved = Required<Omit<CooldownConfig, "methods" | "perMethod">> & { methods: readonly string[]; perMethod: Record<string, MethodOverrides> };

function clampNum(v: number | undefined, d: number, lo = 0): number {
  return typeof v === "number" && Number.isFinite(v) && v >= lo ? v : d;
}

/** Second Brain's rate table (settings.py "rate": min_interval_s, jitter_s, max_per_hour, backoff_base_s, backoff_max_s, timeout_s) as a config. */
export function configFromRateSettings(rate: Partial<Record<"min_interval_s" | "jitter_s" | "max_per_hour" | "backoff_base_s" | "backoff_max_s" | "timeout_s", number>>): CooldownConfig {
  const s = (v: number | undefined, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : d);
  return {
    minIntervalMs: s(rate.min_interval_s, RATE_DEFAULTS.minIntervalMs),
    jitterMs: s(rate.jitter_s, RATE_DEFAULTS.jitterMs),
    maxPerHour: typeof rate.max_per_hour === "number" && rate.max_per_hour >= 0 ? Math.floor(rate.max_per_hour) : RATE_DEFAULTS.maxPerHour,
    backoffBaseMs: s(rate.backoff_base_s, RATE_DEFAULTS.backoffBaseMs),
    backoffMaxMs: s(rate.backoff_max_s, RATE_DEFAULTS.backoffMaxMs),
    timeoutMs: s(rate.timeout_s, RATE_DEFAULTS.timeoutMs),
  };
}

export class CooldownController {
  readonly cfg: Resolved;
  /** What the store said when this controller loaded ("corrupt", "recovered-from-backup", null when fine). */
  loadIssue: string | null = null;
  /** The last error from saving, or null. A failed save never stops the controller; the state then lives only in memory. */
  saveError: string | null = null;
  private st: CooldownState;
  private readonly store: CooldownStore;
  private readonly clock: () => number;
  private readonly rand: () => number;
  private readonly sleeper: (ms: number) => Promise<void>;
  private gate: Promise<void> = Promise.resolve();

  constructor(config: CooldownConfig = {}, deps: CooldownDeps = {}) {
    this.cfg = {
      methods: config.methods ?? [],
      minIntervalMs: clampNum(config.minIntervalMs, RATE_DEFAULTS.minIntervalMs),
      jitterMs: clampNum(config.jitterMs, RATE_DEFAULTS.jitterMs),
      maxPerHour: Math.floor(clampNum(config.maxPerHour, RATE_DEFAULTS.maxPerHour)),
      maxPerHourPerMethod: Math.floor(clampNum(config.maxPerHourPerMethod, RATE_DEFAULTS.maxPerHourPerMethod)),
      backoffBaseMs: clampNum(config.backoffBaseMs, RATE_DEFAULTS.backoffBaseMs, 1),
      backoffMaxMs: clampNum(config.backoffMaxMs, RATE_DEFAULTS.backoffMaxMs, 1),
      timeoutMs: clampNum(config.timeoutMs, RATE_DEFAULTS.timeoutMs),
      spacingScope: config.spacingScope === "per-method" ? "per-method" : "global",
      perMethod: config.perMethod ?? {},
      reloadEachRequest: config.reloadEachRequest !== false,
    };
    this.store = deps.store ?? new MemoryCooldownStore();
    this.clock = deps.now ?? (() => Date.now());
    this.rand = deps.random ?? Math.random;
    this.sleeper = deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const loaded = this.safeLoad();
    this.loadIssue = loaded.issue;
    this.st = loaded.state ?? emptyState(this.clock());
  }

  private limits(): Limits {
    return { backoffMaxMs: this.cfg.backoffMaxMs, minIntervalMs: this.cfg.minIntervalMs, jitterMs: this.cfg.jitterMs };
  }
  private safeLoad(): { state: CooldownState | null; issue: string | null } {
    try {
      const r = this.store.load();
      const state = r.state ? sanitizeState(r.state, this.clock(), this.limits()) : null;
      return { state, issue: r.state && !state ? "unsupported-state" : r.issue };
    } catch (e) {
      return { state: null, issue: "load-failed: " + scrubMessage(e instanceof Error ? e.message : String(e)).slice(0, 120) };
    }
  }
  /** Re-read the saved state (another process may have written). A missing / unusable save keeps the state in memory. */
  reload(): void {
    const r = this.safeLoad();
    if (r.state) this.st = r.state;
    if (r.issue) this.loadIssue = r.issue;
  }
  private persist(): void {
    this.st.updatedAt = this.clock();
    try {
      this.store.save(this.st);
      this.saveError = null;
    } catch (e) {
      this.saveError = scrubMessage(e instanceof Error ? e.message : String(e)).slice(0, 160);
    }
  }
  private method(name: string): MethodState {
    if (!isValidMethod(name)) throw new RangeError("invalid YouTube method name: " + JSON.stringify(String(name).slice(0, 40)));
    if (!Object.hasOwn(this.st.methods, name)) this.st.methods[name] = freshMethod();
    return this.st.methods[name];
  }
  private view(name: string): MethodState {
    return Object.hasOwn(this.st.methods, name) ? this.st.methods[name] : freshMethod();
  }
  private over(name: string): Required<MethodOverrides> {
    const o = Object.hasOwn(this.cfg.perMethod, name) ? this.cfg.perMethod[name] : {};
    return {
      maxPerHour: Math.floor(clampNum(o.maxPerHour, this.cfg.maxPerHourPerMethod)),
      backoffBaseMs: clampNum(o.backoffBaseMs, this.cfg.backoffBaseMs, 1),
      backoffMaxMs: clampNum(o.backoffMaxMs, this.cfg.backoffMaxMs, 1),
    };
  }
  private prune(now: number): void {
    const cut = now - HOUR_MS;
    if (this.st.requests.length && this.st.requests[0][1] <= cut) this.st.requests = this.st.requests.filter((r) => r[1] > cut);
    if (this.st.requests.length > MAX_STORED_REQUESTS) this.st.requests = this.st.requests.slice(-MAX_STORED_REQUESTS);
  }

  /** A copy of the whole state (for stores, reports and tests). */
  snapshot(): CooldownState {
    return structuredClone(this.st);
  }
  now(): number {
    return this.clock();
  }

  /** Requests of this method (or all methods) dispatched in the last hour. */
  used(method?: string): number {
    const cut = this.clock() - HOUR_MS;
    let n = 0;
    for (const [m, at] of this.st.requests) if (at > cut && (method === undefined || m === method)) n++;
    return n;
  }

  private capRetry(stamps: number[], cap: number, now: number): number | null {
    if (cap <= 0) return null;
    const active = stamps.filter((t) => t > now - HOUR_MS);
    if (active.length < cap) return null;
    return active[active.length - cap] + HOUR_MS;
  }

  /** Read-only: may a request for this method go out right now? Never writes, never calls anything. */
  canRequest(methodName: string): Decision {
    if (!isValidMethod(methodName)) throw new RangeError("invalid YouTube method name");
    const now = this.clock();
    this.prune(now);
    const m = this.view(methodName);
    if (m.cooldownUntil !== null && m.cooldownUntil > now) {
      return { allowed: false, reason: "cooling_down", method: methodName, retryAtMs: m.cooldownUntil, retryAt: new Date(m.cooldownUntil).toISOString(), retryAfterMs: m.cooldownUntil - now, detail: m.lastErrorDetail ?? m.lastErrorClass, failures: m.failures };
    }
    const own = this.st.requests.filter((r) => r[0] === methodName).map((r) => r[1]);
    const all = this.st.requests.map((r) => r[1]);
    const mCap = this.over(methodName).maxPerHour;
    const mAt = this.capRetry(own, mCap, now);
    const gAt = this.capRetry(all, this.cfg.maxPerHour, now);
    if (mAt !== null || gAt !== null) {
      const at = Math.max(mAt ?? 0, gAt ?? 0);
      const scope = mAt !== null && gAt !== null ? "both" : mAt !== null ? "method" : "global";
      return {
        allowed: false,
        reason: "hourly_cap",
        method: methodName,
        retryAtMs: at,
        retryAt: new Date(at).toISOString(),
        retryAfterMs: at - now,
        detail: scope,
        failures: m.failures,
        limit: scope === "global" ? this.cfg.maxPerHour : mCap,
        used: scope === "global" ? all.filter((t) => t > now - HOUR_MS).length : own.filter((t) => t > now - HOUR_MS).length,
      };
    }
    const pace = this.cfg.spacingScope === "global" ? this.st.pace : m.paceAt === null ? null : { at: m.paceAt, gapMs: m.paceGapMs };
    const waitMs = pace ? Math.max(0, pace.at + pace.gapMs - now) : 0;
    return { allowed: true, method: methodName, waitMs };
  }

  /** Read-only: may the scheduled run start at all (the whole-chain cool-down from recordChainRun)? */
  canRun(): Decision {
    const now = this.clock();
    const c = this.st.chain;
    if (c.cooldownUntil !== null && c.cooldownUntil > now) {
      return { allowed: false, reason: "cooling_down", method: "*", retryAtMs: c.cooldownUntil, retryAt: new Date(c.cooldownUntil).toISOString(), retryAfterMs: c.cooldownUntil - now, detail: c.lastErrorClass, failures: c.consecutiveLimits };
    }
    return { allowed: true, method: "*", waitMs: 0 };
  }

  private stamp(methodName: string, now: number): void {
    const m = this.method(methodName);
    const gap = this.cfg.minIntervalMs + Math.floor(Math.min(0.999999999, Math.max(0, Number(this.rand()) || 0)) * this.cfg.jitterMs);
    this.st.requests.push([methodName, now]);
    this.st.pace = { at: now, gapMs: gap };
    m.paceAt = now;
    m.paceGapMs = gap;
    m.lastAttemptAt = now;
    this.prune(now);
  }

  /** Wait for one request slot (serialised, so two callers never share a spacing slot). Returns the decision that let it through, or the block. */
  private acquire(methodName: string): Promise<{ decision: Decision; waitedMs: number }> {
    const run = async () => {
      if (this.cfg.reloadEachRequest) this.reload();
      let d = this.canRequest(methodName);
      let waited = 0;
      for (let i = 0; d.allowed && d.waitMs > 0 && i < 3; i++) {
        await this.sleeper(d.waitMs);
        waited += d.waitMs;
        if (this.cfg.reloadEachRequest) this.reload();
        d = this.canRequest(methodName);
      }
      if (d.allowed) {
        this.stamp(methodName, this.clock());
        this.persist();
      }
      return { decision: d, waitedMs: waited };
    };
    const next = this.gate.then(run, run);
    this.gate = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** A request ended well: one success resets the method (failures 0, no error class, no cool-down), as source_ok does. */
  recordSuccess(methodName: string): void {
    if (this.cfg.reloadEachRequest) this.reload();
    const m = this.method(methodName);
    const now = this.clock();
    m.failures = 0;
    m.lastErrorClass = null;
    m.lastErrorDetail = null;
    m.cooldownUntil = null;
    m.lastOkAt = now;
    m.lastAttemptAt = now;
    this.persist();
  }

  /** A request failed. Method-wide failures count and, for rate-limited / bot check / quota, start the exponential cool-down; video-specific ones change nothing. */
  recordFailure(methodName: string, failure: YtFailure): { counted: boolean; failures: number; cooldownUntilMs: number | null; delayMs: number } {
    if (this.cfg.reloadEachRequest) this.reload();
    const m = this.method(methodName);
    const now = this.clock();
    if (failure.scope === "video") {
      return { counted: false, failures: m.failures, cooldownUntilMs: m.cooldownUntil !== null && m.cooldownUntil > now ? m.cooldownUntil : null, delayMs: 0 };
    }
    m.failures = Math.min(1_000_000, m.failures + 1);
    m.lastErrorClass = failure.sbKind;
    m.lastErrorDetail = failure.class;
    m.lastAttemptAt = now;
    let delay = 0;
    if (failure.cooldown) {
      const o = this.over(methodName);
      delay = backoffMs(m.failures, o.backoffBaseMs, o.backoffMaxMs);
      if (failure.retryAfterMs) delay = Math.max(delay, Math.min(failure.retryAfterMs, o.backoffMaxMs));
      const until = now + delay;
      m.cooldownUntil = m.cooldownUntil !== null && m.cooldownUntil > until ? m.cooldownUntil : until;
    }
    this.persist();
    return { counted: true, failures: m.failures, cooldownUntilMs: m.cooldownUntil !== null && m.cooldownUntil > now ? m.cooldownUntil : null, delayMs: delay };
  }

  /**
   * THE GATE. Never calls fn (and so never touches the network) while the method cools down or is over an hourly cap: the
   * result is then { dispatched: false, decision } with reason, retryAt and retryAfterMs. Otherwise it waits out the
   * politeness spacing, stamps the request in the saved hour history BEFORE calling fn, runs fn with a timeout, classifies the
   * outcome (a thrown error, or a returned fetch Response / value through inspect) and records it. Never throws, except
   * RangeError for an invalid method name (a programming error).
   */
  async guardRequest<T>(methodName: string, fn: (ctx: { method: string; signal: AbortSignal }) => Promise<T> | T, opts: GuardOptions<T> = {}): Promise<GuardResult<T>> {
    const got = await this.acquire(methodName);
    if (!got.decision.allowed) return { dispatched: false, ok: false, decision: got.decision };
    const timeoutMs = opts.timeoutMs ?? this.cfg.timeoutMs;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let value: T | undefined;
    let failure: YtFailure | null = null;
    try {
      const work = Promise.resolve().then(() => fn({ method: methodName, signal: ac.signal }));
      if (timeoutMs > 0) {
        const limit = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            ac.abort();
            reject(new YtNetError(makeFailure("timeout", { message: "request timed out after " + timeoutMs + " ms" })));
          }, timeoutMs);
        });
        work.catch(() => undefined);
        value = await Promise.race([work, limit]);
      } else value = await work;
      if (opts.inspect !== false) {
        if (typeof opts.inspect === "function") failure = await opts.inspect(value as T);
        else if (isResponseLike(value)) failure = await inspectResponse(value, { expect: opts.expect, now: this.clock(), notFoundScope: opts.notFoundScope });
      }
    } catch (e) {
      failure = classifyThrown(e);
      value = undefined;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    if (failure) {
      const rec = this.recordFailure(methodName, failure);
      const out: GuardResult<T> = { dispatched: true, ok: false, failure, cooldownUntilMs: rec.cooldownUntilMs, waitedMs: got.waitedMs };
      if (value !== undefined) out.value = value;
      return out;
    }
    this.recordSuccess(methodName);
    return { dispatched: true, ok: true, value: value as T, waitedMs: got.waitedMs };
  }

  /** The scheduled run ended: limited = it hit a rate limit / bot check. Same ladder as agent.py (consecutive_limits -> backoff). */
  recordChainRun(res: { limited: boolean; errorClass?: string | null }): { cooldownUntilMs: number | null; consecutiveLimits: number } {
    if (this.cfg.reloadEachRequest) this.reload();
    const c = this.st.chain;
    const now = this.clock();
    if (res.limited) {
      c.consecutiveLimits = Math.min(1_000_000, c.consecutiveLimits + 1);
      c.cooldownUntil = now + backoffMs(c.consecutiveLimits, this.cfg.backoffBaseMs, this.cfg.backoffMaxMs);
      c.lastErrorClass = "rate-limited";
    } else {
      c.consecutiveLimits = 0;
      c.cooldownUntil = null;
      c.lastErrorClass = res.errorClass ?? null;
      c.lastOkAt = now;
    }
    this.persist();
    return { cooldownUntilMs: c.cooldownUntil, consecutiveLimits: c.consecutiveLimits };
  }

  /**
   * The whole chain: when EVERY configured method is blocked (cooling down, or over its cap) the chain is paused and "until"
   * is the earliest time any of them may be tried again. The run-level cool-down (recordChainRun) shows as why "chain".
   * The shape is queue.ts's Cooldown, so backoffText / pausedMessage take it as it is.
   */
  chainCooldown(methods: readonly string[] = this.cfg.methods): ChainCooldown {
    const now = this.clock();
    const rows = methods.map((method) => {
      const d = this.canRequest(method);
      return d.allowed ? { method, blocked: false, reason: null, retryAtMs: null } : { method, blocked: true, reason: d.reason, retryAtMs: d.retryAtMs };
    });
    const run = this.canRun();
    if (!run.allowed) return { cooling: true, until: run.retryAt, why: "chain", untilMs: run.retryAtMs, retryAfterMs: run.retryAfterMs, methods: rows };
    if (rows.length > 0 && rows.every((r) => r.blocked)) {
      const next = Math.min(...rows.map((r) => r.retryAtMs as number));
      return { cooling: true, until: new Date(next).toISOString(), why: "fetchers", untilMs: next, retryAfterMs: next - now, methods: rows };
    }
    return { cooling: false, until: null, why: null, untilMs: null, retryAfterMs: 0, methods: rows };
  }

  /** FetcherHealth (types.ts): last_ok, last_error_class (Second Brain's name), failures, cooling_down. */
  toFetcherHealth(methodName: string): FetcherHealthShape {
    const m = this.view(methodName);
    const now = this.clock();
    return {
      last_ok: m.lastOkAt === null ? null : new Date(m.lastOkAt).toISOString(),
      last_error_class: m.lastErrorClass,
      failures: m.failures,
      cooling_down: m.cooldownUntil !== null && m.cooldownUntil > now,
    };
  }
  toFetcherHealthMap(methods: readonly string[] = this.cfg.methods): Record<string, FetcherHealthShape> {
    const out: Record<string, FetcherHealthShape> = {};
    for (const m of methods) out[m] = this.toFetcherHealth(m);
    return out;
  }

  /** Forget everything (a manual "clear cool-downs"). */
  reset(): void {
    this.st = emptyState(this.clock());
    this.persist();
  }
}
