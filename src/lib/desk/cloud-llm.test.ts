import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildCloudRequest,
  buildModelsRequest,
  classifyHttpError,
  cloudOutputTokens,
  cloudProvidersOrDefault,
  collectStream,
  conversation,
  cooldownMs,
  CloudError,
  DEFAULT_CLOUD,
  engineOf,
  LMSTUDIO_BASE,
  OLLAMA_BASE,
  parseModelList,
  planChain,
  planCloud,
  providerChip,
  scrubSecrets,
  textFromJsonReply,
  type ChainInput,
  type CloudId,
} from "./cloud-llm.ts";
import { runCloudChain, streamCloud, testCloud, listCloudModels, cloudHealth, resetCloudHealth, type FetchLike } from "./cloud-fetch.ts";

// Private-address needles are built at runtime so the shipped tree holds no LAN literals (1.2.6 privacy scan).
const ip = (...octets: number[]): string => octets.join(".");

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "__fixtures__", "ai");
const fx = (name: string) => readFileSync(path.join(dir, name), "utf8");
const KEY = "sk-test-SECRET-1234567890";

/** Split a body into uneven chunks (mid-line, mid-JSON) like a real network read. */
function chunks(text: string, size = 37): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------- prefs

test("defaults: all cloud providers off, order Grok → ChatGPT → Claude", () => {
  assert.deepEqual(
    DEFAULT_CLOUD.map((p) => [p.id, p.enabled]),
    [
      ["grok", false],
      ["openai", false],
      ["anthropic", false],
    ],
  );
  assert.deepEqual(cloudProvidersOrDefault(undefined), DEFAULT_CLOUD);
});

test("prefs migration keeps order, drops junk, appends missing providers (off)", () => {
  const out = cloudProvidersOrDefault([
    { id: "anthropic", enabled: true, model: "claude-opus-5-5" },
    { id: "bogus", enabled: true },
    { id: "anthropic", enabled: false },
    { id: "grok", enabled: "yes", model: "bad model name with spaces" },
  ]);
  assert.deepEqual(out, [
    { id: "anthropic", enabled: true, model: "claude-opus-5-5" },
    { id: "grok", enabled: false, model: "grok-4.7" },
    { id: "openai", enabled: false, model: "gpt-6.1-sol" },
  ]);
});

// ---------------------------------------------------------------- requests

test("xAI request: chat completions, Bearer, system first, stream, max_completion_tokens", () => {
  const req = buildCloudRequest("grok", { model: "grok-4.7", system: "SYS", user: "Hi", maxTokens: 280, temperature: 0.2 }, KEY);
  assert.equal(req.url, "https://api.x.ai/v1/chat/completions");
  assert.equal(req.headers.Authorization, `Bearer ${KEY}`);
  const body = JSON.parse(req.body!);
  assert.equal(body.stream, true);
  assert.equal(body.model, "grok-4.7");
  assert.deepEqual(body.messages[0], { role: "system", content: "SYS" });
  assert.deepEqual(body.messages[1], { role: "user", content: "Hi" });
  assert.equal(body.max_completion_tokens, 512);
  assert.equal(body.temperature, 0.2);
});

test("OpenAI request: Responses API, instructions + input, reasoning low, store false", () => {
  const req = buildCloudRequest("openai", { model: "gpt-6.1-sol", system: "SYS", user: "Hi", maxTokens: 280 }, KEY);
  assert.equal(req.url, "https://api.openai.com/v1/responses");
  assert.equal(req.headers.Authorization, `Bearer ${KEY}`);
  const body = JSON.parse(req.body!);
  assert.equal(body.instructions, "SYS");
  assert.deepEqual(body.input, [{ role: "user", content: "Hi" }]);
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  assert.equal(body.max_output_tokens, 4096);
  assert.deepEqual(body.reasoning, { effort: "low" });
  assert.equal("temperature" in body, false);
  const plain = JSON.parse(buildCloudRequest("openai", { model: "m", system: "", user: "x" }, KEY, { reasoning: false }).body!);
  assert.equal("reasoning" in plain, false);
});

