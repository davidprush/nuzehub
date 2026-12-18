/**
 * Modular Plan Stage B4: the native YouTube caption fetch chain. Pure TypeScript (shadow-only through B8; Stage B9's native engine
 * uses it when NUZEHUB_YT_ENGINE=native, with the gate and policy still injected).
 *
 * Mirrors Second Brain 1.6.8 brainlib/youtube/fetchers.py (Chain.run, YtDlpFetcher, InnertubeFetcher):
 *   - methods, in a configurable order with per-method on/off switches (retrieval.fetcher_order / fetchers_enabled):
 *       "yt-dlp"      optional, through an injected YtDlpPort (captions-ytdlp.ts auto-detects the binary; absent = skipped)
 *       "innertube"   POST youtubei/v1/player -> captionTracks -> timedtext (fmt=json3)            (fetchers.py #3)
 *       "watch-page"  GET /watch?v= -> ytInitialPlayerResponse -> captionTracks -> timedtext          (same parsing)
 *       "timedtext"   bare /api/timedtext?v=&lang=&fmt=json3, one try per preferred language       (#3's last try)
 *   - outcomes as fetchers.py: NoCaptions -> "no-captions" (chain stops), Restricted -> "restricted" (stops),
 *     Unavailable -> "error" final (stops), Waiting (live / upcoming) -> "retry" waiting-for-vod (stops); any other
 *     failure is a failure of THAT method only and the next enabled method is tried; when all fail -> "retry";
 *   - a finer "kind" rides along: ok, no_captions, private, members_only, age_restricted, restricted, unavailable, live,
 *     upcoming, rate_limited, bot_check, timeout, cooling_down, error;
 *   - every request goes through the Stage B3 CooldownController (gate.guardRequest, keyed "fetch:<method>" as Second
 *     Brain keys fetcher health), so no request is ever made while a method cools down or is over an hourly cap; 429,
 *     bot checks and consent walls start that method's exponential cool-down; video-specific outcomes never count
 *     against a method.
 *
 * The gate and the failure policy are injected (structural types below match cooldown.ts's CooldownController and its
 * exported classifiers), so this file has no node:* imports and no import of the cool-down module: nothing in NuzeHub
 * calls the chain yet, and it writes nothing anywhere (no vault, no data/).
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { CaptionError, parseCaptions, pickTrack, toTranscriptSegments, type CaptionSegment, type Segment, type Track } from "./captions-parse.ts";

export const CAPTIONS_SCHEMA = "nuzehub-youtube-captions/1";
export const CAPTION_METHODS = ["yt-dlp", "innertube", "watch-page", "timedtext"] as const;
export type CaptionMethod = (typeof CAPTION_METHODS)[number];
export const VIDEO_ID_RE = /^[0-9A-Za-z_-]{11}$/;
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/;
export const YT_ORIGIN = "https://www.youtube.com";
/** fetchers.py InnertubeFetcher.CLIENT */
export const INNERTUBE_CLIENT = { clientName: "WEB", clientVersion: "2.20261120.01.00", hl: "en" } as const;
/**
 * Player clients the innertube method can speak as. "WEB" is Second Brain's. A live check on BotMachine (Dec 12, 2026) found
 * WEB answering UNPLAYABLE "The page needs to be reloaded." for a public video while ANDROID and IOS returned caption tracks
 * with no PO token, so (Stage B9, David's choice) the default is ANDROID with IOS as the fallback client; the choice stays a
 * setting (innertubeClient / innertubeFallback) so it can be changed without code (WEB, ANDROID or IOS).
 */
export const INNERTUBE_CLIENTS = {
  WEB: INNERTUBE_CLIENT,
  ANDROID: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, hl: "en" },
  IOS: { clientName: "IOS", clientVersion: "20.10.4", deviceModel: "iPhone16,2", hl: "en" },
} as const;
export type InnertubeClientName = keyof typeof INNERTUBE_CLIENTS;

