/**
 * Server-side cloud model calls: real fetches, streaming reads, health/cooldowns and the cloud part of
 * the fallback chain. Only imported from server functions. Keys come from the host store and are only
 * placed in the request to their own provider; they are never logged, returned or put into errors.
 */
import {
  buildCloudRequest,
  buildModelsRequest,
  classifyHttpError,
  cloudInfo,
  CloudError,
  cooldownMs,
  createSseParser,
  parseModelList,
  pieceFromEvent,
  scrubSecrets,
  textFromJsonReply,
  type Candidate,
  type CloudAsk,
  type CloudId,
  type HttpRequest,
} from "./cloud-llm.ts";

export type CloudHealth = {
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorKind: string | null;
  lastErrorAt: number | null;
  cooldownUntil: number;
  lastModel: string | null;
};

export type CloudFrame =
  | { type: "try"; id: CloudId; model: string }
  /** Text added since the previous frame (client appends). */
  | { type: "text"; id: CloudId; delta: string }
  | { type: "fail"; id: CloudId; model: string; kind: string; error: string }
  | { type: "done"; id: CloudId; model: string; text: string; ms: number }
  | { type: "error"; error: string; tried: CloudId[] };

const IDLE_MS = 60_000;
const health = new Map<CloudId, CloudHealth>();

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<Response>;

function entry(id: CloudId): CloudHealth {
  let h = health.get(id);
  if (!h) {
    h = { lastOkAt: null, lastError: null, lastErrorKind: null, lastErrorAt: null, cooldownUntil: 0, lastModel: null };
    health.set(id, h);
  }
  return h;
}

export function cloudHealth(): Record<string, CloudHealth> {
  return Object.fromEntries([...health.entries()].map(([id, h]) => [id, { ...h }]));
}

/** A new or cleared key starts the provider fresh. */
export function resetCloudHealth(id: CloudId): void {
  health.delete(id);
}

function markOk(id: CloudId, model: string): void {
  const h = entry(id);
  h.lastOkAt = Date.now();
  h.cooldownUntil = 0;
  h.lastModel = model;
}

function markFail(id: CloudId, error: CloudError): void {
  const h = entry(id);
  h.lastError = error.message;
  h.lastErrorKind = error.kind;
  h.lastErrorAt = Date.now();
  const pause = cooldownMs(error);
  h.cooldownUntil = pause ? Date.now() + pause : 0;
}

/** QA hook: NUZEHUB_AI_BASE_GROK / _OPENAI / _ANTHROPIC point a provider at a mock server. */
function baseOverride(id: CloudId): string | undefined {
  const raw = typeof process !== "undefined" ? process.env[`NUZEHUB_AI_BASE_${id.toUpperCase()}`] : undefined;
  return raw && /^https?:\/\//.test(raw) ? raw : undefined;
}

/** QA hook: comma list in NUZEHUB_AI_FAIL makes those providers fail on purpose. */
function injectedFailure(id: CloudId): boolean {
  const raw = typeof process !== "undefined" ? process.env.NUZEHUB_AI_FAIL : undefined;
  return Boolean(raw && raw.split(",").map((s) => s.trim()).includes(id));
}

function toCloudError(id: CloudId, error: unknown, key: string, idle: boolean): CloudError {
  if (error instanceof CloudError) return error;
  const label = cloudInfo(id)!.label;
  const name = error instanceof Error ? error.name : "";
  if (name === "AbortError" || name === "TimeoutError") {
    return new CloudError("timeout", idle ? `${label} stopped sending for ${IDLE_MS / 1000}s` : `${label} did not finish in time`);
  }
  const msg = error instanceof Error ? scrubSecrets(error.message, key) : "";
  return new CloudError("network", `${label} could not be reached${msg ? ` (${msg})` : ""}`);
}

async function send(req: HttpRequest, signal: AbortSignal, fetcher: FetchLike): Promise<Response> {
  return fetcher(req.url, { method: req.method, headers: req.headers, body: req.body, signal });
}

/**
 * One streamed request to one provider. `onText` gets the full text so far. Throws CloudError.
 */
