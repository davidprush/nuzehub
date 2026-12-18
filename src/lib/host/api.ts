import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { askLocalModel, probeModel } from "@/lib/desk/llm";
import { isLocalEngineUrl, LMSTUDIO_URL, OLLAMA_URL } from "@/lib/desk/model-advice";
import { embedLocal } from "@/lib/brain/embed";
import { CLOUD_IDS, cleanModelName, cloudInfo, cloudProvidersOrDefault, isCloudId, planCloud, type CloudId, type CloudPref } from "@/lib/desk/cloud-llm";

const host = createServerOnlyFn(async () => {
  return import("@/lib/host/instance.server");
});

export const accessStatus = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).accessStatus();
});

export const unlockHost = createServerFn({ method: "POST" })
  .validator((input: { key: string }) => ({ key: String(input?.key ?? "").slice(0, 200) }))
  .handler(async ({ data }) => (await host()).unlock(data.key));

export const releaseHost = createServerFn({ method: "POST" }).handler(async () => {
  (await host()).releaseRemote();
  return { ok: true };
});

export const rotateHostKey = createServerFn({ method: "POST" }).handler(async () => {
  return { key: (await host()).rotateKey() };
});

export const remoteCard = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).remoteCard();
});

export const saveLanHost = createServerFn({ method: "POST" })
  .validator((input: { lanHost: string }) => ({ lanHost: String(input?.lanHost ?? "").slice(0, 200) }))
  .handler(async ({ data }) => (await host()).setLanHost(data.lanHost));

export const loadInstance = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).readState();
});

export const saveInstance = createServerFn({ method: "POST" })
  .validator((input: { desk: object | null; brain: object | null; baseRev?: number }) => {
    if (!input || typeof input !== "object") throw new Error("Missing desk");
    const baseRev = typeof input.baseRev === "number" && Number.isFinite(input.baseRev) ? input.baseRev : undefined;
    return { desk: input.desk ?? null, brain: input.brain ?? null, baseRev };
  })
  .handler(async ({ data }) => {
    return (await host()).writeState(data.desk, data.brain, data.baseRev);
  });

export const askOnHost = createServerFn({ method: "POST" })
  .validator(
    (input: {
      system: string;
      user: string;
      model?: string;
      /** Ollama / LM Studio on the host (127.0.0.1:11434 or :1234); anything else uses the host's saved endpoint. */
      baseUrl?: string;
      turns?: { role: "user" | "assistant"; content: string }[];
      timeoutMs?: number;
      maxTokens?: number;
      temperature?: number;
    }) => input,
  )
  .handler(async ({ data }) => {
    const target = (await host()).modelTarget();
    const wanted = typeof data.baseUrl === "string" ? data.baseUrl.trim() : "";
    return askLocalModel({
      baseUrl: wanted && (isLocalEngineUrl(wanted) || wanted === target.baseUrl) ? wanted : target.baseUrl,
      model: data.model?.trim() || target.model,
      system: String(data.system ?? ""),
      user: String(data.user ?? ""),
      turns: data.turns,
      timeoutMs: data.timeoutMs,
      maxTokens: data.maxTokens,
      temperature: data.temperature,
    });
  });

export const probeOnHost = createServerFn({ method: "POST" }).handler(async () => {
  const target = (await host()).modelTarget();
  return probeModel(target.baseUrl);
});

export const probeEngines = createServerFn({ method: "POST" }).handler(async () => {
  const target = (await host()).modelTarget();
  const [ollama, studio] = await Promise.all([probeModel(OLLAMA_URL), probeModel(LMSTUDIO_URL)]);
  const saved = isLocalEngineUrl(target.baseUrl) ? null : await probeModel(target.baseUrl);
  return {
    ollama: { ok: ollama.ok, models: ollama.models },
    studio: { ok: studio.ok, models: studio.models },
    savedOk: saved ? saved.ok : null,
  };
});

export const hostMachine = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).machineProfile();
});

