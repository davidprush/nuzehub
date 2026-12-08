export type MachineProfile = {
  totalBytes: number;
  freeBytes: number;
  cpuCount: number;
  cpuModel: string;
  gpu: string | null;
  gpuBytes: number | null;
  apple: boolean;
  measured: boolean;
};

export type ModelPick = {
  name: string;
  why: string;
  installedAs: string | null;
  role: "best" | "faster" | "room";
};

export type InstalledFit = {
  name: string;
  fit: "fits" | "tight" | "heavy" | "unknown";
  detail: string;
};

export type ModelAdvice = {
  headline: string;
  detail: string;
  picks: ModelPick[];
  installed: InstalledFit[];
  caution: string;
};

const GB = 1024 * 1024 * 1024;

export const PREFERRED_MODEL = "qwen2.5:14b";
export const OLLAMA_URL = "http://127.0.0.1:11434/v1";
export const LMSTUDIO_URL = "http://127.0.0.1:1234/v1";

const STALE_MODELS = new Set(["", "llama3.2", "llama3.2:latest", "local-model"]);
const EMBED_NAME = /embed|nomic|bge|minilm|mxbai/i;

const CATALOG: { name: string; minGb: number; why: string }[] = [
  { name: "llama3.2:1b", minGb: 3, why: "Stays responsive on a small machine. Enough for short chat, thin for a long brief." },
  { name: "llama3.2:3b", minGb: 6, why: "A light daily model when a 7B model would start swapping." },
  { name: "qwen2.5:7b", minGb: 6, why: "A strong daily model. It follows topic weights and keeps source links." },
  { name: "llama3.1:8b", minGb: 8, why: "A strong stand-in for Qwen 7B if Llama is already what you run." },
  { name: "qwen2.5:14b", minGb: 12, why: "Default for this desk when memory allows. Better at tying a story to a market move." },
  { name: "qwen2.5:32b", minGb: 20, why: "In-depth briefs. Use it when the machine is mostly free for the model." },
  { name: "llama3.3:70b", minGb: 48, why: "Only for a high-memory machine. Anything smaller will thrash." },
];

export function adviseModels(machine: MachineProfile, installed: string[]): ModelAdvice {
  const budget = budgetGb(machine);
  const picks = choosePicks(budget, installed);
  const judged = installed.map((name) => judgeInstalled(name, budget));
  const heavy = judged.filter((item) => item.fit === "heavy");
  const thinking = installed.filter((name) => /r1|qwq|think|reason/i.test(name));
  const caution = [
    heavy.length ? `${heavy.map((item) => item.name).join(", ")} ${heavy.length === 1 ? "is" : "are"} larger than this machine should load. Expect swapping or a refusal to start.` : "",
    thinking.length
      ? `${thinking.join(", ")} ${thinking.length === 1 ? "spends" : "spend"} the reply on a hidden thinking trace. For the brief, pick a non-thinking model of a similar size.`
      : "",
    "Pull a model in Ollama with the name shown, then press Check model again and choose it.",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    headline: headline(machine, budget),
    detail: detail(machine, budget),
    picks,
    installed: judged,
    caution,
  };
}

function budgetGb(machine: MachineProfile): number | null {
  if (!machine.measured) return null;
  if (machine.gpuBytes && !machine.apple) return (machine.gpuBytes * 0.9) / GB;
  const totalGb = machine.totalBytes / GB;
  const reserve = Math.min(8, Math.max(2, totalGb * 0.25));
  return Math.max(1, totalGb - reserve);
}

function choosePicks(budget: number | null, installed: string[]): ModelPick[] {
  const usable = budget == null ? CATALOG.filter((item) => item.minGb >= 8 && item.minGb <= 16) : CATALOG.filter((item) => budget >= item.minGb);
  const pool = usable.length ? usable : [CATALOG[0]!];
  const best = pool[pool.length - 1]!;
  const faster = pool.length > 1 ? pool[pool.length - 2]! : best;
  const room = CATALOG.find((item) => item.minGb > best.minGb);
  const chosen: ModelPick[] = [
    { name: best.name, why: best.why, installedAs: matchInstalled(installed, best.name), role: "best" },
  ];
  if (faster.name !== best.name) {
    chosen.push({ name: faster.name, why: faster.why, installedAs: matchInstalled(installed, faster.name), role: "faster" });
  }
  if (room && (budget == null || budget + 8 >= room.minGb)) {
    chosen.push({
      name: room.name,
      why: budget != null && budget < room.minGb ? `${room.why} It wants about ${room.minGb} GB, which is more than is free here.` : room.why,
      installedAs: matchInstalled(installed, room.name),
      role: "room",
    });
  }
  return chosen;
}

function judgeInstalled(name: string, budget: number | null): InstalledFit {
  const bytes = estimateBytes(name);
  if (bytes == null) return { name, fit: "unknown", detail: "Size is not obvious from the name." };
  const size = `${(bytes / GB).toFixed(1)} GB`;
  if (budget == null) return { name, fit: "unknown", detail: `About ${size} at the quant in the name.` };
  if (bytes / GB <= budget * 0.85) return { name, fit: "fits", detail: `About ${size}. It fits with room for the desk.` };
  if (bytes / GB <= budget) return { name, fit: "tight", detail: `About ${size}. It fits, but leave other heavy apps closed.` };
  return { name, fit: "heavy", detail: `About ${size}. That is past the ${budget.toFixed(0)} GB this computer can give a model.` };
}

