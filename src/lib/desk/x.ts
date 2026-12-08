import type { XAccount } from "@/lib/desk/types";

export function normalizeHandle(raw: string): string | null {
  const handle = raw.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) return null;
  return handle;
}

/**
 * 1.2.7: the Settings kicker only claims a link when a valid handle is stored. Before 1.2.7 it always read
 * "Linked on this desk", even with the handle field empty.
 */
export function xLinkKicker(account: { handle?: string | null } | null | undefined): string {
  const handle = account?.handle ? normalizeHandle(account.handle) : null;
  return handle ? `Linked on this desk · @${handle}` : "Not linked";
}

export function xProfileUrl(handle: string): string {
  return `https://x.com/${handle}`;
}

export function xPostUrl(text: string, url?: string): string {
  const params = new URLSearchParams();
  const body = text.trim().slice(0, 500);
  if (body) params.set("text", body);
  if (url) params.set("url", url);
  return `https://x.com/intent/post?${params.toString()}`;
}

export function xSearchUrl(query: string): string {
  return `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query`;
}

export function mentionsHandle(text: string, handle: string): boolean {
  if (!handle) return false;
  return new RegExp(`@${handle}\\b`, "i").test(text);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readXAccount(raw: unknown): XAccount | null {
  if (!isRecord(raw) || typeof raw.handle !== "string") return null;
  const handle = normalizeHandle(raw.handle);
  if (!handle) return null;
  return {
    handle,
    name: typeof raw.name === "string" ? raw.name.trim().slice(0, 50) : "",
    linkedAt: typeof raw.linkedAt === "string" ? raw.linkedAt : new Date().toISOString(),
  };
}
