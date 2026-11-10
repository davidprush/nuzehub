import { create } from "zustand";
import type { NavIntent } from "@/lib/desk/nav-intent";
import type { CloudId, LocalProbe, ProviderId } from "@/lib/desk/cloud-llm";

export type EngineProbeState = { ollama: LocalProbe | null; lmstudio: LocalProbe | null; savedOk: boolean | null; at: number };
/** Which provider serves (or, before the first request, would serve) the desk model. */
export type AiActive = { id: ProviderId; model: string; at: number; source: "used" | "predicted" };

/** Session-only UI state shared by the HUD shell. Never persisted or synced. */
type UiState = {
  /** Result of the startup probe for Ollama / LM Studio. */
  engines: "unknown" | "checking" | "online" | "offline";
  setEngines: (engines: UiState["engines"]) => void;
  /** The local-model setup card is showing. */
  modelHelp: boolean;
  setModelHelp: (open: boolean) => void;
  /** The immersive view (Ops or Map) that page overlays float over on desktop. */
  hudBase: "ops" | "geo" | "pts";
  setHudBase: (base: "ops" | "geo" | "pts") => void;
  /** A pending deep link (page + thing to land on). The target page clears it once handled. */
  navIntent: NavIntent | null;
  setNavIntent: (intent: NavIntent | null) => void;
  /** Last Ollama / LM Studio probe (from the host). */
  engineProbe: EngineProbeState | null;
  setEngineProbe: (probe: EngineProbeState | null) => void;
  /** Which cloud providers have a key saved on the host (never the keys). Null until first read. */
  cloudKeys: Partial<Record<CloudId, boolean>> | null;
  setCloudKeys: (keys: Partial<Record<CloudId, boolean>> | null) => void;
  aiActive: AiActive | null;
  setAiActive: (active: AiActive | null) => void;
};

export const useUi = create<UiState>()((set) => ({
  engines: "unknown",
  setEngines: (engines) => set({ engines }),
  modelHelp: false,
  setModelHelp: (modelHelp) => set({ modelHelp }),
  hudBase: "ops",
  setHudBase: (hudBase) => set({ hudBase }),
  navIntent: null,
  setNavIntent: (navIntent) => set({ navIntent }),
  engineProbe: null,
  setEngineProbe: (engineProbe) => set({ engineProbe }),
  cloudKeys: null,
  setCloudKeys: (cloudKeys) => set({ cloudKeys }),
  aiActive: null,
  setAiActive: (aiActive) => set({ aiActive }),
}));
