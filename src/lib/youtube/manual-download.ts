/**
 * Modular Plan Stage B12 (YTT Stage 4): manual download of one video or one playlist. Pure: no node:* imports, no I/O.
 * It reads the link the page sends, decides from the port's own status whether YouTube has the fetchers cooling down,
 * and builds the one "grab" action the port already knows. The cooldown is respected before anything is asked of YouTube,
 * and the message says so. No brain, no Automate (AUT), no scheduler.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import type { YoutubeAction } from "./actions.ts";
import type { Snapshot } from "./snapshot-core.ts";

export const DOWNLOAD_VIDEO_ID_RE = /^[0-9A-Za-z_-]{11}$/;
export const DOWNLOAD_PLAYLIST_ID_RE = /^(PL|UU|LL|FL|OL|RD)[0-9A-Za-z_-]{10,64}$/;
/** Videos a playlist download asks for at most (the port's own politeness still spaces them). */
export const PLAYLIST_FIRST_DEFAULT = 25;
export const PLAYLIST_FIRST_MAX = 200;

export type DownloadKind = "video" | "playlist";
export type DownloadRef = { ok: true; kind: DownloadKind; id: string; url: string } | { ok: false; message: string };
export type DownloadCooldown = { cooling: boolean; until: string | null };
export type DownloadResult = {
  ok: boolean;
  /** true when nothing was asked of YouTube because the fetchers are cooling down */
  cooling: boolean;
  kind: DownloadKind | null;
  message: string;
  snapshot: Snapshot | null;
};

const NOT_A_LINK = "That is not a YouTube video or playlist link; nothing was downloaded.";

function videoUrl(id: string): string {
  return "https://www.youtube.com/watch?v=" + id;
}
function playlistUrl(id: string): string {
  return "https://www.youtube.com/playlist?list=" + id;
}

/** One video (watch, youtu.be, shorts, live, embed or a bare id) or one playlist (a playlist link or a bare id). A watch link
 * that also names a list is one video: the playlist is downloaded only from a playlist link. */
export function parseDownloadRef(input: unknown): DownloadRef {
  const raw = typeof input === "string" ? input : input && typeof input === "object" ? (input as { ref?: unknown }).ref : "";
  const t = String(raw ?? "").trim().slice(0, 500);
  if (!t) return { ok: false, message: "Paste a YouTube video or playlist link first." };
  if (DOWNLOAD_VIDEO_ID_RE.test(t)) return { ok: true, kind: "video", id: t, url: videoUrl(t) };
  if (DOWNLOAD_PLAYLIST_ID_RE.test(t)) return { ok: true, kind: "playlist", id: t, url: playlistUrl(t) };
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(t) ? t : "https://" + t);
  } catch {
    return { ok: false, message: NOT_A_LINK };
  }
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, "");
  if (host !== "youtube.com" && host !== "youtu.be" && host !== "youtube-nocookie.com") return { ok: false, message: NOT_A_LINK };
  const parts = u.pathname.split("/").filter(Boolean);
  const v = u.searchParams.get("v");
  if (v && DOWNLOAD_VIDEO_ID_RE.test(v)) return { ok: true, kind: "video", id: v, url: videoUrl(v) };
  if (host === "youtu.be" && parts[0] && DOWNLOAD_VIDEO_ID_RE.test(parts[0])) return { ok: true, kind: "video", id: parts[0], url: videoUrl(parts[0]) };
  if ((parts[0] === "shorts" || parts[0] === "live" || parts[0] === "embed") && parts[1] && DOWNLOAD_VIDEO_ID_RE.test(parts[1])) {
    return { ok: true, kind: "video", id: parts[1], url: videoUrl(parts[1]) };
  }
  const list = u.searchParams.get("list");
  if (list && DOWNLOAD_PLAYLIST_ID_RE.test(list)) return { ok: true, kind: "playlist", id: list, url: playlistUrl(list) };
  return { ok: false, message: NOT_A_LINK };
}

/** Whether the port's status says YouTube has the fetchers cooling down (the same Backoff the inbox header shows). */
export function downloadCooldown(status: Snapshot["status"] | null | undefined): DownloadCooldown {
  const s = (status ?? {}) as { backoff?: unknown; fetchers?: unknown };
  const text = typeof s.backoff === "string" ? s.backoff.trim() : "";
  const backoff = text && text !== "—" && text !== "-" && !/^(none|off|no)$/i.test(text) ? text : null;
  let fetchers = false;
  if (s.fetchers && typeof s.fetchers === "object") {
    const all = Object.values(s.fetchers as Record<string, unknown>);
    fetchers = all.length > 0 && all.every((h) => Boolean(h && typeof h === "object" && (h as { cooling_down?: unknown }).cooling_down === true));
  }
  return { cooling: Boolean(backoff) || fetchers, until: backoff };
}

/** What the page says when the cooldown holds a download back. */
export function cooldownMessage(cool: DownloadCooldown, kind: DownloadKind): string {
  const what = kind === "playlist" ? "playlist" : "video";
  const when = cool.until ? " (" + cool.until + ")" : "";
  return "YouTube is cooling down" + when + ". Nothing was downloaded; the " + what + " can be downloaded after the cooldown ends.";
}

/** The one port action a manual download is. */
export function downloadAction(ref: { kind: DownloadKind; url: string }, first?: unknown): YoutubeAction {
  if (ref.kind === "video") return { type: "grab", url: ref.url };
  const n = Math.floor(Number(first));
  const limit = Number.isFinite(n) && n > 0 ? Math.min(n, PLAYLIST_FIRST_MAX) : PLAYLIST_FIRST_DEFAULT;
  return { type: "grab", url: ref.url, first: limit };
}

/** The status line after a download the port ran. */
export function downloadedMessage(kind: DownloadKind, ok: boolean, portMessage: string): string {
  const head = kind === "playlist" ? "Playlist download" : "Video download";
  const msg = String(portMessage ?? "").trim().slice(0, 300);
  return head + (ok ? ": " : " did not finish: ") + (msg || (ok ? "done." : "no details."));
}
