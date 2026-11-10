import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getHazards } from "@/lib/desk/server-fns";
import {
  HAZARD_KINDS,
  hazardSourcesOrDefault,
  inWindow,
  type HazardEvent,
  type HazardKind,
  type HazardSourceId,
  type HazardSourcePref,
  type HazardWindow,
  type KindResult,
} from "@/lib/desk/hazard-sources";

export type HazardLayers = Record<HazardKind, boolean> & { tracks: boolean; cones: boolean };

type HazardState = {
  // persisted view prefs
  layers: HazardLayers;
  window: HazardWindow;
  sources: HazardSourcePref[];
  /** Minutes between background refreshes while the app is open (0 = only on demand). */
  refreshMin: number;
  /** Smallest quake magnitude drawn on the globe and listed. */
  minQuakeMag: number;
  // session data
  results: Partial<Record<HazardKind, KindResult>>;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  loadedAt: number | null;
  loadedWindow: HazardWindow | null;
  selectedId: string | null;
  setLayer: (key: keyof HazardLayers, on: boolean) => void;
  setWindow: (window: HazardWindow) => void;
  setSources: (sources: HazardSourcePref[]) => void;
  setRefreshMin: (minutes: number) => void;
  setMinQuakeMag: (mag: number) => void;
  select: (id: string | null) => void;
  refresh: (window?: HazardWindow) => Promise<KindResult[] | null>;
};

let inflight: Promise<KindResult[] | null> | null = null;

export const useHazards = create<HazardState>()(
  persist(
    (set, get) => ({
      layers: { quake: true, volcano: true, storm: true, tracks: true, cones: true },
      window: "24h",
      sources: hazardSourcesOrDefault(undefined),
      refreshMin: 10,
      minQuakeMag: 2.5,
      results: {},
      status: "idle",
      error: null,
      loadedAt: null,
      loadedWindow: null,
      selectedId: null,
      setLayer: (key, on) => set({ layers: { ...get().layers, [key]: on } }),
      setWindow: (window) => {
        set({ window });
        void get().refresh(window);
      },
      setSources: (sources) => {
        set({ sources: hazardSourcesOrDefault(sources) });
        void get().refresh();
      },
      setRefreshMin: (refreshMin) => set({ refreshMin: Math.max(0, Math.min(720, Math.round(refreshMin))) }),
      setMinQuakeMag: (minQuakeMag) => set({ minQuakeMag: Math.max(0, Math.min(9, minQuakeMag)) }),
      select: (selectedId) => set({ selectedId }),
      refresh: async (window) => {
        if (inflight) return inflight;
        const want = window ?? get().window;
        set({ status: "loading" });
        inflight = (async () => {
          try {
            const res = (await getHazards({ data: { window: want, kinds: HAZARD_KINDS, sources: get().sources } })) as { results: KindResult[] };
            const results: Partial<Record<HazardKind, KindResult>> = {};
            for (const r of res.results) results[r.kind] = r;
            const failed = res.results.filter((r) => r.error);
            set({ results, status: failed.length === res.results.length ? "error" : "ready", error: failed.length ? failed.map((r) => r.error).join(" | ") : null, loadedAt: Date.now(), loadedWindow: want });
            return res.results;
          } catch (error) {
            set({ status: "error", error: error instanceof Error ? error.message : "Hazard feeds failed" });
            return null;
          } finally {
            inflight = null;
          }
        })();
        return inflight;
      },
    }),
    {
      name: "nuzehub-hazards",
      version: 1,
      partialize: (s) => ({ layers: s.layers, window: s.window, sources: s.sources, refreshMin: s.refreshMin, minQuakeMag: s.minQuakeMag }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<HazardState>;
        return {
          ...current,
          ...p,
          layers: { ...current.layers, ...(p.layers ?? {}) },
          window: (["1h", "24h", "7d", "30d"] as string[]).includes(String(p.window)) ? (p.window as HazardWindow) : current.window,
          sources: hazardSourcesOrDefault(p.sources),
        };
      },
    },
  ),
);

/** Every loaded event inside the chosen window (ongoing ones always kept), newest first. */
export function allEvents(results: Partial<Record<HazardKind, KindResult>>, window: HazardWindow, now = Date.now()): HazardEvent[] {
  const list = HAZARD_KINDS.flatMap((kind) => results[kind]?.events ?? []);
  return inWindow(list, window, now).sort((a, b) => b.time - a.time);
}

/** Events the GEO globe and list show: window + layer toggles + quake magnitude floor. */
export function visibleEvents(state: Pick<HazardState, "results" | "window" | "layers" | "minQuakeMag">, now = Date.now()): HazardEvent[] {
  return allEvents(state.results, state.window, now).filter((e) => state.layers[e.kind] && (e.kind !== "quake" || (e.magnitude ?? 0) >= state.minQuakeMag));
}

export function usedSources(results: Partial<Record<HazardKind, KindResult>>): HazardSourceId[] {
  return HAZARD_KINDS.flatMap((kind) => results[kind]?.used ?? []);
}

export const SEVERITY_LABEL = ["Info", "Minor", "Moderate", "Major"] as const;
