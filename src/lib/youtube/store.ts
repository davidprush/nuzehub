import { create } from "zustand";
import type { Snapshot } from "./snapshot.ts";
import type { TranscriptItem } from "./types.ts";
import { emptySnapshot } from "./snapshot.ts";

type YoutubeState = {
  snapshot: Snapshot;
  loaded: boolean;
  setSnapshot: (snapshot: Snapshot) => void;
};

export const useYoutube = create<YoutubeState>((set) => ({
  snapshot: emptySnapshot(""),
  loaded: false,
  setSnapshot: (snapshot) => set({ snapshot, loaded: true }),
}));

export function youtubeItems(): TranscriptItem[] {
  return useYoutube.getState().snapshot.items;
}