export const embedOnHost = createServerFn({ method: "POST" })
  .validator((input: { model?: string; text: string }) => ({ model: String(input?.model ?? ""), text: String(input?.text ?? "").slice(0, 6000) }))
  .handler(async ({ data }) => {
    const target = (await host()).modelTarget();
    return embedLocal(target.baseUrl, data.model || target.embedModel, data.text);
  });

export const saveHostBlob = createServerFn({ method: "POST" })
  .validator((input: { id: string; mime: string; name: string; data: string }) => input)
  .handler(async ({ data }) => {
    (await host()).writeBlob(data.id, data.mime, data.name, Buffer.from(String(data.data ?? ""), "base64"));
    return { ok: true };
  });

export const readHostBlob = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => ({ id: String(input?.id ?? "") }))
  .handler(async ({ data }) => (await host()).readBlob(data.id));

export const removeHostBlob = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => ({ id: String(input?.id ?? "") }))
  .handler(async ({ data }) => {
    (await host()).removeBlob(data.id);
    return { ok: true };
  });

export const readHostVectors = createServerFn({ method: "POST" }).handler(async () => {
  return { vectors: (await host()).readVectors() };
});

export const writeHostVector = createServerFn({ method: "POST" })
  .validator((input: { id: string; hash: string; values: number[] }) => input)
  .handler(async ({ data }) => {
    (await host()).writeVector({ id: String(data.id), hash: String(data.hash), values: Array.isArray(data.values) ? data.values : [] });
    return { ok: true };
  });

export const removeHostVector = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => ({ id: String(input?.id ?? "") }))
  .handler(async ({ data }) => {
    (await host()).removeVector(data.id);
    return { ok: true };
  });

export async function assertHost(): Promise<void> {
  (await host()).assertOpen();
}

export const marketKeyStatus = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).marketKeyStatus();
});

export const saveMarketKey = createServerFn({ method: "POST" })
  .validator((input: { id: string; key: string }) => ({ id: String(input?.id ?? "").slice(0, 40), key: String(input?.key ?? "").slice(0, 200) }))
  .handler(async ({ data }) => (await host()).setMarketKey(data.id, data.key));

/** D2: which Keychain service the API keys come from (names and sources only, never values). */
export const keychainStatus = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).keychainStatus();
});

/** D2: explicit copy of legacy "second-brain" Keychain entries to "nuzehub". Never deletes the originals. */
export const copyLegacyKeychain = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).copyLegacyKeychain();
});

// ---------------------------------------------------------------------------------------------
// Optional cloud model providers. Keys live only in the host's instance file; the browser only ever
// learns whether one is saved. Calls are made here, server-side, straight to the provider.

const cloudFetch = createServerOnlyFn(async () => import("@/lib/desk/cloud-fetch"));

