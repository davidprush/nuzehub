import { create } from "zustand";
import type { Snapshot } from "./snapshot-core.ts";
import type { TranscriptItem } from "./types.ts";
import { emptySnapshot, normalizeSnapshot } from "./snapshot-core.ts";

type YoutubeState = {
  snapshot: Snapshot;
  loaded: boolean;
  setSnapshot: (snapshot: Snapshot) => void;
};

export const useYoutube = create<YoutubeState>((set) => ({
  snapshot: emptySnapshot(""),
  loaded: false,
  // 1.2.16: the API boundary. A run record or any unknown shape from the server cannot reach a component as an object.
  setSnapshot: (snapshot) => set({ snapshot: normalizeSnapshot(snapshot), loaded: true }),
}));

export function youtubeItems(): TranscriptItem[] {
  return useYoutube.getState().snapshot.items;
}
