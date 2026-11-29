/**
 * Platform-pluggable watch/parse helpers. YouTube is registered; Rumble is a stub so a later
 * stage can add it without changing callers or the state shape (every row already has `platform`).
 */
import type { PlatformId } from "./types.ts";

export type ParsedRef =
  | { kind: "video"; platform: PlatformId; id: string }
  | { kind: "channel"; platform: PlatformId; id: string }
  | { kind: "playlist"; platform: PlatformId; id: string }
  | { kind: "unknown"; platform: PlatformId; raw: string };

export type Platform = {
  id: PlatformId;
  label: string;
  watchUrl(videoId: string, tSeconds?: number): string;
  channelUrl(channelId: string): string;
  playlistUrl(playlistId: string): string;
  parse(input: string): ParsedRef;
};

const registry = new Map<string, Platform>();

export function registerPlatform(platform: Platform): void {
  registry.set(platform.id, platform);
}

export function getPlatform(id: PlatformId = "youtube"): Platform {
  return registry.get(id) || youtube;
}

export function listPlatforms(): Platform[] {
  return [...registry.values()];
}

export function parseAny(input: string): ParsedRef {
  const text = input.trim();
  for (const platform of registry.values()) {
    const parsed = platform.parse(text);
    if (parsed.kind !== "unknown") return parsed;
  }
  return { kind: "unknown", platform: "youtube", raw: text };
}

const YT_HOST = /(?:^|\.)youtube\.com$/i;
const YT_SHORT = /^youtu\.be$/i;

function hostOf(raw: string): string {
  try {
    const url = new URL(raw);
    return url.hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

export const youtube: Platform = {
  id: "youtube",
  label: "YouTube",
  watchUrl(videoId, tSeconds) {
    const base = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    return typeof tSeconds === "number" && tSeconds > 0 ? `${base}&t=${Math.floor(tSeconds)}s` : base;
  },
  channelUrl(channelId) {
    if (channelId.startsWith("@")) return `https://www.youtube.com/${channelId}`;
    return `https://www.youtube.com/channel/${encodeURIComponent(channelId)}`;
  },
  playlistUrl(playlistId) {
    return `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;
  },
  parse(input) {
    const text = input.trim();
    if (!text) return { kind: "unknown", platform: "youtube", raw: text };
    if (/^UC[\w-]{20,}$/.test(text)) return { kind: "channel", platform: "youtube", id: text };
    if (/^PL[\w-]{10,}$/i.test(text) || /^UU[\w-]{20,}$/.test(text)) return { kind: "playlist", platform: "youtube", id: text };
    if (/^@[\w.-]{2,}$/.test(text)) return { kind: "channel", platform: "youtube", id: text };
    try {
      const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
      const url = new URL(withScheme);
      const host = url.hostname.replace(/^www\./i, "");
      if (YT_SHORT.test(host)) {
        const id = url.pathname.split("/").filter(Boolean)[0];
        if (id) return { kind: "video", platform: "youtube", id };
      }
      if (YT_HOST.test(host) || host === "youtube.com") {
        const list = url.searchParams.get("list");
        const v = url.searchParams.get("v");
        if (url.pathname.startsWith("/playlist") && list) return { kind: "playlist", platform: "youtube", id: list };
        if (v) return { kind: "video", platform: "youtube", id: v };
        const parts = url.pathname.split("/").filter(Boolean);
        if (parts[0] === "channel" && parts[1]) return { kind: "channel", platform: "youtube", id: parts[1] };
        if (parts[0] === "@" || (parts[0] && parts[0].startsWith("@"))) {
          return { kind: "channel", platform: "youtube", id: parts[0].startsWith("@") ? parts[0] : `@${parts[0]}` };
        }
        if (parts[0] === "watch" && v) return { kind: "video", platform: "youtube", id: v };
        if (parts[0] === "shorts" && parts[1]) return { kind: "video", platform: "youtube", id: parts[1] };
        if (list) return { kind: "playlist", platform: "youtube", id: list };
      }
    } catch {
      /* not a URL */
    }
    if (/^[\w-]{11}$/.test(text)) return { kind: "video", platform: "youtube", id: text };
    return { kind: "unknown", platform: "youtube", raw: text };
  },
};

export const rumble: Platform = {
  id: "rumble",
  label: "Rumble",
  watchUrl(videoId, tSeconds) {
    const base = `https://rumble.com/${encodeURIComponent(videoId)}`;
    return typeof tSeconds === "number" && tSeconds > 0 ? `${base}?t=${Math.floor(tSeconds)}` : base;
  },
  channelUrl(channelId) {
    return `https://rumble.com/c/${encodeURIComponent(channelId)}`;
  },
  playlistUrl(playlistId) {
    return `https://rumble.com/playlists/${encodeURIComponent(playlistId)}`;
  },
  parse(input) {
    const text = input.trim();
    const host = hostOf(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (host === "rumble.com" || host.endsWith(".rumble.com")) {
      try {
        const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
        const parts = url.pathname.split("/").filter(Boolean);
        if (parts[0] === "c" && parts[1]) return { kind: "channel", platform: "rumble", id: parts[1] };
        if (parts[0] === "playlists" && parts[1]) return { kind: "playlist", platform: "rumble", id: parts[1] };
        if (parts[0]) return { kind: "video", platform: "rumble", id: parts[0] };
      } catch {
        /* fall through */
      }
    }
    return { kind: "unknown", platform: "rumble", raw: text };
  },
};

registerPlatform(youtube);
registerPlatform(rumble);
