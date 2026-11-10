/**
 * Client side of the model priority chain: local engines first (Ollama, then LM Studio), then the
 * optional cloud providers the user enabled, in their order. Local calls go straight to the engine (or
 * through the host when the browser cannot reach it); cloud calls always go through the host, which
 * holds the keys and streams the reply back.
 */
import { askLocalModel, browserBlocksLocalModel } from "@/lib/desk/llm";
import {
  cloudProvidersOrDefault,
  engineOf,
  healthKey,
  planChain,
  providerLabel,
  type Candidate,
  type CloudId,
  type Health,
} from "@/lib/desk/cloud-llm";
import { pickEngineModel } from "@/lib/desk/model-advice";
import { useDesk } from "@/lib/desk/store";
import { useUi, type AiActive, type EngineProbeState } from "@/lib/desk/ui-store";
import { isRemote } from "@/lib/host/mode";
import type { Prefs } from "@/lib/desk/types";

export type AskRequest = {
  model: string;
  system: string;
  user: string;
  turns?: { role: "user" | "assistant"; content: string }[];
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
};

export type AskResult = { ok: true; text: string; provider?: string; model?: string } | { ok: false; error: string };

const PROBE_TTL = 30_000;
const PROBE_FRESH = 2_000;
const LOCAL_PAUSE = 20_000;
const localHealth: Health = {};

export async function refreshEngineProbe(): Promise<EngineProbeState | null> {
  try {
    const { probeEngines } = await import("@/lib/host/api");
    const probed = await probeEngines();
    const state: EngineProbeState = { ollama: probed.ollama, lmstudio: probed.studio, savedOk: probed.savedOk, at: Date.now() };
    useUi.getState().setEngineProbe(state);
    // An engine that answers the probe again is no longer paused.
    for (const key of Object.keys(localHealth)) {
      if ((state.ollama?.ok && key.includes(":11434")) || (state.lmstudio?.ok && key.includes(":1234"))) delete localHealth[key];
    }
    return state;
  } catch {
    return useUi.getState().engineProbe;
  }
}

export async function refreshCloudKeys(): Promise<Partial<Record<CloudId, boolean>>> {
  try {
    const { aiKeyStatus } = await import("@/lib/host/api");
    const keys = (await aiKeyStatus()) as Partial<Record<CloudId, boolean>>;
    useUi.getState().setCloudKeys(keys);
    return keys;
  } catch {
    return useUi.getState().cloudKeys ?? {};
  }
}

export function cloudReady(prefs: Pick<Prefs, "aiProviders">, keys: Partial<Record<CloudId, boolean>> | null): boolean {
  return cloudProvidersOrDefault(prefs.aiProviders).some((item) => item.enabled && keys?.[item.id]);
}

/** The chain as it stands now (no network). */
export function currentChain(prefs: Prefs, modelOverride?: string): Candidate[] {
  const ui = useUi.getState();
  const probe = ui.engineProbe;
  return planChain({
    llmBaseUrl: prefs.llmBaseUrl,
    llmModel: prefs.llmModel,
    modelOverride,
    engines: probe ? { ollama: probe.ollama, lmstudio: probe.lmstudio } : null,
    cloud: cloudProvidersOrDefault(prefs.aiProviders),
    keys: ui.cloudKeys ?? {},
    health: localHealth,
    pick: (models) => pickEngineModel(models) ?? "",
  });
}

function setActive(id: AiActive["id"], model: string, source: AiActive["source"]) {
  useUi.getState().setAiActive({ id, model, at: Date.now(), source });
}

/** After a (re)check: show the provider the next request would use, unless one was really used since. */
export function predictActive(prefs: Prefs, force = false): void {
  const current = useUi.getState().aiActive;
  if (current?.source === "used" && !force) return;
  const first = currentChain(prefs)[0];
  if (!first) {
    useUi.getState().setAiActive(null);
    return;
  }
  setActive(first.id, first.model, "predicted");
}

/** Run a full probe of local engines + cloud key state, then predict the active provider. */
export async function refreshAiRoute(force = true): Promise<{ localUp: boolean; cloud: boolean }> {
  const [probe, keys] = await Promise.all([refreshEngineProbe(), refreshCloudKeys()]);
  const prefs = useDesk.getState().prefs;
  predictActive(prefs, force);
  return { localUp: Boolean(probe?.ollama?.ok || probe?.lmstudio?.ok || probe?.savedOk), cloud: cloudReady(prefs, keys) };
}

async function askLocal(candidate: Extract<Candidate, { kind: "local" }>, request: AskRequest, onDelta?: (text: string) => void): Promise<AskResult> {
  const viaHost = isRemote() || browserBlocksLocalModel(candidate.baseUrl);
  if (viaHost) {
    const { askOnHost } = await import("@/lib/host/api");
    const result = await askOnHost({ data: { ...request, model: candidate.model, baseUrl: candidate.baseUrl } });
    if (result.ok) onDelta?.(result.text);
    return result;
  }
  return askLocalModel({ baseUrl: candidate.baseUrl, ...request, model: candidate.model, onDelta });
}

