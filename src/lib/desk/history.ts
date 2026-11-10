import type { NewsVote, TimelineEntry, TimelineHeadline, TimelineQuote } from "@/lib/desk/types";

export const HISTORY_KIND = "nuzehub-history";
export const HISTORY_URL_PREFIX = "nuzehub://history/";
const HISTORY_URL_PREFIXES = [HISTORY_URL_PREFIX, "dprdesk://history/", "inkdesk://history/"];

export function historyUrl(id: string): string {
  return `${HISTORY_URL_PREFIX}${id}`;
}

export function isHistoryUrl(url: string): boolean {
  return HISTORY_URL_PREFIXES.some((prefix) => url.startsWith(prefix));
}

export function historyIdFromUrl(url: string): string | null {
  const prefix = HISTORY_URL_PREFIXES.find((item) => url.startsWith(item));
  if (!prefix) return null;
  const id = url.slice(prefix.length).trim();
  return id || null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readHeadline(raw: unknown): TimelineHeadline | null {
  if (!isRecord(raw) || typeof raw.title !== "string" || !raw.title.trim()) return null;
  return {
    title: raw.title.slice(0, 240),
    url: typeof raw.url === "string" ? raw.url.slice(0, 500) : "",
    source: typeof raw.source === "string" ? raw.source.slice(0, 120) : "",
    summary: typeof raw.summary === "string" ? raw.summary.slice(0, 280) : "",
    why: typeof raw.why === "string" ? raw.why.slice(0, 4000) : "",
    publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : null,
  };
}

export function readQuote(raw: unknown): TimelineQuote | null {
  if (!isRecord(raw) || typeof raw.symbol !== "string" || !raw.symbol.trim()) return null;
  const price = Number(raw.price);
  const changePct = Number(raw.changePct);
  if (!Number.isFinite(price) || !Number.isFinite(changePct)) return null;
  return {
    symbol: raw.symbol.slice(0, 16),
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.slice(0, 120) : raw.symbol.slice(0, 16),
    price,
    changePct,
    currency: typeof raw.currency === "string" && raw.currency ? raw.currency.slice(0, 8) : "USD",
  };
}

export function readTimelineEntry(raw: unknown): TimelineEntry | null {
  if (!isRecord(raw) || typeof raw.at !== "string") return null;
  const headlines = Array.isArray(raw.headlines)
    ? raw.headlines.map(readHeadline).filter((item): item is TimelineHeadline => item !== null).slice(0, 8)
    : [];
  const markets = Array.isArray(raw.markets)
    ? raw.markets.map(readQuote).filter((item): item is TimelineQuote => item !== null).slice(0, 8)
    : [];
  const brief = typeof raw.brief === "string" ? raw.brief : "";
  const chat = readChatTurns(raw.chat);
  if (!brief.trim() && headlines.length === 0 && markets.length === 0 && chat.length === 0) return null;
  const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 40) : "";
  return { id, at: raw.at, brief, headlines, markets, ...(chat.length ? { chat } : {}) };
}

function readChatTurns(raw: unknown): { role: "user" | "assistant"; content: string }[] {
  if (!Array.isArray(raw)) return [];
  const turns: { role: "user" | "assistant"; content: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const turn = item as { role?: unknown; content?: unknown };
    if ((turn.role !== "user" && turn.role !== "assistant") || typeof turn.content !== "string" || !turn.content.trim()) continue;
    turns.push({ role: turn.role, content: turn.content.slice(0, 20000) });
    if (turns.length >= 80) break;
  }
  return turns;
}

export function readTimeline(raw: unknown): TimelineEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const entries: TimelineEntry[] = [];
  for (const item of raw) {
    const entry = readTimelineEntry(item);
    if (!entry) continue;
    if (!entry.id) entry.id = `restored-${entries.length}`;
    entries.push(entry);
  }
  return entries.slice(0, 60);
}

export function readVote(raw: unknown): NewsVote | null {
  if (!isRecord(raw) || (raw.vote !== 1 && raw.vote !== -1) || typeof raw.url !== "string" || !raw.url.trim()) return null;
  return {
    url: raw.url.slice(0, 500),
    title: typeof raw.title === "string" ? raw.title.slice(0, 240) : "",
    summary: typeof raw.summary === "string" ? raw.summary.slice(0, 280) : "",
    vote: raw.vote,
    at: typeof raw.at === "string" ? raw.at : new Date().toISOString(),
    why: typeof raw.why === "string" ? raw.why.slice(0, 4000) : "",
    source: typeof raw.source === "string" ? raw.source.slice(0, 120) : "",
    publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : null,
  };
}

export function readVotes(raw: unknown): NewsVote[] | null {
  if (!Array.isArray(raw)) return null;
  const votes: NewsVote[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const vote = readVote(item);
    if (!vote || seen.has(vote.url)) continue;
    seen.add(vote.url);
    votes.push(vote);
  }
  return votes.slice(0, 80);
}

export function historyNoteBody(entry: TimelineEntry): string {
  const when = new Date(entry.at);
  const stamp = Number.isNaN(when.getTime()) ? entry.at : when.toLocaleString();
  const headlines = entry.headlines.length
    ? entry.headlines
        .map((item) => {
          const published = item.publishedAt ? safeStamp(item.publishedAt) : "";
          const meta = [item.source, published].filter(Boolean).join(" · ");
          return [`### ${item.title}`, meta, item.url, "", `Why this matters: ${item.why.trim() || "Not written yet."}`]
            .filter((line) => line !== "")
            .join("\n");
        })
        .join("\n\n")
    : "None saved.";
  const markets = entry.markets.length
    ? entry.markets.map((item) => `- ${item.symbol} ${item.name} ${item.price} ${item.changePct.toFixed(2)}%`).join("\n")
    : "None saved.";
  const readable = [
    `# History · ${stamp}`,
    "",
    "## Brief",
    entry.brief.trim() || "No brief was written.",
    "",
    "## Headlines",
    headlines,
    "",
    "## Markets",
    markets,
  ].join("\n");
  return `${readable}\n\n\`\`\`nuzehub-history\n${JSON.stringify(entry)}\n\`\`\`\n`;
}

export function entryFromNote(body: string): TimelineEntry | null {
  const match = body.match(/```(?:nuzehub|dprdesk|inkdesk)-history\n([\s\S]*?)\n```/);
  if (!match?.[1]) return null;
  try {
    const entry = readTimelineEntry(JSON.parse(match[1]) as unknown);
    return entry?.id ? entry : null;
  } catch {
    return null;
  }
}

export function voteFromWhyNote(note: { title: string; body: string; url: string; createdAt: string }): NewsVote | null {
  if (!note.url || /^(?:nuzehub|dprdesk|inkdesk):\/\//.test(note.url)) return null;
  const escaped = note.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const why = note.body.replace(new RegExp(`\\n+${escaped}\\s*$`), "").trim();
  return {
    url: note.url.slice(0, 500),
    title: note.title.slice(0, 240),
    summary: "",
    vote: 1,
    at: note.createdAt || new Date().toISOString(),
    why: why.slice(0, 4000),
    source: "",
    publishedAt: null,
  };
}

function safeStamp(iso: string): string {
  const when = new Date(iso);
  return Number.isNaN(when.getTime()) ? iso : when.toLocaleString();
}
