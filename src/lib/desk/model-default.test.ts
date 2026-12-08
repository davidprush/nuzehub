import { test } from "node:test";
import assert from "node:assert/strict";
import { installedModelFor, pickEngineModel, resolveStartupChoice } from "./model-advice.ts";

// 1.2.11 fix 3 (synthetic model lists).
test("fix 3: a coder model is never the default over an installed chat model", () => {
  assert.equal(pickEngineModel(["qwen2.5-coder:1.5b", "llama3.1:8b", "nomic-embed-text"]), "llama3.1:8b");
  assert.equal(pickEngineModel(["qwen2.5-coder:1.5b", "mystery-chat:latest"]), "mystery-chat:latest");
  assert.equal(pickEngineModel(["qwen2.5:14b", "qwen2.5:7b"]), "qwen2.5:14b");
});

test("fix 3: without a known model the first /api/tags entry wins", () => {
  assert.equal(pickEngineModel(["zeta:2b", "alpha:70b"]), "zeta:2b");
});

test("fix 3: a saved model that is not installed is replaced", () => {
  assert.equal(installedModelFor("qwen2.5-coder:1.5b", ["qwen2.5:7b", "llama3.2:3b"]), "qwen2.5:7b");
  assert.equal(installedModelFor("llama3.2:3b", ["qwen2.5:7b", "llama3.2:3b"]), "llama3.2:3b");
});

test("fix 3: Ollama first, LM Studio only when Ollama has nothing", () => {
  const choice = resolveStartupChoice({ ollama: { ok: true, models: ["qwen2.5:7b"] }, studio: { ok: true, models: ["local-model"] } });
  assert.equal(choice?.url, "http://127.0.0.1:11434/v1");
  const fallback = resolveStartupChoice({ ollama: { ok: false, models: [] }, studio: { ok: true, models: ["lm-chat"] } });
  assert.equal(fallback?.url, "http://127.0.0.1:1234/v1");
});
