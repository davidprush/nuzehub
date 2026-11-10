/**
 * Cloud API hosts that must not be typed into the *local* endpoint field. Cloud models are allowed only
 * through the explicit opt-in under Settings → AI model → Cloud providers (off by default, key on the
 * host, calls made server-side to that provider). The local endpoint and embeddings stay local-only.
 */
const CLOUD_HOSTS = [
  "api.openai.com",
  "api.anthropic.com",
  "api.x.ai",
  "generativelanguage.googleapis.com",
  "api.groq.com",
  "api.mistral.ai",
  "api.cohere.ai",
  "openrouter.ai",
];

export function cloudBlock(baseUrl: string): string | null {
  let host = "";
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return "That model address is not a valid URL.";
  }
  if (CLOUD_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
    return "That is a cloud API. The local endpoint only talks to a model server on your own machine (Ollama, LM Studio). To use Grok, ChatGPT or Claude, turn it on under Settings → AI model → Cloud providers and save its key there.";
  }
  return null;
}

export function httpsBlocksLocal(baseUrl: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const url = new URL(baseUrl);
    if (window.location.protocol === "https:" && url.protocol === "http:") {
      return "This page is https, so the browser blocks an http model address. Use an https tunnel to the Mac, or open NuzeHub over http on that machine.";
    }
  } catch {
    return "That model address is not a valid URL.";
  }
  return null;
}

export function browserBlocksLocalModel(baseUrl: string): boolean {
  const reason = httpsBlocksLocal(baseUrl);
  return Boolean(reason?.startsWith("This page is https"));
}

export function explainFetchError(error: unknown, waitedSec = 180): string {
  if (error instanceof DOMException && error.name === "AbortError") {
    return `The model did not answer within ${waitedSec}s. A local model can take a few minutes the first time it loads. Raise the wait in Settings, or try a smaller model.`;
  }
  const msg = error instanceof Error ? error.message : "The request failed.";
  if (/failed to fetch|networkerror|load failed|network error/i.test(msg)) {
    return "The browser could not reach that address. Confirm the model is running, and that this page is allowed to call it (Ollama needs OLLAMA_ORIGINS set if the page is not on the same origin).";
  }
  return msg;
}

export function readModelNames(json: unknown): string[] {
  if (!json || typeof json !== "object") return [];
  const record = json as { models?: unknown; data?: unknown };
  const rows = Array.isArray(record.models) ? record.models : Array.isArray(record.data) ? record.data : [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as { name?: unknown; model?: unknown; id?: unknown };
    const raw = [item.name, item.model, item.id].find((value) => typeof value === "string" && value.trim());
    if (typeof raw !== "string") continue;
    const name = raw.trim();
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

export async function probeModel(baseUrl: string): Promise<{ ok: boolean; detail: string; models: string[] }> {
  const blocked = cloudBlock(baseUrl) ?? httpsBlocksLocal(baseUrl);
  if (blocked) return { ok: false, detail: blocked, models: [] };
  const root = baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    let names: string[] = [];
    let answered = false;
    const tags = await fetch(`${root}/api/tags`, { signal: ctrl.signal });
    if (tags.ok) {
      answered = true;
      names = readModelNames(await tags.json());
    }
    if (!names.length) {
      const models = await fetch(`${root}/v1/models`, { signal: ctrl.signal });
      if (models.ok) {
        answered = true;
        names = readModelNames(await models.json());
      } else if (!tags.ok) {
        return { ok: false, detail: `The endpoint answered ${models.status}.`, models: [] };
      }
    }
    if (!answered) return { ok: false, detail: "The endpoint did not answer.", models: [] };
    const count = names.length;
    return {
      ok: true,
      models: names,
      detail: count
        ? `Found ${count} model${count === 1 ? "" : "s"}. Pick one below.`
        : "The server answered, but it did not list any models.",
    };
  } catch (error) {
    return { ok: false, detail: explainFetchError(error, 4), models: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function askLocalModel(opts: {
  baseUrl: string;
  model: string;
  system: string;
  user: string;
  turns?: { role: "user" | "assistant"; content: string }[];
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
  onDelta?: (text: string) => void;
}): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const blocked = cloudBlock(opts.baseUrl) ?? httpsBlocksLocal(opts.baseUrl);
  if (blocked) return { ok: false, error: blocked };
  if (!opts.model.trim()) return { ok: false, error: "Set a model name first. It should match what the local server lists." };
  const timeoutMs = opts.timeoutMs && opts.timeoutMs >= 15000 ? opts.timeoutMs : 180000;
  const waitedSec = Math.round(timeoutMs / 1000);
  const base = opts.baseUrl.replace(/\/+$/, "");
  const url = base.endsWith("/v1") ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await postChat(url, opts, ctrl.signal, true);
    if (!res.ok && res.status === 400) {
      const detail = await res.text().catch(() => "");
      if (/reasoning|think/i.test(detail)) {
        const again = await postChat(url, opts, ctrl.signal, false);
        if (!again.ok) {
          const more = await again.text().catch(() => "");
          return { ok: false, error: `The model returned ${again.status}. ${(more || detail).slice(0, 180)}`.trim() };
        }
        return finishReply(again, opts.onDelta);
      }
      return { ok: false, error: `The model returned ${res.status}. ${detail.slice(0, 180)}`.trim() };
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return {
        ok: false,
        error: `The model returned ${res.status}. ${detail.slice(0, 180)}`.trim(),
      };
    }
    return finishReply(res, opts.onDelta);
  } catch (error) {
    return { ok: false, error: explainFetchError(error, waitedSec) };
  } finally {
    clearTimeout(timer);
  }
}

async function postChat(url: string, opts: Parameters<typeof askLocalModel>[0], signal: AbortSignal, quietThinking: boolean): Promise<Response> {
  const messages = opts.turns?.length
    ? [{ role: "system", content: opts.system }, ...opts.turns]
    : [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ];
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      model: opts.model.trim(),
      temperature: opts.temperature ?? 0.3,
      stream: true,
      max_tokens: opts.maxTokens ?? 360,
      messages,
      ...(quietThinking ? { reasoning_effort: "none", think: false } : {}),
    }),
  });
}