export async function streamCloud(
  id: CloudId,
  ask: CloudAsk,
  key: string,
  opts: { timeoutMs?: number; onText?: (text: string) => void; fetcher?: FetchLike; idleMs?: number } = {},
): Promise<{ text: string; ms: number }> {
  const started = Date.now();
  const label = cloudInfo(id)!.label;
  if (!key) throw new CloudError("no-key", `No ${label} key is saved on this computer.`);
  if (injectedFailure(id)) throw new CloudError("server", `${label} failed (simulated by NUZEHUB_AI_FAIL)`);
  const fetcher = opts.fetcher ?? (fetch as unknown as FetchLike);
  const total = AbortSignal.timeout(Math.max(15_000, opts.timeoutMs ?? 180_000));
  const idleCtrl = new AbortController();
  const idleMs = opts.idleMs ?? IDLE_MS;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let idleFired = false;
  const poke = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleFired = true;
      idleCtrl.abort();
    }, idleMs);
  };
  const signal = AbortSignal.any([total, idleCtrl.signal]);
  const base = baseOverride(id);
  try {
    poke();
    let res = await send(buildCloudRequest(id, ask, key, { base }), signal, fetcher);
    if (!res.ok && res.status === 400 && id === "openai") {
      const detail = await res.text().catch(() => "");
      if (/reasoning|effort/i.test(detail)) {
        res = await send(buildCloudRequest(id, ask, key, { base, reasoning: false }), signal, fetcher);
      } else throw classifyHttpError(id, 400, detail, key, res.headers.get("retry-after"));
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw classifyHttpError(id, res.status, detail, key, res.headers.get("retry-after"));
    }
    const type = res.headers.get("content-type") ?? "";
    let text = "";
    let length = false;
    if (!res.body || type.includes("application/json")) {
      text = textFromJsonReply(id, await res.text());
      if (text) opts.onText?.(text);
    } else {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const sse = createSseParser();
      const handle = (chunk: string, flush: boolean) => {
        for (const ev of sse.push(chunk, flush)) {
          const piece = pieceFromEvent(id, ev, key);
          if (!piece) continue;
          if (piece.error) throw piece.error;
          if (piece.text) {
            text += piece.text;
            opts.onText?.(text);
          }
          if (piece.length) length = true;
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        poke();
        handle(decoder.decode(value, { stream: true }), false);
      }
      handle(decoder.decode(), true);
    }
    if (!text.trim()) {
      if (length) throw new CloudError("length", `${label} used its whole output budget before answering. Raise the token limit for this task in Settings.`);
      throw new CloudError("empty", `${label} returned an empty reply.`);
    }
    return { text: text.trim(), ms: Date.now() - started };
  } catch (error) {
    throw toCloudError(id, error, key, idleFired);
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
  }
}

/**
 * Tries each cloud candidate in order, yielding progress frames. A provider that fails, times out,
 * is rate limited or rejects its key is marked (with a cooldown) and the next one is tried.
 */
export async function* runCloudChain(
  candidates: Extract<Candidate, { kind: "cloud" }>[],
  ask: Omit<CloudAsk, "model">,
  keys: Partial<Record<CloudId, string>>,
  opts: { timeoutMs?: number; fetcher?: FetchLike } = {},
): AsyncGenerator<CloudFrame> {
  const tried: CloudId[] = [];
  const failures: string[] = [];
  for (const candidate of candidates) {
    tried.push(candidate.id);
    yield { type: "try", id: candidate.id, model: candidate.model };
    let latest = "";
    let sent = 0;
    let wake: (() => void) | null = null;
    let settled = false;
    let result: { text: string; ms: number } | null = null;
    let failure: CloudError | null = null;
    void streamCloud(candidate.id, { ...ask, model: candidate.model }, keys[candidate.id] ?? "", {
      timeoutMs: opts.timeoutMs,
      fetcher: opts.fetcher,
      onText: (text) => {
        latest = text;
        wake?.();
      },
    })
      .then((value) => {
        result = value;
      })
      .catch((error: unknown) => {
        failure = error instanceof CloudError ? error : new CloudError("network", "Request failed");
      })
      .finally(() => {
        settled = true;
        wake?.();
      });
    while (!settled || latest.length > sent) {
      if (latest.length > sent) {
        const delta = latest.slice(sent);
        sent = latest.length;
        yield { type: "text", id: candidate.id, delta };
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = null;
    }
    const done = result as { text: string; ms: number } | null;
    if (done) {
      markOk(candidate.id, candidate.model);
      yield { type: "done", id: candidate.id, model: candidate.model, text: done.text, ms: done.ms };
      return;
    }
    const err = (failure as CloudError | null) ?? new CloudError("network", "Request failed");
    markFail(candidate.id, err);
    failures.push(err.message);
    yield { type: "fail", id: candidate.id, model: candidate.model, kind: err.kind, error: err.message };
  }
  yield { type: "error", error: failures.length ? failures.join(" · ") : "No cloud model is enabled with a saved key.", tried };
}

export async function testCloud(id: CloudId, model: string, key: string, fetcher?: FetchLike): Promise<{ ok: true; ms: number; text: string; model: string } | { ok: false; ms: number; kind: string; error: string; model: string }> {
  const started = Date.now();
  try {
    const out = await streamCloud(id, { model, system: "Reply with the single word: ready", user: "Say ready.", maxTokens: 16, temperature: 0 }, key, { timeoutMs: 30_000, fetcher });
    markOk(id, model);
    return { ok: true, ms: out.ms, text: out.text.slice(0, 60), model };
  } catch (error) {
    const err = error instanceof CloudError ? error : new CloudError("network", "Test failed");
    markFail(id, err);
    return { ok: false, ms: Date.now() - started, kind: err.kind, error: err.message, model };
  }
}

export async function listCloudModels(id: CloudId, key: string, fetcher: FetchLike = fetch as unknown as FetchLike): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  const label = cloudInfo(id)!.label;
  if (!key) return { ok: false, error: `Save a ${label} key first.` };
  try {
    const req = buildModelsRequest(id, key, { base: baseOverride(id) });
    const res = await fetcher(req.url, { method: req.method, headers: req.headers, signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: classifyHttpError(id, res.status, text, key).message };
    const models = parseModelList(id, text);
    return models.length ? { ok: true, models } : { ok: false, error: `${label} did not list any models.` };
  } catch (error) {
    return { ok: false, error: toCloudError(id, error, key, false).message };
  }
}
