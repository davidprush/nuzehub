import * as hostApi from "@/lib/host/api";
import { cloudBlock, explainFetchError, httpsBlocksLocal } from "@/lib/desk/llm";
import { isRemote } from "@/lib/host/mode";

function asVector(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length < 8) return null;
  if (value.every((item) => typeof item === "number")) return value as number[];
  return null;
}

function embedFailure(error: unknown, model: string): string {
  const msg = error instanceof Error ? error.message : "";
  if (/failed to fetch|fetch failed|networkerror|econnrefused|load failed|network error/i.test(msg)) {
    return `Could not reach a model on this machine. Start Ollama, then run: ollama pull ${model || "nomic-embed-text"}.`;
  }
  return explainFetchError(error, 60);
}

export async function embedLocal(baseUrl: string, model: string, text: string): Promise<{ ok: true; values: number[] } | { ok: false; error: string }> {
  const blocked = cloudBlock(baseUrl) ?? httpsBlocksLocal(baseUrl);
  if (blocked) return { ok: false, error: blocked };
  const name = model.trim();
  if (!name) return { ok: false, error: "Set an embedding model name. nomic-embed-text is a good local default." };
  const root = baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
  const input = text.slice(0, 6000);
  const attempts: { url: string; body: unknown }[] = [
    { url: `${root}/v1/embeddings`, body: { model: name, input } },
    { url: `${root}/api/embed`, body: { model: name, input } },
    { url: `${root}/api/embeddings`, body: { model: name, prompt: input } },
  ];
  let last = `Could not reach a model on this machine. Start Ollama, then run: ollama pull ${name}.`;
  for (const attempt of attempts) {
    try {
      const res = await fetch(attempt.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(60000),
        body: JSON.stringify(attempt.body),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
        last =
          res.status === 404
            ? `Embedding model "${name}" is not loaded. Pull it with: ollama pull ${name}.${detail ? ` ${detail}` : ""}`
            : `The embedding endpoint returned ${res.status}.${detail ? ` ${detail}` : ""}`;
        continue;
      }
      const json = (await res.json()) as {
        data?: { embedding?: number[] }[];
        embedding?: number[];
        embeddings?: number[][];
      };
      const values = asVector(json.data?.[0]?.embedding) ?? asVector(json.embedding) ?? asVector(json.embeddings?.[0]);
      if (values) return { ok: true, values };
      last = "The embedding reply had no vector.";
    } catch (error) {
      last = embedFailure(error, name);
    }
  }
  return { ok: false, error: last };
}

export async function embedText(baseUrl: string, model: string, text: string): Promise<{ ok: true; values: number[] } | { ok: false; error: string }> {
  const name = model.trim();
  if (!name) return { ok: false, error: "Set an embedding model name. nomic-embed-text is a good local default." };
  const cloud = cloudBlock(baseUrl);
  if (cloud) return { ok: false, error: cloud };
  const pageIsHttps = httpsBlocksLocal(baseUrl)?.startsWith("This page is https") ?? false;
  if (isRemote() || pageIsHttps) {
    try {
      const { embedOnHost } = hostApi;
      return await embedOnHost({ data: { model: name, text } });
    } catch (error) {
      return { ok: false, error: embedFailure(error, name) };
    }
  }
  return embedLocal(baseUrl, name, text);
}