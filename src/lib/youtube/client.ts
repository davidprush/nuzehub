/** Browser-side helpers for the Transcripts page and the top-bar search. */
import { loadYoutube, loadYoutubeSearches, loadYoutubeTranscript, runYoutube, saveYoutubeSearches } from "./server-fns.ts";
import type { YoutubeAction } from "./actions.ts";
import type { SavedSearch, TranscriptItem } from "./types.ts";
import { normalizeSnapshot, type Snapshot } from "./snapshot-core.ts";

export async function fetchSnapshot(): Promise<Snapshot> {
  // 1.2.16: normalized here as well as in the store, so an installed store.ts kept as a local fix is covered too.
  return normalizeSnapshot(await loadYoutube());
}

export async function fetchTranscript(id: string): Promise<TranscriptItem | null> {
  return loadYoutubeTranscript({ data: { id } });
}

export async function postYoutube(action: YoutubeAction & { fileName?: string; fileBase64?: string }): Promise<{ ok: boolean; message: string; snapshot: Snapshot }> {
  const result = await runYoutube({ data: action });
  return { ...result, snapshot: normalizeSnapshot(result.snapshot) };
}

export async function fetchSavedSearches(): Promise<SavedSearch[]> {
  return loadYoutubeSearches();
}

export async function postSavedSearches(searches: SavedSearch[]): Promise<SavedSearch[]> {
  return saveYoutubeSearches({ data: { searches } });
}
