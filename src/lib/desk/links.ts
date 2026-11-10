import type { LinkKind, SavedLink } from "@/lib/desk/types";

const SOCIAL_HOSTS = [
  "instagram.com",
  "facebook.com",
  "fb.com",
  "threads.net",
  "tiktok.com",
  "linkedin.com",
  "bsky.app",
  "reddit.com",
  "truthsocial.com",
  "mastodon.social",
];

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

export function classifyLink(raw: string): LinkKind {
  const host = hostOf(raw);
  if (!host) return "article";
  if (host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com")) return "youtube";
  if (host === "rumble.com" || host.endsWith(".rumble.com")) return "rumble";
  if (host === "x.com" || host === "twitter.com" || host.endsWith(".twitter.com")) return "x";
  if (SOCIAL_HOSTS.some((item) => host === item || host.endsWith(`.${item}`)) || host.includes("mastodon")) return "social";
  return "article";
}

export function linkKindLabel(kind: LinkKind): string {
  if (kind === "youtube") return "YouTube";
  if (kind === "rumble") return "Rumble";
  if (kind === "x") return "X post";
  if (kind === "social") return "Social post";
  return "Article";
}

export function xHandleFromUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "");
    if (host !== "x.com" && host !== "twitter.com" && !host.endsWith(".twitter.com")) return "";
    const [first] = url.pathname.split("/").filter(Boolean);
    if (!first || ["i", "intent", "share", "search", "home", "explore"].includes(first)) return "";
    return first.replace(/^@/, "").slice(0, 15);
  } catch {
    return "";
  }
}

export function titleFromUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const last = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "");
    const cleaned = last
      .replace(/\.(html?|php)$/i, "")
      .replace(/[-_]+/g, " ")
      .replace(/\bv[a-z0-9]{5,}\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.slice(0, 140);
  } catch {
    return "";
  }
}

export function isHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" && url.hostname.includes(".");
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const KINDS: LinkKind[] = ["article", "youtube", "rumble", "x", "social"];

export function readSavedLink(raw: unknown): SavedLink | null {
  if (!isRecord(raw) || typeof raw.url !== "string" || !isHttpsUrl(raw.url)) return null;
  const kind = KINDS.includes(raw.kind as LinkKind) ? (raw.kind as LinkKind) : classifyLink(raw.url);
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 240) : titleFromUrl(raw.url) || raw.url;
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 40) : "",
    url: raw.url.trim().slice(0, 500),
    title,
    kind,
    note: typeof raw.note === "string" ? raw.note.slice(0, 4000) : "",
    author: typeof raw.author === "string" ? raw.author.replace(/^@/, "").slice(0, 80) : "",
    at: typeof raw.at === "string" ? raw.at : new Date().toISOString(),
  };
}

export function readSavedLinks(raw: unknown): SavedLink[] | null {
  if (!Array.isArray(raw)) return null;
  const links: SavedLink[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const link = readSavedLink(item);
    if (!link || seen.has(link.url)) continue;
    if (!link.id) link.id = `link-${links.length}`;
    seen.add(link.url);
    links.push(link);
  }
  return links.slice(0, 80);
}

export function clipNoteBody(link: SavedLink): string {
  const when = new Date(link.at);
  const stamp = Number.isNaN(when.getTime()) ? link.at : when.toLocaleString();
  const readable = [
    `# ${linkKindLabel(link.kind)} · ${link.title}`,
    "",
    link.author ? `From @${link.author.replace(/^@/, "")}` : "",
    `Saved ${stamp}`,
    link.url,
    "",
    link.note.trim() || "No note yet.",
  ]
    .filter((line) => line !== "")
    .join("\n");
  return `${readable}\n\n\`\`\`nuzehub-clip\n${JSON.stringify(link)}\n\`\`\`\n`;
}

export function linkFromNote(body: string): SavedLink | null {
  const match = body.match(/```(?:nuzehub|dprdesk|inkdesk)-clip\n([\s\S]*?)\n```/);
  if (!match?.[1]) return null;
  try {
    const link = readSavedLink(JSON.parse(match[1]) as unknown);
    return link?.id ? link : null;
  } catch {
    return null;
  }
}