// --- settings ----------------------------------------------------------------------------------------------------------
export type CaptionSettings = {
  /** Method order (unknown names are reported and skipped). */
  methods?: readonly string[];
  /** Per-method switch; a method missing here is on. */
  enabled?: Partial<Record<string, boolean>>;
  /** Caption languages, in order (Second Brain retrieval.languages). */
  languages?: readonly string[];
  /** Manual (official) tracks before auto tracks, as Second Brain does. false swaps the two groups. */
  preferManual?: boolean;
  /** Per-method request timeout in ms (yt-dlp gets longer: it is a whole subprocess). */
  timeoutMs?: Partial<Record<string, number>>;
  /** Base origin for the pure methods (tests point it at a loopback server). */
  origin?: string;
  /** The innertube player client: "ANDROID" (default since Stage B9), "IOS" or "WEB" (Second Brain's). */
  innertubeClient?: string;
  /** Clients tried next, in order, when the first one's answer is unusable (unplayable / bad payload / PO token). Default:
   * ["IOS"] after ANDROID; none after an explicitly chosen IOS or WEB (so WEB alone gives Second Brain's exact behaviour). */
  innertubeFallback?: readonly string[];
};
export type ResolvedCaptionSettings = {
  methods: string[];
  unknown: string[];
  enabled: Record<string, boolean>;
  languages: string[];
  preferManual: boolean;
  timeoutMs: Record<string, number>;
  origin: string;
  innertubeClient: InnertubeClientName;
  /** The full client chain the innertube method uses: innertubeClient first, then its fallbacks (Stage B9). */
  innertubeClients: InnertubeClientName[];
};
export const DEFAULT_CAPTION_SETTINGS: ResolvedCaptionSettings = {
  methods: [...CAPTION_METHODS],
  unknown: [],
  enabled: { "yt-dlp": true, innertube: true, "watch-page": true, timedtext: true },
  languages: ["en", "en-US", "en-GB"],
  preferManual: true,
  timeoutMs: { "yt-dlp": 300_000, innertube: 15_000, "watch-page": 15_000, timedtext: 15_000 },
  origin: YT_ORIGIN,
  innertubeClient: "ANDROID",
  innertubeClients: ["ANDROID", "IOS"],
};
/** Stage B9: the fallback client after each primary when the setting does not name any. */
const DEFAULT_FALLBACK: Record<InnertubeClientName, InnertubeClientName[]> = { ANDROID: ["IOS"], IOS: [], WEB: [] };
const asClient = (v: unknown): InnertubeClientName | null => {
  const c = String(v ?? "").trim().toUpperCase();
  return c === "ANDROID" || c === "IOS" || c === "WEB" ? c : null;
};
const isKnown = (m: string): m is CaptionMethod => (CAPTION_METHODS as readonly string[]).includes(m);

export function resolveCaptionSettings(s: CaptionSettings = {}): ResolvedCaptionSettings {
  const d = DEFAULT_CAPTION_SETTINGS;
  const order: string[] = [];
  const unknown: string[] = [];
  for (const raw of s.methods ?? d.methods) {
    const m = String(raw).trim();
    if (!m || order.includes(m) || unknown.includes(m)) continue;
    (isKnown(m) ? order : unknown).push(m);
  }
  const enabled: Record<string, boolean> = { ...d.enabled };
  for (const [k, v] of Object.entries(s.enabled ?? {})) if (isKnown(k) && typeof v === "boolean") enabled[k] = v;
  const langs = (s.languages ?? d.languages).map((l) => String(l).trim()).filter((l, i, a) => LANG_RE.test(l) && a.indexOf(l) === i);
  const timeoutMs: Record<string, number> = { ...d.timeoutMs };
  for (const [k, v] of Object.entries(s.timeoutMs ?? {})) if (isKnown(k) && typeof v === "number" && Number.isFinite(v) && v >= 0) timeoutMs[k] = Math.floor(v);
  let origin = d.origin;
  if (typeof s.origin === "string") {
    try {
      const u = new URL(s.origin);
      const loop = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
      if (u.protocol === "https:" || (u.protocol === "http:" && loop)) origin = u.origin;
    } catch {
      /* keep the default */
    }
  }
  const innertubeClient: InnertubeClientName = asClient(s.innertubeClient) ?? d.innertubeClient;
  const fb = Array.isArray(s.innertubeFallback) ? s.innertubeFallback.map(asClient).filter((c): c is InnertubeClientName => c !== null) : DEFAULT_FALLBACK[innertubeClient];
  const innertubeClients = [innertubeClient, ...fb].filter((c, i, a) => a.indexOf(c) === i);
  return { methods: order, unknown, enabled, languages: langs.length ? langs : [...d.languages], preferManual: s.preferManual !== false, timeoutMs, origin, innertubeClient, innertubeClients };
}

// --- injected gate (Stage B3 CooldownController) and failure policy (cooldown.ts classifiers) ------------------------------
export type GateFailure = {
  class: string;
  sbKind: string;
  message: string;
  status: number;
  retryable: boolean;
  cooldown: boolean;
  countsAsFailure: boolean;
  scope: "method" | "video";
  retryAfterMs: number | null;
};
export type GateBlocked = { allowed: false; reason: "cooling_down" | "hourly_cap"; method: string; retryAtMs: number; retryAt: string; retryAfterMs: number; detail: string | null; failures: number };
export type GateDecision = { allowed: true; method: string; waitMs: number } | GateBlocked;
export type GateResult<T> =
  | { dispatched: false; ok: false; decision: GateBlocked }
  | { dispatched: true; ok: true; value: T; waitedMs: number }
  | { dispatched: true; ok: false; failure: GateFailure; value?: T; cooldownUntilMs: number | null; waitedMs: number };
