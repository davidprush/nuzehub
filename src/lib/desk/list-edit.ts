/**
 * Pure helpers behind the Settings "Topics and weight" and "Sources" add forms.
 * Kept free of React so they can be unit tested (see list-edit.test.ts).
 */
import type { Source, Topic } from "./types.ts";

export const NEW_TOPIC_WEIGHT = 5;

/** Unique id. crypto.randomUUID only exists in secure contexts (https or localhost), so a LAN
 * address over plain http needs the fallback. */
export function listId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") {
    try {
      return c.randomUUID();
    } catch {
      /* insecure context */
    }
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export type AddResult<T> = { ok: true; list: T[]; index: number } | { ok: false; error: string };

/** Append a topic. Empty names and case-insensitive duplicates are refused with a message. */
export function addTopic(topics: readonly Topic[], rawName: string, makeId: () => string = listId): AddResult<Topic> {
  const name = String(rawName ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "Type a topic name first." };
  const lower = name.toLowerCase();
  const existing = topics.findIndex((topic) => topic.name.trim().toLowerCase() === lower);
  if (existing >= 0) return { ok: false, error: `"${topics[existing].name}" is already listed.` };
  const list = [...topics, { id: makeId(), name, weight: NEW_TOPIC_WEIGHT }];
  return { ok: true, list, index: list.length - 1 };
}

/** Append an https feed. The name falls back to the host name. */
export function addSource(sources: readonly Source[], rawName: string, rawUrl: string, makeId: () => string = listId): AddResult<Source> {
  let url: URL;
  try {
    url = new URL(String(rawUrl ?? "").trim());
  } catch {
    return { ok: false, error: "Use a full https feed URL." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "Use a full https feed URL." };
  const href = url.toString();
  if (sources.some((source) => source.url === href)) return { ok: false, error: "That feed is already listed." };
  const name = String(rawName ?? "").trim() || url.hostname;
  const list = [...sources, { id: makeId(), name, url: href, enabled: true } as Source];
  return { ok: true, list, index: list.length - 1 };
}
