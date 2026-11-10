import { create } from "zustand";

export type Selection =
  | { type: "country"; id: string }
  | { type: "article"; url: string }
  | { type: "pin"; id: string }
  | null;

type Flight = { lat: number; lng: number; altitude?: number; seq: number };

/** Session-only globe state shared by the globe, the flat map, and the HUD panels. */
type GlobeState = {
  selected: Selection;
  hoverCountry: string | null;
  /** Show only the saved brain picture instead of live plus saved. */
  picture: boolean;
  pinMode: boolean;
  flight: Flight | null;
  resetSeq: number;
  select: (selection: Selection, target?: { lat: number; lng: number; altitude?: number }) => void;
  setHoverCountry: (id: string | null) => void;
  setPicture: (picture: boolean) => void;
  setPinMode: (pinMode: boolean) => void;
  flyTo: (lat: number, lng: number, altitude?: number) => void;
  resetView: () => void;
};

export const useGlobe = create<GlobeState>()((set, get) => ({
  selected: null,
  hoverCountry: null,
  picture: false,
  pinMode: false,
  flight: null,
  resetSeq: 0,
  select: (selected, target) =>
    set({
      selected,
      flight: target ? { ...target, seq: (get().flight?.seq ?? 0) + 1 } : get().flight,
    }),
  setHoverCountry: (hoverCountry) => {
    if (get().hoverCountry !== hoverCountry) set({ hoverCountry });
  },
  setPicture: (picture) => set({ picture }),
  setPinMode: (pinMode) => set({ pinMode }),
  flyTo: (lat, lng, altitude) => set({ flight: { lat, lng, altitude, seq: (get().flight?.seq ?? 0) + 1 } }),
  resetView: () => set({ resetSeq: get().resetSeq + 1, selected: null }),
}));
