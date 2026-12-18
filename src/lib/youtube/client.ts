/** Browser-side helpers for the Transcripts page and the top-bar search. */
import { downloadYoutube, loadYoutube, loadYoutubeSchedules, loadYoutubeSearches, loadYoutubeTranscript, runYoutube, saveYoutubeSchedule, saveYoutubeSearches } from "./server-fns.ts";
import type { ScheduleRequest, ScheduleSaveResult, SchedulePaneData } from "./schedule-pane.ts";
import type { YoutubeAction } from "./actions.ts";
import type { DownloadResult } from "./manual-download.ts";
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

/** Stage B11: the YTT settings pane (YTT's own schedules, through the host). */
export async function fetchSchedules(): Promise<SchedulePaneData> {
  return loadYoutubeSchedules();
}

export async function postSchedule(request: ScheduleRequest): Promise<ScheduleSaveResult> {
  return saveYoutubeSchedule({ data: request });
}

/** Stage B12: manual download of one video or one playlist (cooldown checked by the host before YouTube is asked). */
export async function postDownload(ref: string, first?: number): Promise<DownloadResult> {
  const result = await downloadYoutube({ data: { ref, first } });
  return { ...result, snapshot: result.snapshot ? normalizeSnapshot(result.snapshot) : null };
}
