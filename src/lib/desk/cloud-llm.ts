/**
 * Optional cloud model providers (Grok / xAI, ChatGPT / OpenAI, Claude / Anthropic) and the provider
 * priority chain. Pure: no fetch, no Node APIs, so it runs in unit tests and on either side.
 *
 * Cloud is strictly opt-in: every provider is off by default and is only used once the user enables it
 * AND a key is saved on the host. Local engines (Ollama, then LM Studio) always come first.
 * API keys only ever pass through `buildCloudRequest` / `buildModelsRequest`, never into messages.
 *
 * Request and stream formats follow the providers' docs as read on 2026-10-29:
 * - xAI: POST https://api.x.ai/v1/chat/completions, `Authorization: Bearer`, OpenAI-style SSE chunks
 *   (`choices[0].delta.content`, reasoning in `delta.reasoning_content`, `data: [DONE]`),
 *   `max_completion_tokens` (visible output only). Models: GET /v1/models.
 * - OpenAI: Responses API, POST https://api.openai.com/v1/responses, `Authorization: Bearer`, SSE events
 *   `response.output_text.delta` (`delta`), `response.completed`, `response.incomplete`, `response.failed`,
 *   `error`. Models: GET /v1/models.
 * - Anthropic: POST https://api.anthropic.com/v1/messages, `x-api-key` + `anthropic-version: 2023-06-01`,
 *   SSE events `content_block_delta` (`delta.type` `text_delta` / `thinking_delta`), `message_delta`
 *   (`delta.stop_reason`), `message_stop`, `ping`, `error` (`overloaded_error` ≈ HTTP 529). Models: GET /v1/models.
 */

export type CloudId = "grok" | "openai" | "anthropic";
export type CloudPref = { id: CloudId; enabled: boolean; model: string };
export type ChatTurnLite = { role: "user" | "assistant"; content: string };

export type CloudInfo = {
  id: CloudId;
  /** Name in Settings and the popup. */
  label: string;
  /** Company / API name. */
  vendor: string;
  /** Text for the top-bar MODEL chip. */
  chip: string;
  defaultModel: string;
  /** Other current models offered in the picker before "List models" is pressed. */
  suggested: string[];
  /** Where the user creates a key. */
  keyUrl: string;
  keyHost: string;
  base: string;
};

export const CLOUD_PROVIDERS: CloudInfo[] = [
  {
    id: "grok",
    label: "Grok",
    vendor: "xAI API",
    chip: "GROK",
    defaultModel: "grok-4.7",
    suggested: ["grok-4.7", "grok-4.6", "grok-4.20-0309-non-reasoning"],
    keyUrl: "https://console.x.ai",
    keyHost: "console.x.ai",
    base: "https://api.x.ai/v1",
  },
  {
    id: "openai",
    label: "ChatGPT",
    vendor: "OpenAI API",
    chip: "CHATGPT",
    defaultModel: "gpt-6.1-sol",
    suggested: ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"],
    keyUrl: "https://platform.openai.com/api-keys",
    keyHost: "platform.openai.com",
    base: "https://api.openai.com/v1",
  },
  {
    id: "anthropic",
    label: "Claude",
    vendor: "Anthropic API",
    chip: "CLAUDE",
    defaultModel: "claude-sonnet-5-5",
    suggested: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyHost: "console.anthropic.com",
    base: "https://api.anthropic.com/v1",
  },
];

export const CLOUD_IDS: CloudId[] = CLOUD_PROVIDERS.map((item) => item.id);
export const ANTHROPIC_VERSION = "2023-06-01";

export function cloudInfo(id: string): CloudInfo | undefined {
  return CLOUD_PROVIDERS.find((item) => item.id === id);
}

export function isCloudId(id: unknown): id is CloudId {
  return typeof id === "string" && (CLOUD_IDS as string[]).includes(id);
}

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;

export function cleanModelName(raw: unknown, fallback: string): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  return MODEL_RE.test(value) ? value : fallback;
}

/** Default: all three off, Grok → ChatGPT → Claude. */
export const DEFAULT_CLOUD: CloudPref[] = CLOUD_PROVIDERS.map((item) => ({ id: item.id, enabled: false, model: item.defaultModel }));