async function finishReply(res: Response, onDelta?: (text: string) => void): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const reply = await readModelText(res, onDelta);
  const text = visibleReply(reply.content, reply.reasoning);
  if (text) return { ok: true, text };
  if (reply.hitLength) {
    return {
      ok: false,
      error: "The model used the whole reply on thinking and ran out of room before the answer. Raise the token limit for this task in Settings, or pick a non-thinking model.",
    };
  }
  return { ok: false, error: "The model returned an empty reply." };
}

async function readModelText(res: Response, onDelta?: (text: string) => void): Promise<{ content: string; reasoning: string; hitLength: boolean }> {
  const type = res.headers.get("content-type") ?? "";
  if (!res.body || type.includes("application/json")) {
    const piece = pieceFromPayload(await res.json());
    const text = visibleReply(piece.content, piece.reasoning);
    if (text) onDelta?.(text);
    return piece;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let content = "";
  let reasoning = "";
  let hitLength = false;
  const emit = () => {
    const text = visibleReply(content, reasoning);
    if (text) onDelta?.(text);
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const piece = pieceFromLine(line);
      if (!piece) continue;
      content = appendField(content, piece.content);
      reasoning = appendField(reasoning, piece.reasoning);
      if (piece.hitLength) hitLength = true;
      emit();
    }
  }
  const tail = pieceFromLine(buf);
  if (tail) {
    content = appendField(content, tail.content);
    reasoning = appendField(reasoning, tail.reasoning);
    if (tail.hitLength) hitLength = true;
    emit();
  }
  return { content, reasoning, hitLength };
}

type ModelPiece = { content: string; reasoning: string; hitLength: boolean };

function pieceFromLine(line: string): ModelPiece | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith(":")) return null;
  const data = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
  if (!data || data === "[DONE]") return null;
  if (!data.startsWith("{")) return null;
  try {
    return pieceFromPayload(JSON.parse(data));
  } catch {
    return null;
  }
}

export function pieceFromPayload(json: unknown): ModelPiece {
  if (!json || typeof json !== "object") return { content: "", reasoning: "", hitLength: false };
  const record = json as {
    choices?: Array<{
      finish_reason?: string | null;
      text?: unknown;
      delta?: Record<string, unknown>;
      message?: Record<string, unknown>;
    }>;
    message?: Record<string, unknown>;
    response?: unknown;
    done_reason?: unknown;
  };
  const choice = record.choices?.[0];
  const delta = choice?.delta ?? {};
  const message = choice?.message ?? record.message ?? {};
  return {
    content: firstText(delta.content, message.content, choice?.text, record.response),
    reasoning: firstText(delta.reasoning_content, delta.reasoning, delta.thinking, message.reasoning_content, message.reasoning, message.thinking),
    hitLength: choice?.finish_reason === "length" || record.done_reason === "length",
  };
}

export function visibleReply(content: string, reasoning: string): string {
  const answer = stripThink(content);
  if (answer) return answer;
  const thought = stripThink(reasoning);
  if (thought) return thought;
  const inner = /<think>([\s\S]*?)<\/think>/i.exec(content)?.[1]?.trim();
  return inner ?? "";
}

function stripThink(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = textFromContent(value);
    if (text) return text;
  }
  return "";
}

function textFromContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => {
      if (typeof part === "string") return part;
      if (!part || typeof part !== "object") return "";
      const record = part as { text?: unknown; content?: unknown };
      if (typeof record.text === "string") return record.text;
      if (typeof record.content === "string") return record.content;
      return "";
    })
    .join("");
}

function appendField(prev: string, next: string): string {
  if (!next) return prev;
  if (!prev) return next;
  if (next.startsWith(prev)) return next;
  return prev + next;
}