type CloudAskInput = {
  cloud: CloudPref[];
  system: string;
  user: string;
  turns?: { role: "user" | "assistant"; content: string }[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Ask only this provider (no fallback). */
  only?: CloudId;
};

function cleanTurns(raw: unknown): { role: "user" | "assistant"; content: string }[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((turn) => turn && typeof turn === "object")
    .slice(-40)
    .map((turn) => ({ role: (turn as { role?: unknown }).role === "assistant" ? ("assistant" as const) : ("user" as const), content: String((turn as { content?: unknown }).content ?? "").slice(0, 60_000) }));
}

export const aiKeyStatus = createServerFn({ method: "POST" }).handler(async () => {
  return (await host()).aiKeyStatus();
});

export const saveAiKey = createServerFn({ method: "POST" })
  .validator((input: { id: string; key: string }) => ({ id: String(input?.id ?? "").slice(0, 40), key: String(input?.key ?? "").slice(0, 300) }))
  .handler(async ({ data }) => {
    const status = (await host()).setAiKey(data.id, data.key);
    if (isCloudId(data.id)) (await cloudFetch()).resetCloudHealth(data.id);
    return status;
  });

export const cloudStatus = createServerFn({ method: "POST" }).handler(async () => {
  const store = await host();
  const keys = store.aiKeyStatus();
  return { keys, health: (await cloudFetch()).cloudHealth() };
});

export const testCloudProvider = createServerFn({ method: "POST" })
  .validator((input: { id: string; model?: string }) => {
    if (!isCloudId(input?.id)) throw new Error("Unknown model provider");
    return { id: input.id, model: cleanModelName(input?.model, cloudInfo(input.id)!.defaultModel) };
  })
  .handler(async ({ data }) => {
    const store = await host();
    store.assertOpen();
    return (await cloudFetch()).testCloud(data.id, data.model, store.aiKeys()[data.id] ?? "");
  });

export const listCloudModels = createServerFn({ method: "POST" })
  .validator((input: { id: string }) => {
    if (!isCloudId(input?.id)) throw new Error("Unknown model provider");
    return { id: input.id };
  })
  .handler(async ({ data }) => {
    const store = await host();
    store.assertOpen();
    return (await cloudFetch()).listCloudModels(data.id, store.aiKeys()[data.id] ?? "");
  });

/**
 * Streams one desk request through the enabled cloud providers in the user's order, with fallback.
 * Returns a stream of frames (try / text delta / fail / done / error).
 */
export const askCloud = createServerFn({ method: "POST" })
  .validator((input: CloudAskInput) => ({
    cloud: cloudProvidersOrDefault(input?.cloud),
    system: String(input?.system ?? "").slice(0, 60_000),
    user: String(input?.user ?? "").slice(0, 200_000),
    turns: cleanTurns(input?.turns),
    maxTokens: typeof input?.maxTokens === "number" && Number.isFinite(input.maxTokens) ? Math.max(16, Math.min(32_000, Math.round(input.maxTokens))) : undefined,
    temperature: typeof input?.temperature === "number" && Number.isFinite(input.temperature) ? Math.max(0, Math.min(2, input.temperature)) : undefined,
    timeoutMs: typeof input?.timeoutMs === "number" && Number.isFinite(input.timeoutMs) ? Math.max(15_000, Math.min(1_800_000, input.timeoutMs)) : undefined,
    only: isCloudId(input?.only) ? input.only : undefined,
  }))
  .handler(async ({ data }) => {
    const store = await host();
    store.assertOpen();
    const keys = store.aiKeys() as Partial<Record<CloudId, string>>;
    const fetcher = await cloudFetch();
    const present = Object.fromEntries(CLOUD_IDS.map((id) => [id, Boolean(keys[id])])) as Record<CloudId, boolean>;
    const health = Object.fromEntries(Object.entries(fetcher.cloudHealth()).map(([id, h]) => [`cloud:${id}`, { cooldownUntil: h.cooldownUntil }]));
    const cloud = data.only ? data.cloud.filter((item) => item.id === data.only) : data.cloud;
    let plan = planCloud({ cloud, keys: present, health });
    if (!plan.length) plan = planCloud({ cloud, keys: present });
    const candidates = plan.filter((item): item is Extract<typeof item, { kind: "cloud" }> => item.kind === "cloud");
    const frames = fetcher.runCloudChain(candidates, { system: data.system, user: data.user, turns: data.turns, maxTokens: data.maxTokens, temperature: data.temperature }, keys, { timeoutMs: data.timeoutMs });
    return new ReadableStream<CloudFrameOut>({
      async pull(controller) {
        const next = await frames.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value as CloudFrameOut);
      },
      async cancel() {
        await frames.return(undefined);
      },
    });
  });

export type CloudFrameOut =
  | { type: "try"; id: CloudId; model: string }
  | { type: "text"; id: CloudId; delta: string }
  | { type: "fail"; id: CloudId; model: string; kind: string; error: string }
  | { type: "done"; id: CloudId; model: string; text: string; ms: number }
  | { type: "error"; error: string; tried: CloudId[] };