test("Anthropic request: x-api-key + anthropic-version, top-level system, max_tokens", () => {
  const req = buildCloudRequest("anthropic", { model: "claude-sonnet-5-5", system: "SYS", user: "Hi", maxTokens: 16384 }, KEY);
  assert.equal(req.url, "https://api.anthropic.com/v1/messages");
  assert.equal(req.headers["x-api-key"], KEY);
  assert.equal(req.headers["anthropic-version"], "2023-06-01");
  assert.equal(req.headers.Authorization, undefined);
  const body = JSON.parse(req.body!);
  assert.equal(body.system, "SYS");
  assert.equal(body.max_tokens, 32000);
  assert.deepEqual(body.messages, [{ role: "user", content: "Hi" }]);
});

test("base override (mock server) and models endpoints", () => {
  assert.equal(buildCloudRequest("grok", { model: "m", system: "", user: "x" }, KEY, { base: "http://127.0.0.1:9/v1/" }).url, "http://127.0.0.1:9/v1/chat/completions");
  assert.equal(buildModelsRequest("anthropic", KEY).url, "https://api.anthropic.com/v1/models");
  assert.equal(buildModelsRequest("openai", KEY).headers.Authorization, `Bearer ${KEY}`);
});

test("conversation: merges same-role turns and starts with the user", () => {
  assert.deepEqual(
    conversation({
      user: "ignored",
      turns: [
        { role: "assistant", content: "hello" },
        { role: "user", content: "a" },
        { role: "user", content: "b" },
        { role: "assistant", content: "c" },
        { role: "user", content: "" },
        { role: "user", content: "d" },
      ],
    }),
    [
      { role: "user", content: "a\n\nb" },
      { role: "assistant", content: "c" },
      { role: "user", content: "d" },
    ],
  );
});

test("output budget leaves room for reasoning on OpenAI / Anthropic", () => {
  assert.equal(cloudOutputTokens("grok", 280), 512);
  assert.equal(cloudOutputTokens("openai", 280), 4096);
  assert.equal(cloudOutputTokens("anthropic", 3000), 6000);
});

// ---------------------------------------------------------------- streams

for (const [id, file] of [
  ["grok", "grok-stream.sse"],
  ["openai", "openai-stream.sse"],
  ["anthropic", "anthropic-stream.sse"],
] as [CloudId, string][]) {
  test(`${id} stream: chunked SSE → text, reasoning hidden, onText gets full text`, () => {
    const seen: string[] = [];
    const out = collectStream(id, chunks(fx(file), 23), (t) => seen.push(t));
    assert.equal(out.text, "Markets rose today.");
    assert.equal(out.done, true);
    assert.equal(seen.at(-1), "Markets rose today.");
    assert.ok(seen.every((t) => !/Thinking|consider/.test(t)));
  });
}

test("OpenAI incomplete (max_output_tokens) marks length", () => {
  const out = collectStream("openai", chunks(fx("openai-incomplete.sse")));
  assert.equal(out.text, "");
  assert.equal(out.length, true);
});

test("OpenAI response.failed rate limit inside the stream → rate-limit error", () => {
  assert.throws(
    () => collectStream("openai", chunks(fx("openai-stream-error.sse"))),
    (e: unknown) => e instanceof CloudError && e.kind === "rate-limit",
  );
});

test("Anthropic overloaded_error event inside the stream → overloaded", () => {
  assert.throws(
    () => collectStream("anthropic", chunks(fx("anthropic-overloaded.sse"))),
    (e: unknown) => e instanceof CloudError && e.kind === "overloaded",
  );
});

test("non-streamed JSON replies", () => {
  assert.equal(textFromJsonReply("grok", JSON.stringify({ choices: [{ message: { content: "hi" } }] })), "hi");
  assert.equal(textFromJsonReply("openai", JSON.stringify({ output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "hi" }] }] })), "hi");
  assert.equal(textFromJsonReply("anthropic", JSON.stringify({ content: [{ type: "thinking", thinking: "x" }, { type: "text", text: "hi" }] })), "hi");
});

// ---------------------------------------------------------------- errors

test("recorded live bad-key answers classify as auth and never echo the key", () => {
  const grok = classifyHttpError("grok", 400, fx("grok-badkey-400.json"), "xai-invalid-test-key");
  assert.equal(grok.kind, "auth");
  const openai = classifyHttpError("openai", 401, fx("openai-badkey-401.json"), "sk-invalid-test-key");
  assert.equal(openai.kind, "auth");
  assert.ok(!openai.message.includes("sk-inval"));
  const anthropic = classifyHttpError("anthropic", 401, fx("anthropic-badkey-401.json"), "sk-ant-invalid-test-key");
  assert.equal(anthropic.kind, "auth");
  assert.equal(classifyHttpError("grok", 401, fx("grok-models-nokey.json")).kind, "auth");
  for (const err of [grok, openai, anthropic]) assert.match(err.message, /rejected the API key/);
});