/** Safe read of stored prefs: unknown ids dropped, duplicates removed, missing providers appended (off). */
export function cloudProvidersOrDefault(raw: unknown): CloudPref[] {
  if (!Array.isArray(raw)) return DEFAULT_CLOUD.map((item) => ({ ...item }));
  const seen = new Set<string>();
  const out: CloudPref[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const id = (row as { id?: unknown }).id;
    if (!isCloudId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      enabled: (row as { enabled?: unknown }).enabled === true,
      model: cleanModelName((row as { model?: unknown }).model, cloudInfo(id)!.defaultModel),
    });
  }
  for (const item of DEFAULT_CLOUD) if (!seen.has(item.id)) out.push({ ...item });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Requests

export type CloudAsk = {
  model: string;
  system: string;
  user: string;
  turns?: ChatTurnLite[];
  maxTokens?: number;
  temperature?: number;
};

export type HttpRequest = { url: string; method: "GET" | "POST"; headers: Record<string, string>; body?: string };

export type BuildOpts = {
  /** Override for the provider's API base (QA against a mock server). */
  base?: string;
  /** OpenAI: send `reasoning: { effort: "low" }` (dropped on retry when a model rejects it). */
  reasoning?: boolean;
};

function baseFor(id: CloudId, override?: string): string {
  return (override || cloudInfo(id)!.base).replace(/\/+$/, "");
}

function authHeaders(id: CloudId, key: string): Record<string, string> {
  if (id === "anthropic") return { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION };
  return { Authorization: `Bearer ${key}` };
}