async function askClouds(prefs: Prefs, request: AskRequest, onDelta?: (text: string) => void): Promise<AskResult> {
  const { askCloud } = await import("@/lib/host/api");
  const stream = (await askCloud({
    data: {
      cloud: cloudProvidersOrDefault(prefs.aiProviders),
      system: request.system,
      user: request.user,
      turns: request.turns,
      maxTokens: request.maxTokens,
      temperature: request.temperature,
      timeoutMs: request.timeoutMs,
    },
  })) as ReadableStream<import("@/lib/host/api").CloudFrameOut>;
  const reader = stream.getReader();
  let text = "";
  let lastError = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (value.type === "try") text = "";
    else if (value.type === "text") {
      text += value.delta;
      onDelta?.(text);
    } else if (value.type === "fail") lastError = value.error;
    else if (value.type === "done") {
      if (value.text && value.text !== text) onDelta?.(value.text);
      setActive(value.id, value.model, "used");
      return { ok: true, text: value.text, provider: value.id, model: value.model };
    } else if (value.type === "error") return { ok: false, error: value.error };
  }
  return { ok: false, error: lastError || "The cloud model stream ended early." };
}

const UNREACHABLE = /could not reach|did not answer|failed to fetch|fetch failed|ECONNREFUSED|not running|endpoint answered 5|NetworkError|did not answer within/i;

/**
 * Ask the desk model with the priority chain. Local always first; on failure the next provider runs.
 * `onDelta` always receives the full visible text so far.
 */
export async function askWithChain(prefs: Prefs, request: AskRequest, opts?: { modelOverride?: string; onDelta?: (text: string) => void }): Promise<AskResult> {
  const ui = useUi.getState();
  const providers = cloudProvidersOrDefault(prefs.aiProviders);
  let keys = ui.cloudKeys;
  if (providers.some((item) => item.enabled) && keys == null) keys = await refreshCloudKeys();
  let chain = currentChain(prefs, opts?.modelOverride);
  if (cloudReady(prefs, keys)) {
    // Before a request could leave the machine, make sure a local engine has not come up meanwhile:
    // re-probe whenever cloud would go first (or the probe is old), so local always wins when it is up.
    const probe = useUi.getState().engineProbe;
    const cloudFirst = chain[0]?.kind === "cloud";
    if (!probe || Date.now() - probe.at > (cloudFirst ? PROBE_FRESH : PROBE_TTL)) {
      await refreshEngineProbe();
      chain = currentChain(prefs, opts?.modelOverride);
    }
  }
  if (!chain.length) {
    // Nothing known to be up and no cloud enabled: try the configured endpoint for its real error.
    const id = engineOf(prefs.llmBaseUrl);
    return askLocal({ kind: "local", id, baseUrl: prefs.llmBaseUrl, model: (opts?.modelOverride || prefs.llmModel).trim() }, request, opts?.onDelta);
  }
  const errors: string[] = [];
  const tried = new Set<string>();
  let index = 0;
  while (index < chain.length) {
    const candidate = chain[index]!;
    if (candidate.kind === "cloud") {
      const result = await askClouds(prefs, request, opts?.onDelta);
      if (result.ok) return result;
      errors.push(result.error);
      break;
    }
    tried.add(healthKey(candidate));
    const result = await askLocal(candidate, request, opts?.onDelta);
    if (result.ok) {
      setActive(candidate.id, candidate.model, "used");
      return { ...result, provider: candidate.id, model: candidate.model };
    }
    if (UNREACHABLE.test(result.error)) localHealth[healthKey(candidate)] = { cooldownUntil: Date.now() + LOCAL_PAUSE };
    errors.push(`${providerLabel(candidate.id)}: ${result.error}`);
    const next = chain[index + 1];
    if (!next || next.kind === "cloud") {
      // The last local engine failed: re-probe so another engine that is up (say LM Studio) still goes
      // before any cloud provider.
      await refreshEngineProbe();
      chain = currentChain(prefs, opts?.modelOverride).filter((item) => item.kind === "cloud" || !tried.has(healthKey(item)));
      index = 0;
      continue;
    }
    index += 1;
  }
  if (errors.length === 1 && tried.size === 1 && !cloudReady(prefs, keys)) return { ok: false, error: errors[0]!.replace(/^[^:]+: /, "") };
  return { ok: false, error: errors.join(" · ") || "No model answered." };
}

/** Test helper for QA: forget local pauses. */
export function clearLocalHealth(): void {
  for (const key of Object.keys(localHealth)) delete localHealth[key];
}