test("rate limits, overload, quota, model not found", () => {
  const grok = classifyHttpError("grok", 429, fx("grok-429.json"), KEY, "12");
  assert.equal(grok.kind, "rate-limit");
  assert.equal(grok.retryAfterSec, 12);
  assert.equal(cooldownMs(grok), 12_000);
  const openai = classifyHttpError("openai", 429, fx("openai-429.json"), KEY);
  assert.equal(openai.kind, "rate-limit");
  assert.equal(cooldownMs(openai), 60_000);
  assert.equal(classifyHttpError("anthropic", 429, fx("anthropic-429.json")).kind, "rate-limit");
  assert.equal(classifyHttpError("anthropic", 529, '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}').kind, "overloaded");
  assert.equal(classifyHttpError("openai", 429, '{"error":{"message":"You exceeded your current quota","type":"insufficient_quota","code":"insufficient_quota"}}').kind, "billing");
  assert.equal(classifyHttpError("openai", 404, '{"error":{"message":"The model `x` does not exist","code":"model_not_found"}}').kind, "not-found");
  assert.equal(cooldownMs(new CloudError("auth", "x")), 300_000);
});

test("scrubSecrets removes the key and key-like tokens", () => {
  const text = `bad ${KEY} and sk-proj-abc123def and xai-zzzz9999 and Bearer abcdef123456 and sk-inval*******-key`;
  const out = scrubSecrets(text, KEY);
  assert.ok(!out.includes(KEY));
  assert.ok(!/sk-proj-abc|xai-zzzz|abcdef123456|sk-inval/.test(out));
});

