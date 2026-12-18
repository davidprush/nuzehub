/** Server-side Transcripts data: NuzeHub's own YouTube engine, loopback-or-trusted-device + CSRF actions.
 * Stage B1 (Modular Plan): the data goes through the YouTube port (src/lib/youtube/port.ts). The access checks stay here and run first.
 * Stage B14: the brain adapter and its `brain youtube` spawn are gone; the port is always the native adapter
 * (src/lib/youtube/native-adapter.ts, no brain). NUZEHUB_YT_ENGINE=brain or an unknown value still gets the native adapter, and
 * engine-select.ts logs one notice line. */
import path from "node:path";
import { getRequest } from "@tanstack/react-start/server";
import type { YoutubeAction } from "@/lib/youtube/actions";
import { pickPort } from "@/lib/youtube/engine-select";
import { createNativeYouTubePort } from "@/lib/youtube/native-adapter";
import { envSetting } from "@/lib/host/env-file";
import { assertYoutubeAction, assertYoutubeRead, type ActionContext } from "@/lib/youtube/guards";
import { getYouTubePort, registerDefaultYouTubePort } from "@/lib/youtube/port";
import { readSchedulePane, saveScheduleRequest } from "@/lib/youtube/schedule-host";
import { downloadThroughPort } from "@/lib/youtube/download-host";
import type { DownloadResult } from "@/lib/youtube/manual-download";
import { paneSources, type ScheduleSaveResult, type SchedulePaneData } from "@/lib/youtube/schedule-pane";
import type { Snapshot } from "@/lib/youtube/snapshot";
import type { SavedSearch, TranscriptItem } from "@/lib/youtube/types";
import { actionPeer, assertOpen, accessStatus } from "@/lib/host/instance.server";

const SEARCH_FILE = path.join(process.cwd(), "data", "youtube-searches.json");

registerDefaultYouTubePort(() =>
  pickPort(
    envSetting("NUZEHUB_YT_ENGINE"),
    () => createNativeYouTubePort({ dataDir: path.join(process.cwd(), "data"), setting: envSetting, searchFile: SEARCH_FILE }),
  ),
);

function sameOrigin(): boolean {
  const request = getRequest();
  if (!request) return true;
  const site = request.headers.get("sec-fetch-site");
  if (!site || site === "same-origin" || site === "none") return true;
  return false;
}

export function actionContext(): ActionContext {
  try {
    assertOpen();
  } catch {
    return { open: false, sameOrigin: sameOrigin(), ...actionPeer() };
  }
  // Host / trusted / unlocked remote all count as an open session; actions need the host itself or a trusted device (socket address only).
  const status = accessStatus();
  return { open: status.open, sameOrigin: sameOrigin(), ...actionPeer() };
}

export async function loadYoutubeSnapshot(): Promise<Snapshot> {
  assertYoutubeRead(actionContext());
  return getYouTubePort().loadSnapshot();
}

export async function loadYoutubeTranscript(id: string): Promise<TranscriptItem | null> {
  assertYoutubeRead(actionContext());
  return getYouTubePort().loadTranscript(id);
}

export async function runYoutubeAction(
  action: YoutubeAction | (YoutubeAction & { fileName?: string; fileBase64?: string }),
): Promise<{ ok: boolean; message: string; snapshot: Snapshot }> {
  assertYoutubeAction(actionContext());
  return getYouTubePort().runAction(action);
}

export function loadSavedSearches(): SavedSearch[] {
  assertYoutubeRead(actionContext());
  return getYouTubePort().loadSavedSearches();
}

export function saveSavedSearches(searches: SavedSearch[]): SavedSearch[] {
  assertYoutubeAction(actionContext());
  return getYouTubePort().saveSavedSearches(searches);
}

// Stage B11 (YTT Stage 3): the settings pane. Reads and writes only YTT's own B6 schedule configuration
// (data/youtube/state.sqlite "schedules"); the channels and playlists it lists come from the YouTube port's snapshot.
const DATA_DIR = path.join(process.cwd(), "data");

export async function loadYoutubeSchedules(): Promise<SchedulePaneData> {
  assertYoutubeRead(actionContext());
  return readSchedulePane(paneSources(await getYouTubePort().loadSnapshot()), { dataDir: DATA_DIR });
}

export async function saveYoutubeSchedule(input: unknown): Promise<ScheduleSaveResult> {
  assertYoutubeAction(actionContext());
  return saveScheduleRequest(paneSources(await getYouTubePort().loadSnapshot()), input, { dataDir: DATA_DIR });
}

// Stage B12 (YTT Stage 4): manual download of one video or one playlist, through the port only. Access first, then the
// port's own cooldown (nothing is asked of YouTube while it holds), then the port's one grab action.
export async function downloadYoutube(input: unknown): Promise<DownloadResult> {
  assertYoutubeAction(actionContext());
  return downloadThroughPort(getYouTubePort(), input);
}
