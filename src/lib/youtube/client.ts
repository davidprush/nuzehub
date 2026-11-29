/** Browser-side helpers for the Transcripts page and the top-bar search. */
import { loadYoutube, loadYoutubeSearches, loadYoutubeTranscript, runYoutube, saveYoutubeSearches } from "./server-fns.ts";
import type { YoutubeAction } from "./actions.ts";
import type { SavedSearch, TranscriptItem } from "./types.ts";
import type { Snapshot } from "./snapshot.ts";

export async function fetchSnapshot(): Promise<Snapshot> {
  return loadYoutube();
}

export async function fetchTranscript(id: string): Promise<TranscriptItem | null> {
  return loadYoutubeTranscript({ data: { id } });
}

export async function postYoutube(action: YoutubeAction & { fileName?: string; fileBase64?: string }): Promise<{ ok: boolean; message: string; snapshot: Snapshot }> {
  return runYoutube({ data: action });
}

export async function fetchSavedSearches(): Promise<SavedSearch[]> {
  return loadYoutubeSearches();
}

export async function postSavedSearches(searches: SavedSearch[]): Promise<SavedSearch[]> {
  return saveYoutubeSearches({ data: { searches } });
}
