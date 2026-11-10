import { useDesk } from "@/lib/desk/store";
import type { GlobeLayerId, GlobePrefs, GlobeQuality, Prefs } from "@/lib/desk/types";

export const GLOBE_LAYERS: { id: GlobeLayerId; label: string; hint: string }[] = [
  { id: "heat", label: "News heat", hint: "Countries shaded by story count" },
  { id: "points", label: "Story points", hint: "Columns where stories land" },
  { id: "rings", label: "Breaking", hint: "Pulses for the last two hours" },
  { id: "arcs", label: "Links", hint: "Stories that name two countries" },
  { id: "pins", label: "Pins", hint: "Notes you dropped" },
  { id: "exchanges", label: "Exchanges", hint: "Watchlist moves at their exchange" },
  { id: "terminator", label: "Day / night", hint: "Live sun terminator (photo mode)" },
  { id: "graticule", label: "Graticule", hint: "Lat/long grid" },
];

export const GLOBE_QUALITIES: { id: GlobeQuality; label: string }[] = [
  { id: "photo", label: "Photo" },
  { id: "tactical", label: "Tactical" },
  { id: "flat", label: "Flat" },
];

export const GLOBE_DEFAULTS: GlobePrefs = {
  layers: { heat: true, points: true, rings: true, arcs: true, pins: true, exchanges: false, terminator: true, graticule: false },
  quality: "photo",
  autoRotate: true,
};

/** Merge whatever is stored (possibly nothing, possibly an older shape) over the defaults. */
export function readGlobePrefs(raw: Prefs["globe"] | unknown): GlobePrefs {
  const value = raw && typeof raw === "object" ? (raw as Partial<GlobePrefs>) : {};
  const layers = { ...GLOBE_DEFAULTS.layers };
  if (value.layers && typeof value.layers === "object") {
    for (const id of Object.keys(layers) as GlobeLayerId[]) {
      const flag = (value.layers as Partial<Record<GlobeLayerId, unknown>>)[id];
      if (typeof flag === "boolean") layers[id] = flag;
    }
  }
  const quality: GlobeQuality = value.quality === "tactical" || value.quality === "flat" || value.quality === "photo" ? value.quality : GLOBE_DEFAULTS.quality;
  const autoRotate = typeof value.autoRotate === "boolean" ? value.autoRotate : GLOBE_DEFAULTS.autoRotate;
  return { layers, quality, autoRotate };
}

export function useGlobePrefs(): GlobePrefs {
  const raw = useDesk((s) => s.prefs.globe);
  return readGlobePrefs(raw);
}

export function patchGlobePrefs(patch: Partial<GlobePrefs>): void {
  const state = useDesk.getState();
  const current = readGlobePrefs(state.prefs.globe);
  state.patchPrefs({ globe: { ...current, ...patch, layers: { ...current.layers, ...(patch.layers ?? {}) } } });
}

export function toggleGlobeLayer(id: GlobeLayerId): void {
  const current = readGlobePrefs(useDesk.getState().prefs.globe);
  patchGlobePrefs({ layers: { ...current.layers, [id]: !current.layers[id] } });
}

export function cycleGlobeQuality(): void {
  const current = readGlobePrefs(useDesk.getState().prefs.globe);
  const order: GlobeQuality[] = ["photo", "tactical", "flat"];
  patchGlobePrefs({ quality: order[(order.indexOf(current.quality) + 1) % order.length] });
}