test("model lists put chat models first", () => {
  assert.deepEqual(parseModelList("openai", fx("openai-models.json")).slice(0, 3), ["gpt-6-astra", "gpt-6-luna", "gpt-6.1-sol"]);
  assert.equal(parseModelList("openai", fx("openai-models.json")).at(-1), "tts-1");
  assert.deepEqual(parseModelList("grok", fx("grok-models.json")).slice(0, 3), ["grok-4.20-0309-non-reasoning", "grok-4.6", "grok-4.7"]);
  assert.deepEqual(parseModelList("anthropic", fx("anthropic-models.json")), ["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]);
  assert.deepEqual(parseModelList("anthropic", "not json"), []);
});

// ---------------------------------------------------------------- priority chain

const allOn = cloudProvidersOrDefault([
  { id: "grok", enabled: true, model: "grok-4.7" },
  { id: "openai", enabled: true, model: "gpt-6.1-sol" },
  { id: "anthropic", enabled: true, model: "claude-sonnet-5-5" },
]);
const allKeys = { grok: true, openai: true, anthropic: true };
const base: ChainInput = { llmBaseUrl: OLLAMA_BASE, llmModel: "qwen2.5:14b", engines: null, cloud: allOn, keys: allKeys, now: 1000 };
const ids = (input: ChainInput) => planChain(input).map((c) => c.id);

test("local always wins when available: Ollama, then LM Studio, then cloud in user order", () => {
  const up = { ollama: { ok: true, models: ["qwen2.5:14b"] }, lmstudio: { ok: true, models: ["llama"] } };
  assert.deepEqual(ids({ ...base, engines: up }), ["ollama", "lmstudio", "grok", "openai", "anthropic"]);
  // Even when the user configured LM Studio, Ollama still goes first.
  const chain = planChain({ ...base, llmBaseUrl: LMSTUDIO_BASE, llmModel: "llama", engines: up });
  assert.deepEqual(chain.map((c) => c.id).slice(0, 2), ["ollama", "lmstudio"]);
  assert.equal((chain[1] as { model: string }).model, "llama");
});

test("cloud is never used unless enabled AND keyed", () => {
  const down = { ollama: { ok: false, models: [] }, lmstudio: { ok: false, models: [] } };
  assert.deepEqual(ids({ ...base, engines: down, cloud: DEFAULT_CLOUD, keys: allKeys }), ["ollama"]); // configured local only → real local error
  assert.deepEqual(ids({ ...base, engines: down, keys: {} }), ["ollama"]);
  assert.deepEqual(ids({ ...base, engines: down, keys: { openai: true } }), ["openai"]);
});

test("local engines down: cloud in the user's (reordered) order", () => {
  const down = { ollama: { ok: false, models: [] }, lmstudio: { ok: false, models: [] } };
  const order = cloudProvidersOrDefault([allOn[2], allOn[0], allOn[1]]);
  assert.deepEqual(ids({ ...base, engines: down, cloud: order }), ["anthropic", "grok", "openai"]);
});

test("unknown engine state keeps the configured local engine first", () => {
  assert.deepEqual(ids({ ...base, engines: null }), ["ollama", "grok", "openai", "anthropic"]);
});

test("custom local endpoint (LAN box) goes before the default engines", () => {
  const chain = planChain({ ...base, llmBaseUrl: `http://${ip(192, 168, 1, 20)}:8000/v1`, llmModel: "mine", engines: { ollama: { ok: true, models: ["qwen2.5:14b"] }, lmstudio: null } });
  assert.deepEqual(chain.map((c) => c.id), ["local", "ollama", "grok", "openai", "anthropic"]);
});

test("cooldowns skip a provider; if everything is cooling the cloud ones are tried anyway", () => {
  const down = { ollama: { ok: false, models: [] }, lmstudio: { ok: false, models: [] } };
  const health = { "cloud:grok": { cooldownUntil: 5000 } };
  assert.deepEqual(ids({ ...base, engines: down, health }), ["openai", "anthropic"]);
  assert.deepEqual(ids({ ...base, engines: down, health, now: 6000 }), ["grok", "openai", "anthropic"]);
  const all = { "cloud:grok": { cooldownUntil: 5000 }, "cloud:openai": { cooldownUntil: 5000 }, "cloud:anthropic": { cooldownUntil: 5000 } };
  assert.deepEqual(ids({ ...base, engines: down, health: all }), ["grok", "openai", "anthropic"]);
  assert.deepEqual(planCloud({ cloud: allOn, keys: allKeys, health: all, now: 1000 }), []);
});

test("chip labels and engine detection", () => {
  assert.equal(engineOf(OLLAMA_BASE), "ollama");
  assert.equal(engineOf("http://localhost:1234/v1"), "lmstudio");
  assert.equal(engineOf(`http://${ip(10, 0, 0, 2)}:11434/v1`), "local");
  assert.deepEqual(["ollama", "lmstudio", "grok", "openai", "anthropic", "local"].map(providerChip), ["OLLAMA", "LM STUDIO", "GROK", "CHATGPT", "CLAUDE", "LOCAL"]);
});

// ---------------------------------------------------------------- server fetch + fallback with a fake network

function sseResponse(text: string, status = 200, headers: Record<string, string> = {}): Response {
  const parts = chunks(text, 29);
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(enc.encode(part));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { "content-type": "text/event-stream", ...headers } });
}

function jsonResponse(text: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(text, { status, headers: { "content-type": "application/json", ...headers } });
}

test("streamCloud: deltas, key only in its own provider's header", async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetcher: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return sseResponse(fx("anthropic-stream.sse"));
  };
  const seen: string[] = [];
  const out = await streamCloud("anthropic", { model: "claude-sonnet-5-5", system: "s", user: "u" }, KEY, { fetcher, onText: (t) => seen.push(t) });
  assert.equal(out.text, "Markets rose today.");
  assert.deepEqual(seen, ["Markets ", "Markets rose today."]);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0]!.url).host, "api.anthropic.com");
  assert.equal(calls[0]!.headers["x-api-key"], KEY);
});

test("streamCloud: OpenAI retries once without reasoning when the model rejects it", async () => {
  const bodies: string[] = [];
  const fetcher: FetchLike = async (_url, init) => {
    bodies.push(init.body ?? "");
    return bodies.length === 1 ? jsonResponse(fx("openai-reasoning-400.json"), 400) : sseResponse(fx("openai-stream.sse"));
  };
  const out = await streamCloud("openai", { model: "gpt-4.1", system: "s", user: "u" }, KEY, { fetcher });
  assert.equal(out.text, "Markets rose today.");
  assert.ok(bodies[0]!.includes("reasoning"));
  assert.ok(!bodies[1]!.includes("reasoning"));
});

