/**
 * Modular Plan Stage B1: the YouTube port. The one interface the Transcripts (YTT) server side uses for YouTube data.
 *
 * Types and a tiny registry only: no node:* imports, no I/O. Today the default port is the brain adapter
 * (./brain-adapter.ts, registered by src/lib/host/youtube.server.ts); a native adapter can later sit behind
 * exactly this interface. Access checks (open session, CSRF, loopback-or-trusted) stay in the host and run
 * before any port call. AUT (Automate) does not use this port.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import type { YoutubeAction } from "./actions.ts";
import type { Snapshot } from "./snapshot-core.ts";
import type { SavedSearch, TranscriptItem } from "./types.ts";

/** A YTT action as the page sends it (imports may carry the uploaded file inline). */
export type YouTubeActionInput = YoutubeAction | (YoutubeAction & { fileName?: string; fileBase64?: string });

/** What an action returns to the page: the status line and the fresh snapshot. */
export type YouTubeActionResult = { ok: boolean; message: string; snapshot: Snapshot };

export interface YouTubePort {
  /** Short adapter name, for diagnostics and tests ("brain", "mock", ...). */
  readonly id: string;
  /** Overview: status/Backoff, channels, playlists, settings, notes (or the empty state with its message). */
  loadSnapshot(): Promise<Snapshot>;
  /** One transcript by item_id or video_id, with segments when the source has them; null when not found. */
  loadTranscript(id: string): Promise<TranscriptItem | null>;
  /** RUN NOW / sync / backfill, add/remove, imports, auth, pause/resume/retry, settings, grab. */
  runAction(action: YouTubeActionInput): Promise<YouTubeActionResult>;
  /** The saved Transcripts searches. */
  loadSavedSearches(): SavedSearch[];
  /** Replace the saved Transcripts searches; returns what was saved. */
  saveSavedSearches(searches: SavedSearch[]): SavedSearch[];
}

/** Every operation a port must provide (the contract tests walk this list). */
export const YOUTUBE_PORT_METHODS = ["loadSnapshot", "loadTranscript", "runAction", "loadSavedSearches", "saveSavedSearches"] as const;

export function isYouTubePort(value: unknown): value is YouTubePort {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === "string" && YOUTUBE_PORT_METHODS.every((name) => typeof v[name] === "function");
}

let factory: (() => YouTubePort) | null = null;
let fallback: YouTubePort | null = null;
let injected: YouTubePort | null = null;

/** The host registers how to make the default port (made once, on first use). */
export function registerDefaultYouTubePort(make: () => YouTubePort): void {
  factory = make;
  fallback = null;
}

/** Tests (and later stages) may inject a port; null goes back to the default. */
export function setYouTubePort(next: YouTubePort | null): void {
  if (next !== null && !isYouTubePort(next)) throw new Error("Not a YouTube port.");
  injected = next;
}

/** The port YTT uses right now: an injected one, else the registered default. */
export function getYouTubePort(): YouTubePort {
  if (injected) return injected;
  if (!fallback) {
    if (!factory) throw new Error("No YouTube port is registered.");
    fallback = factory();
  }
  return fallback;
}