export interface CaptionGate {
  canRequest(method: string): GateDecision;
  guardRequest<T>(method: string, fn: (ctx: { method: string; signal: AbortSignal }) => Promise<T> | T, opts?: { timeoutMs?: number; inspect?: false }): Promise<GateResult<T>>;
  recordFailure(method: string, failure: GateFailure): unknown;
}
export type FetchResponseLike = { status: number; ok?: boolean; url?: string; headers?: { get(name: string): string | null }; clone?(): FetchResponseLike; text(): Promise<string> };
export interface FailurePolicy {
  makeFailure(cls: string, init?: { message?: string; status?: number; scope?: "method" | "video" }): GateFailure;
  inspectResponse(res: FetchResponseLike, opts?: { expect?: "xml" | "json" | "html" | "any"; notFoundScope?: "video" | "method" }): Promise<GateFailure | null>;
  classifyPlayability(status: string, reason?: string): GateFailure | null;
  classifyMessage(text: string): GateFailure;
}
export type FetchLike = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: "follow" }) => Promise<FetchResponseLike>;

/** What the optional yt-dlp adapter hands back (captions-ytdlp.ts YtDlpAdapter implements this). */
export type YtDlpSubs = {
  exitCode: number | null;
  timedOut: boolean;
  spawnError?: string | null;
  info: Record<string, unknown> | null;
  /** lang -> caption file (extension without the dot, body text) */
  files: Record<string, { ext: string; body: string }>;
  stderr: string;
};
export interface YtDlpPort {
  available(): boolean;
  subs(url: string, langs: readonly string[], opts: { signal?: AbortSignal; timeoutMs?: number }): Promise<YtDlpSubs>;
}

export type CaptionDeps = {
  gate: CaptionGate;
  policy: FailurePolicy;
  /** globalThis.fetch by default */
  fetch?: FetchLike;
  /** The optional yt-dlp adapter; absent = the yt-dlp method is skipped ("yt-dlp not installed"). */
  ytdlp?: YtDlpPort | null;
  now?: () => number;
};

// --- outcome -----------------------------------------------------------------------------------------------------------
/** fetchers.py Outcome.status */
export type SbStatus = "done" | "no-captions" | "restricted" | "error" | "retry";
export type CaptionOutcomeKind =
  | "ok" | "no_captions" | "private" | "members_only" | "age_restricted" | "restricted" | "unavailable" | "live" | "upcoming"
  | "rate_limited" | "bot_check" | "timeout" | "cooling_down" | "error";
export type AttemptResult = "ok" | "no_captions" | "terminal" | "failed" | "unavailable-method" | "cooling_down" | "hourly_cap" | "disabled" | "unknown-method";
export type MethodAttempt = { method: string; result: AttemptResult; detail: string; requests: number; errorClass: string | null; elapsedMs: number };
export type CaptionMeta = { title: string; channel_id: string; channel_title: string; published: string; duration_s: number | null };
export type CaptionOutcome = {
  schema: typeof CAPTIONS_SCHEMA;
  videoId: string;
  status: SbStatus;
  kind: CaptionOutcomeKind;
  /** an error that must not be retried (deleted video), as Outcome.final */
  final: boolean;
  method: string | null;
  /** transcript_source token: yt-dlp-manual | yt-dlp-auto | innertube | watch-page | timedtext */
  source: string | null;
  language: string | null;
  captions: "manual" | "auto" | "";
  segments: CaptionSegment[];
  meta: Partial<CaptionMeta>;
  error: string;
  /** Second Brain's Outcome.tried lines ("innertube: ok", "yt-dlp: cooling down", ...) */
  tried: string[];
  attempts: MethodAttempt[];
  /** HTTP requests / yt-dlp runs actually dispatched */
  requests: number;
  /** when every method was blocked: the earliest time one may be tried again */
  retryAtMs: number | null;
  elapsedMs: number;
};

type Ok = { kind: "ok"; segs: Segment[]; lang: string; auto: boolean; source: string; meta: Partial<CaptionMeta> };
type MethodResult =
  | Ok
  | { kind: "no_captions"; message: string }
  | { kind: "terminal"; failure: GateFailure }
  | { kind: "failed"; failure: GateFailure }
  | { kind: "blocked"; decision: GateBlocked };

/** Thrown inside a guarded request so the gate records the classified failure (classifyThrown reads .failure). */
export class CaptionMethodError extends Error {
  failure: GateFailure;
  constructor(failure: GateFailure) {
    super(failure.message);
    this.name = "CaptionMethodError";
    this.failure = failure;
  }
}

const RESTRICTED_RE = /members[- ]only|join this channel|private video|sign in to confirm your age|age[- ]restricted|inappropriate for some users|requires payment|premium/i;
const UNAVAILABLE_RE = /video unavailable|has been removed|no longer available|account .*terminated|does not exist|incomplete youtube id/i;
const LIVE_RE = /premieres in|live event will begin|is_upcoming|this live event|is not available yet/i;
const POTOKEN_RE = /po ?token|missing subtitles|subtitles .* require|exp=xpe/i;