/** Conversation as alternating user/assistant turns that start with the user (Anthropic requires it). */
export function conversation(ask: Pick<CloudAsk, "user" | "turns">): ChatTurnLite[] {
  const raw = ask.turns?.length ? ask.turns : [{ role: "user" as const, content: ask.user }];
  const out: ChatTurnLite[] = [];
  for (const turn of raw) {
    const content = String(turn?.content ?? "");
    if (!content.trim()) continue;
    const role = turn.role === "assistant" ? "assistant" : "user";
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${content}`;
    else out.push({ role, content });
  }
  while (out.length && out[0]!.role !== "user") out.shift();
  if (!out.length) out.push({ role: "user", content: ask.user || "(empty)" });
  return out;
}

/**
 * Cloud reasoning models count thinking against the output budget (OpenAI, Anthropic), so short
 * desk tasks (280 tokens) would run dry before the answer. Length is still steered by the system prompt.
 */
export function cloudOutputTokens(id: CloudId, maxTokens: number | undefined): number {
  const asked = Math.max(64, Math.round(maxTokens ?? 360));
  if (id === "grok") return Math.min(Math.max(asked, 512), 32000);
  return Math.min(Math.max(asked * 2, 4096), 32000);
}

export function buildCloudRequest(id: CloudId, ask: CloudAsk, key: string, opts: BuildOpts = {}): HttpRequest {
  const base = baseFor(id, opts.base);
  const turns = conversation(ask);
  const headers = { "Content-Type": "application/json", Accept: "text/event-stream", ...authHeaders(id, key) };
  const model = ask.model.trim();
  const tokens = cloudOutputTokens(id, ask.maxTokens);
  if (id === "grok") {
    return {
      url: `${base}/chat/completions`,
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: ask.system }, ...turns],
        stream: true,
        max_completion_tokens: tokens,
        temperature: ask.temperature ?? 0.3,
      }),
    };
  }
  if (id === "openai") {
    return {
      url: `${base}/responses`,
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        instructions: ask.system,
        input: turns.map((turn) => ({ role: turn.role, content: turn.content })),
        stream: true,
        store: false,
        max_output_tokens: tokens,
        ...(opts.reasoning !== false ? { reasoning: { effort: "low" } } : {}),
      }),
    };
  }
  return {
    url: `${base}/messages`,
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      system: ask.system,
      messages: turns,
      max_tokens: tokens,
      stream: true,
    }),
  };
}

export function buildModelsRequest(id: CloudId, key: string, opts: BuildOpts = {}): HttpRequest {
  return { url: `${baseFor(id, opts.base)}/models`, method: "GET", headers: { Accept: "application/json", ...authHeaders(id, key) } };
}

/** `{ data: [{ id }] }` for all three providers; chat-capable ids first, sorted. */
export function parseModelList(id: CloudId, text: string): string[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const rows = json && typeof json === "object" && Array.isArray((json as { data?: unknown }).data) ? ((json as { data: unknown[] }).data) : [];
  const names = new Set<string>();
  for (const row of rows) {
    const value = row && typeof row === "object" ? (row as { id?: unknown }).id : null;
    if (typeof value === "string" && MODEL_RE.test(value.trim())) names.add(value.trim());
  }
  const list = [...names];
  const chatty =
    id === "openai"
      ? (name: string) => /^(gpt|o\d|chatgpt)/i.test(name) && !/(embedding|tts|whisper|audio|realtime|image|transcribe|moderation|search|dall)/i.test(name)
      : id === "grok"
        ? (name: string) => /^grok/i.test(name) && !/(image|imagine|video|vision-only|tts|voice)/i.test(name)
        : (name: string) => /^claude/i.test(name);
  return list.filter(chatty).sort().concat(list.filter((name) => !chatty(name)).sort());
}

// ---------------------------------------------------------------------------------------------
// Errors

export type CloudErrorKind =
  | "no-key"
  | "auth"
  | "billing"
  | "rate-limit"
  | "overloaded"
  | "server"
  | "not-found"
  | "bad-request"
  | "timeout"
  | "network"
  | "empty"
  | "length"
  | "malformed";

export class CloudError extends Error {
  kind: CloudErrorKind;
  retryAfterSec: number | null;
  constructor(kind: CloudErrorKind, message: string, retryAfterSec: number | null = null) {
    super(message);
    this.name = "CloudError";
    this.kind = kind;
    this.retryAfterSec = retryAfterSec;
  }
}

/** Remove anything that looks like an API key (also the provider's own masked echoes such as `sk-inval****-key`). */
export function scrubSecrets(text: string, key?: string | null): string {
  let out = String(text ?? "");
  if (key && key.length >= 4) out = out.split(key).join("[key]");
  out = out.replace(/\b(sk-ant|sk-proj|sk|xai)[-_][A-Za-z0-9*._-]{3,}/gi, "[key]");
  out = out.replace(/\b(Bearer|x-api-key:?)\s+[A-Za-z0-9*._-]{6,}/gi, "$1 [key]");
  return out.replace(/\s+/g, " ").trim().slice(0, 220);
}

function providerMessage(body: string): { message: string; type: string; code: string } {
  try {
    const json = JSON.parse(body) as Record<string, unknown>;
    const err = json.error;
    if (err && typeof err === "object") {
      const e = err as Record<string, unknown>;
      return { message: String(e.message ?? ""), type: String(e.type ?? ""), code: String(e.code ?? "") };
    }
    // xAI: { code, error: "text" }
    return { message: typeof err === "string" ? err : String(json.message ?? ""), type: String(json.type ?? ""), code: String(json.code ?? "") };
  } catch {
    return { message: body.replace(/<[^>]+>/g, " ").slice(0, 200), type: "", code: "" };
  }
}

const AUTH_TEXT = /(api[ _-]?key|unauthori[sz]ed|unauthenticated|authentication|credentials|permission)/i;

/** Classify a non-2xx answer. The message is ours plus a scrubbed provider hint, never the key. */
export function classifyHttpError(id: CloudId, status: number, body: string, key?: string | null, retryAfter?: string | null): CloudError {
  const label = cloudInfo(id)!.label;
  const info = providerMessage(body || "");
  const hint = scrubSecrets(info.message, key);
  const tail = hint ? ` (${hint})` : "";
  const retry = retryAfter && /^\d+(\.\d+)?$/.test(retryAfter.trim()) ? Math.min(600, Math.ceil(Number(retryAfter))) : null;
  const kindText = `${info.type} ${info.code}`;
  if (status === 401 || status === 403 || /authentication_error|permission_error|invalid_api_key|unauthenticated/i.test(kindText) || (status === 400 && AUTH_TEXT.test(info.message) && /key|credential/i.test(info.message))) {
    return new CloudError("auth", `${label} rejected the API key (HTTP ${status}). Check or replace the key in Settings → AI model.`);
  }
  if (status === 402 || /billing|insufficient_quota|credit/i.test(kindText)) {
    return new CloudError("billing", `${label} refused the request for billing or quota reasons (HTTP ${status})${tail}`);
  }
  if (status === 429 || /rate_limit/i.test(kindText)) return new CloudError("rate-limit", `${label} is rate limiting this key (HTTP ${status})${tail}`, retry);
  if (status === 529 || status === 503 || /overloaded/i.test(kindText)) return new CloudError("overloaded", `${label} is overloaded right now (HTTP ${status})`, retry);
  if (status === 404 || /model_not_found|not_found/i.test(kindText)) return new CloudError("not-found", `${label} does not know that model (HTTP ${status})${tail}`);
  if (status >= 500) return new CloudError("server", `${label} had a server error (HTTP ${status})`);
  return new CloudError("bad-request", `${label} returned HTTP ${status}${tail}`);
}

/** How long a provider sits out after an error before the chain tries it again. */
export function cooldownMs(error: Pick<CloudError, "kind" | "retryAfterSec">): number {
  if (error.retryAfterSec && (error.kind === "rate-limit" || error.kind === "overloaded")) return Math.max(5, error.retryAfterSec) * 1000;
  switch (error.kind) {
    case "rate-limit":
      return 60_000;
    case "auth":
    case "billing":
    case "no-key":
      return 5 * 60_000;
    case "not-found":
    case "bad-request":
      return 2 * 60_000;
    case "overloaded":
    case "server":
    case "timeout":
    case "network":
      return 30_000;
    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Streams

export type StreamPiece = { text?: string; done?: boolean; length?: boolean; error?: CloudError };
export type SseEvent = { event: string; data: string };

/** Incremental SSE splitter. Feed text, get complete events; call with `flush` at the end. */
export function createSseParser() {
  let buf = "";
  let event = "";
  let data: string[] = [];
  const take = (out: SseEvent[]) => {
    if (data.length || event) out.push({ event, data: data.join("\n") });
    event = "";
    data = [];
  };
  return {
    push(chunk: string, flush = false): SseEvent[] {
      buf += chunk;
      const out: SseEvent[] = [];
      const lines = buf.split(/\r?\n/);
      buf = flush ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (line === "") {
          take(out);
          continue;
        }
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (flush) take(out);
      return out;
    },
  };
}

function parseJson(data: string): Record<string, unknown> | null {
  try {
    const json = JSON.parse(data);
    return json && typeof json === "object" ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function streamError(id: CloudId, err: unknown, key?: string | null): CloudError {
  const e = (err && typeof err === "object" ? err : { message: String(err ?? "") }) as Record<string, unknown>;
  const type = `${String(e.type ?? "")} ${String(e.code ?? "")}`;
  const status = /authentication|invalid_api_key|permission/i.test(type)
    ? 401
    : /rate_limit/i.test(type)
      ? 429
      : /overloaded/i.test(type)
        ? 529
        : /billing|insufficient_quota/i.test(type)
          ? 402
          : /not_found/i.test(type)
            ? 404
            : /invalid_request/i.test(type)
              ? 400
              : 500;
  return classifyHttpError(id, status, JSON.stringify({ error: e }), key);
}

/** One SSE event → text / end / error, per provider. Reasoning text is never shown. */
export function pieceFromEvent(id: CloudId, ev: SseEvent, key?: string | null): StreamPiece | null {
  const raw = ev.data.trim();
  if (!raw) return null;
  if (raw === "[DONE]") return { done: true };
  const json = parseJson(raw);
  if (!json) return null;
  if (id === "grok") {
    if (json.error) return { error: streamError(id, typeof json.error === "string" ? { message: json.error, code: json.code } : json.error, key) };
    const choice = (json.choices as Array<Record<string, unknown>> | undefined)?.[0];
    const delta = (choice?.delta ?? choice?.message ?? {}) as Record<string, unknown>;
    const piece: StreamPiece = {};
    if (typeof delta.content === "string" && delta.content) piece.text = delta.content;
    if (choice?.finish_reason === "length") piece.length = true;
    return piece.text || piece.length ? piece : null;
  }
  const type = String(json.type ?? ev.event ?? "");
  if (id === "openai") {
    if (type === "response.output_text.delta") return typeof json.delta === "string" ? { text: json.delta } : null;
    if (type === "response.completed") return { done: true };
    if (type === "response.incomplete") {
      const reason = String(((json.response as Record<string, unknown> | undefined)?.incomplete_details as Record<string, unknown> | undefined)?.reason ?? "");
      return reason === "max_output_tokens" ? { length: true, done: true } : { done: true };
    }
    if (type === "response.failed") {
      const err = (json.response as Record<string, unknown> | undefined)?.error;
      return { error: streamError(id, err ?? { message: "The response failed." }, key) };
    }
    if (type === "error") return { error: streamError(id, json.error ?? json, key) };
    return null;
  }
  // anthropic
  if (type === "content_block_delta") {
    const delta = json.delta as Record<string, unknown> | undefined;
    return delta?.type === "text_delta" && typeof delta.text === "string" ? { text: delta.text } : null;
  }
  if (type === "message_delta") {
    const stop = (json.delta as Record<string, unknown> | undefined)?.stop_reason;
    return stop === "max_tokens" ? { length: true } : null;
  }
  if (type === "message_stop") return { done: true };
  if (type === "error") return { error: streamError(id, json.error, key) };
  return null;
}

/** Non-streamed JSON body (used when a server answers application/json anyway). */
export function textFromJsonReply(id: CloudId, text: string): string {
  const json = parseJson(text);
  if (!json) return "";
  if (id === "grok") {
    const msg = (json.choices as Array<Record<string, unknown>> | undefined)?.[0]?.message as Record<string, unknown> | undefined;
    return typeof msg?.content === "string" ? msg.content : "";
  }
  if (id === "openai") {
    if (typeof json.output_text === "string") return json.output_text;
    const parts: string[] = [];
    for (const item of (json.output as Array<Record<string, unknown>> | undefined) ?? []) {
      for (const c of (item.content as Array<Record<string, unknown>> | undefined) ?? []) if (c.type === "output_text" && typeof c.text === "string") parts.push(c.text);
    }
    return parts.join("");
  }
  return ((json.content as Array<Record<string, unknown>> | undefined) ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text as string)
    .join("");
}

/** Reads a whole SSE body (array of chunks) into text; used by tests and by the server reader. */
export function collectStream(id: CloudId, chunks: string[], onText?: (full: string) => void, key?: string | null): { text: string; length: boolean; done: boolean } {
  const sse = createSseParser();
  let text = "";
  let length = false;
  let done = false;
  const handle = (events: SseEvent[]) => {
    for (const ev of events) {
      const piece = pieceFromEvent(id, ev, key);
      if (!piece) continue;
      if (piece.error) throw piece.error;
      if (piece.text) {
        text += piece.text;
        onText?.(text);
      }
      if (piece.length) length = true;
      if (piece.done) done = true;
    }
  };
  for (const chunk of chunks) handle(sse.push(chunk));
  handle(sse.push("", true));
  return { text, length, done };
}

// ---------------------------------------------------------------------------------------------
// Priority chain

export type LocalEngineId = "ollama" | "lmstudio" | "local";
export type ProviderId = LocalEngineId | CloudId;
export type Candidate =
  | { kind: "local"; id: LocalEngineId; baseUrl: string; model: string }
  | { kind: "cloud"; id: CloudId; model: string };

export type Health = Record<string, { cooldownUntil: number } | undefined>;

export const OLLAMA_BASE = "http://127.0.0.1:11434/v1";
export const LMSTUDIO_BASE = "http://127.0.0.1:1234/v1";

export function engineOf(baseUrl: string): LocalEngineId {
  try {
    const url = new URL(baseUrl);
    const local = /^(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)$/i.test(url.hostname);
    if (local && url.port === "11434") return "ollama";
    if (local && url.port === "1234") return "lmstudio";
  } catch {
    /* fall through */
  }
  return "local";
}

export function providerLabel(id: ProviderId | string | null | undefined): string {
  if (id === "ollama") return "Ollama";
  if (id === "lmstudio") return "LM Studio";
  if (id === "local") return "Local model";
  return cloudInfo(String(id))?.label ?? "";
}

export function providerChip(id: ProviderId | string | null | undefined): string {
  if (id === "ollama") return "OLLAMA";
  if (id === "lmstudio") return "LM STUDIO";
  if (id === "local") return "LOCAL";
  return cloudInfo(String(id))?.chip ?? "ONLINE";
}

export type LocalProbe = { ok: boolean; models: string[] };

export type ChainInput = {
  /** The local endpoint the user configured (Settings → AI model → Endpoint). */
  llmBaseUrl: string;
  llmModel: string;
  /** Per-request model override (Brief chat picker); applies to the configured local endpoint only. */
  modelOverride?: string;
  /** Last engine probe; null when unknown. */
  engines?: { ollama?: LocalProbe | null; lmstudio?: LocalProbe | null } | null;
  cloud: CloudPref[];
  keys: Partial<Record<CloudId, boolean>>;
  health?: Health;
  now?: number;
  /** Picks a model from an engine's list when the engine is not the configured one. */
  pick?: (models: string[]) => string;
};

export function healthKey(candidate: Candidate): string {
  return candidate.kind === "local" ? `local:${candidate.baseUrl.replace(/\/+$/, "")}` : `cloud:${candidate.id}`;
}

function cooling(health: Health | undefined, key: string, now: number): boolean {
  const h = health?.[key];
  return Boolean(h && h.cooldownUntil > now);
}

/** Enabled cloud providers in the user's order (key saved, enabled); cooled-down ones dropped. */
export function planCloud(input: Pick<ChainInput, "cloud" | "keys" | "health" | "now">): Candidate[] {
  const now = input.now ?? Date.now();
  return cloudProvidersOrDefault(input.cloud)
    .filter((item) => item.enabled && input.keys[item.id])
    .map((item): Candidate => ({ kind: "cloud", id: item.id, model: item.model }))
    .filter((item) => !cooling(input.health, healthKey(item), now));
}

/**
 * The full order for one request. Local engines first (Ollama, then LM Studio, with a custom local
 * endpoint first when the user typed one), then enabled cloud providers in the user's order.
 * Providers sitting out a cooldown are skipped; if that leaves nothing, the cooled cloud ones are
 * tried anyway so the user sees a real error.
 */
export function planChain(input: ChainInput): Candidate[] {
  const now = input.now ?? Date.now();
  const configured = (input.llmBaseUrl || "").trim().replace(/\/+$/, "");
  const configuredEngine = configured ? engineOf(configured) : null;
  const ownModel = (input.modelOverride || "").trim() || input.llmModel.trim();
  const pick = input.pick ?? ((models: string[]) => models[0] ?? "");
  const cloud = planCloud({ ...input, now });
  const anyCloud = cloudProvidersOrDefault(input.cloud).some((item) => item.enabled && input.keys[item.id]);
  const locals: Candidate[] = [];
  if (configured && configuredEngine === "local") locals.push({ kind: "local", id: "local", baseUrl: configured, model: ownModel });
  for (const engine of ["ollama", "lmstudio"] as const) {
    const probe = input.engines?.[engine] ?? null;
    const isConfigured = configuredEngine === engine;
    // A probed-up engine always joins. The configured engine also joins when nothing is known about it,
    // or when no cloud provider is enabled (so a local-only desk still reports the real local error).
    const join = Boolean(probe?.ok) || (isConfigured && (probe == null || !anyCloud));
    if (!join) continue;
    const baseUrl = isConfigured ? configured : engine === "ollama" ? OLLAMA_BASE : LMSTUDIO_BASE;
    const model = isConfigured && ownModel ? ownModel : pick(probe?.models ?? []);
    if (!model) continue;
    locals.push({ kind: "local", id: engine, baseUrl, model });
  }
  const liveLocals = locals.filter((item) => !cooling(input.health, healthKey(item), now));
  const chain = [...liveLocals, ...cloud];
  if (chain.length) return chain;
  const cooledCloud = cloudProvidersOrDefault(input.cloud)
    .filter((item) => item.enabled && input.keys[item.id])
    .map((item): Candidate => ({ kind: "cloud", id: item.id, model: item.model }));
  return cooledCloud.length ? cooledCloud : locals;
}
