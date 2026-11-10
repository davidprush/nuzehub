import type { RamGb } from "@/lib/brain/types";

export type ModelPick = {
  ram: RamGb;
  chat: string;
  embed: string;
  why: string;
};

export const MODEL_PICKS: ModelPick[] = [
  { ram: 8, chat: "llama3.2:1b", embed: "nomic-embed-text", why: "Keeps a small Mac responsive while the desk is open." },
  { ram: 16, chat: "llama3.2", embed: "nomic-embed-text", why: "A 3B chat model plus a small embedding model is a practical daily pair." },
  { ram: 24, chat: "qwen2.5:7b", embed: "nomic-embed-text", why: "Enough memory for a 7B model and the browser together." },
  { ram: 32, chat: "llama3.1:8b", embed: "nomic-embed-text", why: "An 8B model can hold longer notes in context." },
  { ram: 48, chat: "qwen2.5:14b", embed: "nomic-embed-text", why: "A 14B model fits if little else is using the GPU." },
  { ram: 64, chat: "qwen2.5:14b", embed: "mxbai-embed-large", why: "Room for a larger embedding model if you want sharper search." },
  { ram: 128, chat: "qwen2.5:32b", embed: "mxbai-embed-large", why: "A 32B model is reasonable when the Mac is dedicated to local AI." },
];

export function pickForRam(ram: RamGb): ModelPick {
  return MODEL_PICKS.find((item) => item.ram === ram) ?? MODEL_PICKS[1]!;
}

export function detectedMachine(): { cores: number; reportedGb: number | null } {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 0 : 0;
  const memory = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  return { cores, reportedGb: typeof memory === "number" ? memory : null };
}