/** The finer kind for a stop outcome (the status stays Second Brain's). */
export function terminalKind(f: GateFailure): CaptionOutcomeKind {
  const m = f.message;
  if (f.class === "unavailable") return "unavailable";
  if (f.class === "live") return /upcoming|premieres|will begin|not available yet|LIVE_STREAM_OFFLINE/i.test(m) ? "upcoming" : "live";
  if (f.class === "restricted") {
    if (/\bprivate\b/i.test(m)) return "private";
    if (/members?[- ]only|join this channel|\bmembers?\b|subscriber_only/i.test(m)) return "members_only";
    if (/\bage\b|age[- ]restricted|AGE_CHECK|confirm your age|AgeRestricted|inappropriate/i.test(m)) return "age_restricted";
    return "restricted";
  }
  return "error";
}
function failedKind(cls: string | null): CaptionOutcomeKind {
  if (cls === "rate-limited" || cls === "quota") return "rate_limited";
  if (cls === "bot-check") return "bot_check";
  if (cls === "timeout") return "timeout";
  return "error";
}

function trimMsg(s: string, n: number): string {
  return String(s).replace(/\s+/g, " ").trim().slice(0, n);
}

// --- the chain ---------------------------------------------------------------------------------------------------------
/** Read-only plan: which methods would run, in which order, and why the others are skipped. Makes no request. */
export function planCaptionChain(settings: CaptionSettings, deps: Pick<CaptionDeps, "gate" | "ytdlp">): Array<{ method: string; runs: boolean; why: string }> {
  const s = resolveCaptionSettings(settings);
  const out: Array<{ method: string; runs: boolean; why: string }> = [];
  for (const m of s.unknown) out.push({ method: m, runs: false, why: "unknown method" });
  for (const m of s.methods) {
    if (!s.enabled[m]) out.push({ method: m, runs: false, why: "disabled" });
    else if (m === "yt-dlp" && !(deps.ytdlp && deps.ytdlp.available())) out.push({ method: m, runs: false, why: "yt-dlp not installed" });
    else {
      const d = deps.gate.canRequest(fetchKeyFor(m));
      out.push(d.allowed ? { method: m, runs: true, why: "" } : { method: m, runs: false, why: d.reason === "hourly_cap" ? "hourly cap" : "cooling down" });
    }
  }
  return out;
}

/** Second Brain keys a fetcher's health "fetch:<name>"; the B3 controller uses the same key. */
export function fetchKeyFor(method: string): string {
  return "fetch:" + method;
}