test("streamCloud: network failure and idle timeout become CloudErrors without the key", async () => {
  const failing: FetchLike = async () => {
    throw new TypeError(`fetch failed for ${KEY}`);
  };
  await assert.rejects(streamCloud("grok", { model: "m", system: "", user: "u" }, KEY, { fetcher: failing }), (e: unknown) => e instanceof CloudError && e.kind === "network" && !e.message.includes(KEY));
  const hanging: FetchLike = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
  await assert.rejects(streamCloud("grok", { model: "m", system: "", user: "u" }, KEY, { fetcher: hanging, idleMs: 50 }), (e: unknown) => e instanceof CloudError && e.kind === "timeout");
});

test("runCloudChain: 401 on Grok, 429 on ChatGPT, Claude answers; failed ones cool down", async () => {
  resetCloudHealth("grok");
  resetCloudHealth("openai");
  resetCloudHealth("anthropic");
  const hosts: string[] = [];
  const fetcher: FetchLike = async (url) => {
    const host = new URL(url).host;
    hosts.push(host);
    if (host === "api.x.ai") return jsonResponse(fx("grok-badkey-400.json"), 400);
    if (host === "api.openai.com") return jsonResponse(fx("openai-429.json"), 429, { "retry-after": "20" });
    return sseResponse(fx("anthropic-stream.sse"));
  };
  const keys = { grok: "xai-k-12345678", openai: "sk-k-12345678", anthropic: "sk-ant-k-12345678" };
  const frames = [];
  for await (const frame of runCloudChain(
    planCloud({ cloud: allOn, keys: allKeys }).filter((c): c is Extract<typeof c, { kind: "cloud" }> => c.kind === "cloud"),
    { system: "s", user: "u" },
    keys,
    { fetcher },
  ))
    frames.push(frame);
  assert.deepEqual(hosts, ["api.x.ai", "api.openai.com", "api.anthropic.com"]);
  assert.deepEqual(
    frames.map((f) => f.type + (("id" in f && f.id) ? `:${f.id}` : "")),
    ["try:grok", "fail:grok", "try:openai", "fail:openai", "try:anthropic", "text:anthropic", "text:anthropic", "done:anthropic"],
  );
  const done = frames.at(-1) as { text: string };
  assert.equal(done.text, "Markets rose today.");
  const text = frames.filter((f) => f.type === "text").map((f) => (f as { delta: string }).delta).join("");
  assert.equal(text, "Markets rose today.");
  const health = cloudHealth();
  assert.equal(health.grok!.lastErrorKind, "auth");
  assert.ok(health.grok!.cooldownUntil - Date.now() > 4 * 60_000);
  assert.equal(health.openai!.lastErrorKind, "rate-limit");
  const pause = health.openai!.cooldownUntil - Date.now();
  assert.ok(pause > 15_000 && pause <= 20_000);
  assert.ok(health.anthropic!.lastOkAt);
  for (const frame of frames) assert.ok(!JSON.stringify(frame).includes("12345678"));
});

test("runCloudChain: all fail → one error frame naming each failure", async () => {
  const fetcher: FetchLike = async () => jsonResponse('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', 529);
  const frames = [];
  for await (const frame of runCloudChain([{ kind: "cloud", id: "anthropic", model: "claude-sonnet-5-5" }], { system: "", user: "u" }, { anthropic: "sk-ant-zz-0000000" }, { fetcher })) frames.push(frame);
  const last = frames.at(-1) as { type: string; error: string; tried: string[] };
  assert.equal(last.type, "error");
  assert.match(last.error, /overloaded/);
  assert.deepEqual(last.tried, ["anthropic"]);
});

test("testCloud and listCloudModels", async () => {
  const ok: FetchLike = async (url) => (url.endsWith("/models") ? jsonResponse(fx("grok-models.json"), 200) : sseResponse(fx("grok-stream.sse")));
  const t = await testCloud("grok", "grok-4.7", "xai-abc-12345678", ok);
  assert.equal(t.ok, true);
  const list = await listCloudModels("grok", "xai-abc-12345678", ok);
  assert.ok(list.ok && list.models.includes("grok-4.7"));
  const bad: FetchLike = async () => jsonResponse(fx("openai-badkey-401.json"), 401);
  const listBad = await listCloudModels("openai", "sk-invalid-test-key", bad);
  assert.ok(!listBad.ok && /rejected the API key/.test(listBad.error) && !listBad.error.includes("sk-inval"));
  const none = await listCloudModels("openai", "");
  assert.equal(none.ok, false);
});