export function estimateBytes(name: string): number | null {
  const params = /(\d+(?:\.\d+)?)\s*b\b/i.exec(name);
  if (!params) return null;
  const billions = Number(params[1]);
  if (!Number.isFinite(billions) || billions <= 0) return null;
  const quant = /(?:^|[^a-z])q(\d)\b/i.exec(name);
  const bits = /fp16|f16/i.test(name) ? 16 : quant ? Number(quant[1]) : 4;
  return billions * 1e9 * (bits / 8) * 1.15;
}

function matchInstalled(installed: string[], name: string): string | null {
  const needle = name.toLowerCase();
  return installed.find((item) => item.toLowerCase() === needle || item.toLowerCase().startsWith(`${needle}-`) || item.toLowerCase().startsWith(needle)) ?? null;
}

function headline(machine: MachineProfile, budget: number | null): string {
  if (!machine.measured || budget == null) {
    return "Memory on the model computer was not measured from here. For a 16 GB Mac, run a 7B model. At 32 GB, a 14B model fits. Leave 70B models for 48 GB of video memory or a very large Mac.";
  }
  return `This computer has ${gb(machine.totalBytes)}. About ${budget == null ? "some" : budget.toFixed(0)} GB of that can go to a model. ${gb(machine.freeBytes)} is free right now.`;
}

function detail(machine: MachineProfile, budget: number | null): string {
  if (!machine.measured) return "Check model still lists whatever the endpoint already has. Match the download to the Mac that runs Ollama, not to the browser you are reading this on.";
  const cpu = machine.cpuModel ? machine.cpuModel : `${machine.cpuCount || "Several"} threads`;
  const gpu = machine.gpu ? ` GPU: ${machine.gpu}${machine.gpuBytes ? ` (${gb(machine.gpuBytes)})` : ""}.` : " No separate GPU was found, so the model shares system memory.";
  return `${cpu}.${gpu}${budget != null && budget < 6 ? " Stay with a 1B or 3B model so the desk and the model can both stay open." : ""}`;
}

function gb(bytes: number): string {
  const value = bytes / GB;
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} GB`;
}

export type EngineProbe = { ok: boolean; models: string[] };

export function isLocalEngineUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    const host = url.hostname.toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") return false;
    return url.port === "11434" || url.port === "1234";
  } catch {
    return false;
  }
}

/**
 * 1.2.11 fix 3: the desk default is an installed general chat model. Order: the preferred model, then a known good
 * chat model, then the first non-embedding, non-coder model in the engine's own list (/api/tags order), then anything
 * left. Coder and embedding models are never picked over a general model (1.2.10 chose the smallest model, which on
 * one Mac was qwen2.5-coder:1.5b).
 */
export const CHAT_PREFERENCE = [PREFERRED_MODEL, "qwen2.5:7b", "llama3.1:8b", "qwen2.5:32b", "llama3.2:3b", "gemma2:9b", "mistral:7b", "llama3.2:1b"];
const CODER_NAME = /coder|code|starcoder|codellama|deepseek-coder/i;

function sameModel(name: string, wanted: string): boolean {
  const lower = name.toLowerCase();
  return lower === wanted || lower === `${wanted}:latest` || lower.startsWith(`${wanted}-`) || (!wanted.includes(":") && lower.startsWith(`${wanted}:`));
}

export function pickEngineModel(names: string[]): string | null {
  const usable = names.map((name) => name.trim()).filter((name) => name && !EMBED_NAME.test(name));
  if (!usable.length) return null;
  for (const wanted of CHAT_PREFERENCE) {
    const hit = usable.find((name) => sameModel(name, wanted));
    if (hit) return hit;
  }
  return usable.find((name) => !CODER_NAME.test(name)) ?? usable[0] ?? null;
}

/** The model to show and use when the saved one is not installed on the engine that answered. */
export function installedModelFor(saved: string, listed: string[]): string {
  const name = saved.trim();
  if (!listed.length) return name;
  if (name && listed.some((item) => item.toLowerCase() === name.toLowerCase())) return name;
  return pickEngineModel(listed) ?? name;
}

export function resolveStartupChoice(engines: { ollama: EngineProbe; studio: EngineProbe }): { url: string; model: string } | null {
  if (engines.ollama.ok) {
    const model = pickEngineModel(engines.ollama.models);
    if (model) return { url: OLLAMA_URL, model };
  }
  if (engines.studio.ok) {
    const model = pickEngineModel(engines.studio.models);
    if (model) return { url: LMSTUDIO_URL, model };
  }
  return null;
}

function engineProbeFor(baseUrl: string, engines: { ollama: EngineProbe; studio: EngineProbe }): EngineProbe | null {
  try {
    const port = new URL(baseUrl).port;
    if (port === "11434") return engines.ollama;
    if (port === "1234") return engines.studio;
  } catch {
    return null;
  }
  return null;
}

/** Replace a missing or leftover default. Leave an installed model the user already chose. */
export function shouldApplyStartup(
  prefs: { llmBaseUrl: string; llmModel: string },
  choice: { url: string; model: string },
  engines: { ollama: EngineProbe; studio: EngineProbe },
): boolean {
  if (!isLocalEngineUrl(prefs.llmBaseUrl)) return false;
  const model = prefs.llmModel.trim();
  if (STALE_MODELS.has(model.toLowerCase())) return choice.model !== model;
  const live = engineProbeFor(prefs.llmBaseUrl, engines);
  if (!live?.ok) return true;
  const present = live.models.some((name) => name.toLowerCase() === model.toLowerCase());
  return !present;
}