export async function runCaptionChain(videoId: string, settings: CaptionSettings, deps: CaptionDeps): Promise<CaptionOutcome> {
  const clock = deps.now ?? (() => Date.now());
  const t0 = clock();
  const s = resolveCaptionSettings(settings);
  const out: CaptionOutcome = {
    schema: CAPTIONS_SCHEMA, videoId, status: "retry", kind: "error", final: false, method: null, source: null, language: null, captions: "",
    segments: [], meta: {}, error: "", tried: [], attempts: [], requests: 0, retryAtMs: null, elapsedMs: 0,
  };
  const done = () => {
    out.elapsedMs = Math.max(0, clock() - t0);
    return out;
  };
  if (!VIDEO_ID_RE.test(String(videoId))) {
    out.status = "error";
    out.kind = "error";
    out.final = true;
    out.error = "invalid video id";
    return done();
  }
  for (const m of s.unknown) out.attempts.push({ method: m, result: "unknown-method", detail: "unknown method", requests: 0, errorClass: null, elapsedMs: 0 });
  let lastClass: string | null = null;
  let blockedAt: number[] = [];
  let dispatchedAny = false;
  for (const name of s.methods) {
    if (!s.enabled[name]) {
      out.attempts.push({ method: name, result: "disabled", detail: "disabled", requests: 0, errorClass: null, elapsedMs: 0 });
      continue;
    }
    if (name === "yt-dlp" && !(deps.ytdlp && deps.ytdlp.available())) {
      out.tried.push("yt-dlp: yt-dlp not installed");
      out.attempts.push({ method: name, result: "unavailable-method", detail: "yt-dlp not installed", requests: 0, errorClass: null, elapsedMs: 0 });
      continue;
    }
    const key = fetchKeyFor(name);
    const pre = deps.gate.canRequest(key);
    if (!pre.allowed) {
      const cap = pre.reason === "hourly_cap";
      out.tried.push(name + (cap ? ": hourly cap" : ": cooling down"));
      out.attempts.push({ method: name, result: cap ? "hourly_cap" : "cooling_down", detail: pre.retryAt, requests: 0, errorClass: null, elapsedMs: 0 });
      blockedAt.push(pre.retryAtMs);
      continue;
    }
    const ctx = new MethodCtx(name, key, s, deps);
    const ta = clock();
    let r: MethodResult;
    try {
      r = await runMethod(name as CaptionMethod, videoId, ctx);
    } catch (e) {
      // a programming error inside a method is still only that method's failure
      r = { kind: "failed", failure: deps.policy.makeFailure("unknown", { message: name + ": " + (e instanceof Error ? e.message : String(e)) }) };
    }
    out.requests += ctx.requests;
    if (ctx.requests > 0) dispatchedAny = true;
    const el = Math.max(0, clock() - ta);
    if (r.kind === "ok") {
      out.attempts.push({ method: name, result: "ok", detail: r.source, requests: ctx.requests, errorClass: null, elapsedMs: el });
      out.tried.push(name + ": ok");
      Object.assign(out, { status: "done", kind: "ok", method: name, source: r.source, language: r.lang, captions: r.auto ? "auto" : "manual", meta: r.meta, error: "" });
      out.segments = toTranscriptSegments(videoId, r.segs);
      return done();
    }
    if (r.kind === "no_captions") {
      out.attempts.push({ method: name, result: "no_captions", detail: r.message, requests: ctx.requests, errorClass: null, elapsedMs: el });
      out.tried.push(name + ": no captions");
      Object.assign(out, { status: "no-captions", kind: "no_captions", method: name, error: trimMsg(r.message, 300) });
      return done();
    }
    if (r.kind === "terminal") {
      const f = r.failure;
      const kind = terminalKind(f);
      out.attempts.push({ method: name, result: "terminal", detail: f.message, requests: ctx.requests, errorClass: f.class, elapsedMs: el });
      out.method = name;
      out.kind = kind;
      if (f.class === "restricted") {
        out.status = "restricted";
        out.tried.push(name + ": restricted");
        out.error = trimMsg(f.message, 300);
      } else if (f.class === "unavailable") {
        out.status = "error";
        out.final = true;
        out.tried.push(name + ": unavailable");
        out.error = trimMsg(f.message, 300);
      } else {
        out.status = "retry";
        out.tried.push(name + ": waiting");
        out.error = "waiting-for-vod: " + trimMsg(f.message, 200);
      }
      return done();
    }
    if (r.kind === "blocked") {
      const cap = r.decision.reason === "hourly_cap";
      out.tried.push(name + (cap ? ": hourly cap" : ": cooling down"));
      out.attempts.push({ method: name, result: cap ? "hourly_cap" : "cooling_down", detail: r.decision.retryAt, requests: ctx.requests, errorClass: null, elapsedMs: el });
      blockedAt.push(r.decision.retryAtMs);
      continue;
    }
    lastClass = r.failure.class;
    out.attempts.push({ method: name, result: "failed", detail: r.failure.message, requests: ctx.requests, errorClass: r.failure.class, elapsedMs: el });
    out.tried.push(name + ": " + r.failure.sbKind + ": " + trimMsg(r.failure.message, 120));
  }
  out.status = "retry";
  out.error = "every transcript fetcher failed: " + (out.tried.length ? out.tried.join("; ") : "none enabled").slice(0, 600);
  if (!dispatchedAny && blockedAt.length) {
    out.kind = "cooling_down";
    out.retryAtMs = Math.min(...blockedAt);
  } else out.kind = failedKind(lastClass);
  return done();
}

// --- per-method plumbing -----------------------------------------------------------------------------------------------
class MethodCtx {
  requests = 0;
  readonly fetchImpl: FetchLike;
  readonly name: string;
  readonly key: string;
  readonly s: ResolvedCaptionSettings;
  readonly deps: CaptionDeps;
  constructor(name: string, key: string, s: ResolvedCaptionSettings, deps: CaptionDeps) {
    this.name = name;
    this.key = key;
    this.s = s;
    this.deps = deps;
    const g = (globalThis as { fetch?: unknown }).fetch;
    this.fetchImpl = deps.fetch ?? ((url, init) => (g as (u: string, i: unknown) => Promise<FetchResponseLike>)(url, init));
  }
  fail(cls: string, message: string, scope?: "method" | "video"): GateFailure {
    return this.deps.policy.makeFailure(cls, { message: this.name + ": " + message, scope });
  }
  /** One guarded request. Returns its value, or the failure / block the gate reported (the gate has already recorded it). */
  async guarded<T>(fn: (signal: AbortSignal) => Promise<T>, graceMs = 0): Promise<{ ok: true; value: T } | { ok: false; failure: GateFailure } | { ok: false; blocked: GateBlocked }> {
    const t = this.s.timeoutMs[this.name];
    const r = await this.deps.gate.guardRequest(this.key, async ({ signal }) => fn(signal), { inspect: false, timeoutMs: t > 0 ? t + graceMs : 0 });
    if (!r.dispatched) return { ok: false, blocked: r.decision };
    this.requests += 1;
    if (r.ok) return { ok: true, value: r.value };
    return { ok: false, failure: r.failure };
  }
  /** A failure found after the request came back fine (bad payload, PO token): record it against the method, as source_failed. */
  record(f: GateFailure): GateFailure {
    if (f.scope === "method") this.deps.gate.recordFailure(this.key, f);
    return f;
  }
  async http(url: string, init: { method?: string; headers?: Record<string, string>; body?: string }, expect: "json" | "html", signal: AbortSignal): Promise<string> {
    const res = await this.fetchImpl(url, { ...init, signal, redirect: "follow" });
    const bad = await this.deps.policy.inspectResponse(res, { expect, notFoundScope: "method" });
    if (bad) throw new CaptionMethodError({ ...bad, message: this.name + ": " + bad.message });
    return res.text();
  }
}

function asResult<T>(r: { ok: true; value: T } | { ok: false; failure: GateFailure } | { ok: false; blocked: GateBlocked }): MethodResult | null {
  if (r.ok) return null;
  if ("blocked" in r) return { kind: "blocked", decision: r.blocked };
  const f = r.failure;
  if (f.class === "restricted" || f.class === "unavailable" || f.class === "live") return { kind: "terminal", failure: f };
  return { kind: "failed", failure: f };
}

async function runMethod(name: CaptionMethod, vid: string, ctx: MethodCtx): Promise<MethodResult> {
  if (name === "yt-dlp") return ytDlpMethod(vid, ctx);
  if (name === "timedtext") return bareTimedtext(vid, ctx);
  if (name === "innertube") return innertubeChain(vid, ctx);
  return playerMethod(name, vid, ctx);
}

/** Failure classes after which the next innertube client is tried: the answer was unusable for THIS client (UNPLAYABLE
 * "page needs to be reloaded", a bad or empty payload, a PO-token caption URL). Rate limits, bot checks, timeouts and
 * cool-downs stop at once (politeness first), and terminal / no-captions outcomes are the video's, not the client's. */
const CLIENT_FALLBACK_CLASSES = new Set(["bad-payload", "empty-body", "unknown"]);

/** Stage B9: innertube through the client chain (default ANDROID, then IOS). One method attempt; each client is one guarded request. */
async function innertubeChain(vid: string, ctx: MethodCtx): Promise<MethodResult> {
  const clients = ctx.s.innertubeClients.length ? ctx.s.innertubeClients : [ctx.s.innertubeClient];
  let r: MethodResult = { kind: "failed", failure: ctx.fail("unknown", "no innertube client") };
  for (let i = 0; i < clients.length; i++) {
    r = await playerMethod("innertube", vid, ctx, clients[i]);
    if (r.kind !== "failed" || !CLIENT_FALLBACK_CLASSES.has(r.failure.class) || r.failure.cooldown || i === clients.length - 1) return r;
  }
  return r;
}

// innertube / watch-page ------------------------------------------------------------------------------------------------
type PlayerJson = Record<string, unknown>;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** ytInitialPlayerResponse = {...}; from a watch page (balanced braces, strings respected). */
export function extractPlayerResponse(html: string): PlayerJson | null {
  const m = /ytInitialPlayerResponse\s*=\s*\{/.exec(html);
  if (!m) return null;
  const start = m.index + m[0].length - 1;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < html.length && i < start + 5_000_000; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try {
          const v = JSON.parse(html.slice(start, i + 1));
          return v && typeof v === "object" && !Array.isArray(v) ? (v as PlayerJson) : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function allowedTrackUrl(raw: string, origin: string): string | null {
  let url = raw;
  if (url.startsWith("/")) url = origin + url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const o = new URL(origin);
  const yt = u.protocol === "https:" && (host === "youtube.com" || host.endsWith(".youtube.com"));
  if (!yt && u.host !== o.host) return null;
  return u.toString();
}

async function playerMethod(name: "innertube" | "watch-page", vid: string, ctx: MethodCtx, client: InnertubeClientName = ctx.s.innertubeClient): Promise<MethodResult> {
  const origin = ctx.s.origin;
  const got = await ctx.guarded(async (signal) => {
    let d: PlayerJson | null;
    if (name === "innertube") {
      const body = JSON.stringify({ context: { client: INNERTUBE_CLIENTS[client] }, videoId: vid });
      const raw = await ctx.http(origin + "/youtubei/v1/player?prettyPrint=false", { method: "POST", body, headers: { "Content-Type": "application/json" } }, "json", signal);
      if (!raw.trim()) throw new CaptionMethodError(ctx.fail("empty-body", "empty player response"));
      try {
        d = obj(JSON.parse(raw));
      } catch {
        throw new CaptionMethodError(ctx.fail("bad-payload", "player response is not JSON"));
      }
    } else {
      const html = await ctx.http(origin + "/watch?v=" + vid + "&hl=en", { headers: { "Accept-Language": "en" } }, "html", signal);
      d = extractPlayerResponse(html);
      if (!d) throw new CaptionMethodError(ctx.fail("bad-payload", "watch page without a player response"));
    }
    const ps = obj(d.playabilityStatus);
    const st = String(ps.status ?? "");
    const reason = String(ps.reason ?? "");
    const pf = ctx.deps.policy.classifyPlayability(st, reason);
    if (pf) throw new CaptionMethodError({ ...pf, message: pf.message.replace(/^innertube: /, name + ": ") });
    return d;
  });
  const stop = asResult(got);
  if (stop) return stop;
  const d = (got as { ok: true; value: PlayerJson }).value;
  const vd = obj(d.videoDetails);
  const mf = obj(obj(d.microformat).playerMicroformatRenderer);
  const len = String(vd.lengthSeconds ?? "");
  const meta: Partial<CaptionMeta> = {
    title: String(vd.title ?? ""), channel_id: String(vd.channelId ?? ""), channel_title: String(vd.author ?? ""),
    published: String(mf.publishDate ?? "").slice(0, 10), duration_s: /^\d+$/.test(len) ? parseInt(len, 10) : null,
  };
  if (vd.isUpcoming || vd.isLive) return { kind: "terminal", failure: ctx.fail("live", vd.isUpcoming ? "upcoming" : "live", "video") };
  const caps = obj(obj(d.captions).playerCaptionsTracklistRenderer).captionTracks;
  if (!Array.isArray(caps) || caps.length === 0) return { kind: "no_captions", message: name + ": playable, no caption tracks" };
  const tracks: Track<string>[] = [];
  for (const c of caps) {
    const o = obj(c);
    if (o.baseUrl) tracks.push({ lang: String(o.languageCode ?? ""), auto: o.kind === "asr", ref: String(o.baseUrl) });
  }
  const best = pickTrack(tracks, ctx.s.languages, ctx.s.preferManual);
  if (!best) return { kind: "failed", failure: ctx.record(ctx.fail("bad-payload", "caption tracks without URLs")) };
  const raw = String(best.ref);
  if (raw.includes("exp=xpe") || /[?&](pot|potc)=/.test(raw)) return { kind: "failed", failure: ctx.record(ctx.fail("unknown", "PoTokenRequired (caption URL needs a PO token)")) };
  const url = allowedTrackUrl(raw, origin);
  if (!url) return { kind: "failed", failure: ctx.record(ctx.fail("bad-payload", "caption URL is not on YouTube")) };
  const tt = await ctx.guarded(async (signal) => {
    const body = await ctx.http(url + (url.includes("?") ? "&" : "?") + "fmt=json3", {}, "json", signal);
    if (!body.trim()) throw new CaptionMethodError(ctx.fail("empty-body", "timedtext returned an empty body"));
    try {
      return parseCaptions(body);
    } catch (e) {
      throw new CaptionMethodError(ctx.fail("bad-payload", e instanceof CaptionError ? e.message : "caption body unreadable"));
    }
  });
  const stop2 = asResult(tt);
  if (stop2) return stop2;
  return { kind: "ok", segs: (tt as { ok: true; value: Segment[] }).value, lang: best.lang, auto: best.auto, source: name, meta };
}

// bare timedtext ------------------------------------------------------------------------------------------------------------
async function bareTimedtext(vid: string, ctx: MethodCtx): Promise<MethodResult> {
  let last: MethodResult | null = null;
  for (const lang of ctx.s.languages) {
    const q = new URLSearchParams({ v: vid, lang, fmt: "json3" }).toString();
    const r = await ctx.guarded(async (signal) => {
      const body = await ctx.http(ctx.s.origin + "/api/timedtext?" + q, {}, "json", signal);
      if (!body.trim()) return null;
      try {
        return parseCaptions(body);
      } catch (e) {
        throw new CaptionMethodError(ctx.fail("bad-payload", e instanceof CaptionError ? e.message : "caption body unreadable"));
      }
    });
    if (r.ok) {
      if (r.value) return { kind: "ok", segs: r.value, lang, auto: false, source: "timedtext", meta: {} };
      continue;
    }
    last = asResult(r);
    if (last && (last.kind === "blocked" || (last.kind === "failed" && last.failure.cooldown))) return last;
  }
  if (last) return last;
  return { kind: "failed", failure: ctx.record(ctx.fail("empty-body", "bare timedtext returned an empty body")) };
}

// yt-dlp ------------------------------------------------------------------------------------------------------------------
const lastLine = (s: string) => {
  const lines = String(s).trim().split(/\r?\n/).filter((l) => l.trim());
  return lines.length ? lines[lines.length - 1] : "";
};

function ytMeta(info: Record<string, unknown>): Partial<CaptionMeta> {
  const up = String(info.upload_date ?? "");
  return {
    title: String(info.title ?? ""), channel_id: String(info.channel_id ?? ""), channel_title: String(info.channel ?? info.uploader ?? ""),
    published: up.length === 8 ? up.slice(0, 4) + "-" + up.slice(4, 6) + "-" + up.slice(6, 8) : "",
    duration_s: typeof info.duration === "number" && Number.isFinite(info.duration) ? Math.trunc(info.duration) : null,
  };
}

async function ytDlpMethod(vid: string, ctx: MethodCtx): Promise<MethodResult> {
  const y = ctx.deps.ytdlp as YtDlpPort;
  const url = "https://www.youtube.com/watch?v=" + vid;
  const call = (langs: readonly string[]) =>
    ctx.guarded(async (signal) => {
      const r = await y.subs(url, langs, { signal, timeoutMs: ctx.s.timeoutMs["yt-dlp"] });
      if (r.timedOut) throw new CaptionMethodError(ctx.fail("timeout", "yt-dlp timed out"));
      if (r.spawnError) throw new CaptionMethodError(ctx.fail("unreachable", "yt-dlp could not start: " + r.spawnError));
      if (r.exitCode !== 0 && !r.info) {
        const last = lastLine(r.stderr) || "exit " + r.exitCode;
        const f = ctx.deps.policy.classifyMessage(last);
        throw new CaptionMethodError({ ...f, message: "yt-dlp: " + f.message });
      }
      return r;
    }, 5_000); // the adapter enforces the timeout itself (kills yt-dlp, removes its temp folder); the gate's limit is only a backstop
  const first = await call(ctx.s.languages);
  const stop = asResult(first);
  if (stop) return stop;
  let r = (first as { ok: true; value: YtDlpSubs }).value;
  const info = r.info ?? {};
  const live = String(info.live_status ?? "");
  const avail = String(info.availability ?? "");
  if (live === "is_upcoming") return { kind: "terminal", failure: ctx.fail("live", "is_upcoming", "video") };
  if (live === "is_live" || live === "post_live") return { kind: "terminal", failure: ctx.fail("live", live, "video") };
  if (avail === "private") return { kind: "terminal", failure: ctx.fail("restricted", "private", "video") };
  if (avail === "subscriber_only") return { kind: "terminal", failure: ctx.fail("restricted", "subscriber_only (members only)", "video") };
  if (avail === "premium_only" || avail === "needs_auth") return { kind: "terminal", failure: ctx.fail("restricted", avail, "video") };
  const manual = new Set(Object.keys(obj(info.subtitles)).filter((l) => l !== "live_chat"));
  const autos = new Set(Object.keys(obj(info.automatic_captions)).filter((l) => l !== "live_chat"));
  let files = { ...r.files };
  if (Object.keys(files).length === 0) {
    if (manual.size === 0 && autos.size === 0) {
      if (POTOKEN_RE.test(r.stderr || "")) return { kind: "failed", failure: ctx.record(ctx.fail("unknown", "caption tracks withheld (PO token needed)")) };
      if (!r.info) return { kind: "failed", failure: ctx.record(ctx.fail("bad-payload", "no info JSON")) };
      return { kind: "no_captions", message: "yt-dlp: no caption tracks" };
    }
    const tracks: Track[] = [...[...manual].map((lang) => ({ lang, auto: false })), ...[...autos].filter((l) => !manual.has(l)).map((lang) => ({ lang, auto: true }))];
    const best = pickTrack(tracks, ctx.s.languages, ctx.s.preferManual);
    if (!best) return { kind: "no_captions", message: "yt-dlp: no usable track" };
    const second = await call([best.lang]);
    const stop2 = asResult(second);
    if (stop2) return stop2;
    r = (second as { ok: true; value: YtDlpSubs }).value;
    files = { ...r.files };
    if (Object.keys(files).length === 0) return { kind: "failed", failure: ctx.record(ctx.fail("bad-payload", "track " + best.lang + " listed but not written")) };
  }
  const tracks: Track[] = Object.keys(files).map((lang) => ({ lang, auto: !manual.has(lang), ref: lang }));
  const best = pickTrack(tracks, ctx.s.languages, ctx.s.preferManual) as Track;
  const f = files[best.lang];
  const fmt = f.ext === "json3" ? "json3" : f.ext === "vtt" ? "vtt" : f.ext === "srt" ? "srt" : "xml";
  let segs: Segment[];
  try {
    segs = parseCaptions(f.body, fmt);
  } catch (e) {
    return { kind: "failed", failure: ctx.record(ctx.fail("bad-payload", e instanceof CaptionError ? e.message : "caption file unreadable")) };
  }
  return { kind: "ok", segs, lang: best.lang, auto: best.auto, source: best.auto ? "yt-dlp-auto" : "yt-dlp-manual", meta: ytMeta(info) };
}
