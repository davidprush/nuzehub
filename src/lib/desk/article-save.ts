/**
 * Saving a news story to Brain: the Markdown / text layout shared by the manual "Save to Brain" panel
 * (News) and the "Auto-save top stories" automation, plus the dedup and score helpers the automation uses.
 * Pure so it runs under `node --test`. The vault adapter is not involved here: notes still go through
 * useBrain capture() / updateNote(), so the vault sees the same fields as before.
 */
import { toPlainText } from "./parse-feed.ts";

export type ArticleAccess = "full" | "paywall" | "unavailable";

/** Tag on every note the automation writes. Tags round-trip through the vault front matter (`tags:`). */
export const AUTO_SAVED_TAG = "auto-saved";
/** Fallback access note when the fetch gave none. Same wording as the manual panel. */
export const DEFAULT_ACCESS_NOTE = "Full article not available. The link did not return a readable article.";

export type ArticleDocInput = {
  title: string;
  sourceName?: string;
  publishedAt?: string | null;
  url: string;
  summary: string;
  /** Article text from fetchArticle ("" when none). */
  article: string;
  /** fetchArticle's note when the full text was not readable ("" when it was). */
  accessNote: string;
  /** "full" = article text first; "brief" = summary first, then any article text. */
  scope: "full" | "brief";
  /** The user's own note or a model note written in the manual panel (heading "Note"). */
  note?: string;
  /** Model analysis written by the automation (heading "Model analysis"). */
  analysis?: string;
  /** Rank score at save time; added to the source line as "Score N.N". */
  score?: number | null;
};

export type ArticleDoc = { title: string; markdown: string; plain: string };

export function sourceLineOf(sourceName: string | undefined, publishedAt: string | null | undefined, score?: number | null): string {
  const scored = typeof score === "number" && Number.isFinite(score) ? `Score ${score.toFixed(1)}` : "";
  return [sourceName, publishedAt?.slice(0, 10), scored].filter(Boolean).join(" · ");
}

/** The note layout: `# title`, source · date, url, body, optional sections. Manual saves pass no score or analysis. */
export function composeArticle(input: ArticleDocInput): ArticleDoc {
  const title = toPlainText(input.title);
  const sourceLine = sourceLineOf(input.sourceName, input.publishedAt, input.score);
  const summary = toPlainText(input.summary);
  const full = (input.article ?? "").trim();
  const access = (input.accessNote ?? "").trim();
  const parts: string[] = [];
  if (access) parts.push(access);
  if (input.scope === "full") {
    if (full) parts.push(full);
    else if (summary) parts.push(summary);
  } else {
    if (summary) parts.push(summary);
    if (full && full !== summary) parts.push(full);
  }
  const body = parts.join("\n\n");
  const note = (input.note ?? "").trim();
  const analysis = (input.analysis ?? "").trim();
  const markdown =
    [`# ${title}`, "", sourceLine, "", input.url, "", body, note ? `\n## Note\n\n${note}` : "", analysis ? `\n## Model analysis\n\n${analysis}` : ""]
      .join("\n")
      .trim() + "\n";
  const plain =
    [title, sourceLine, input.url, "", body, note ? `\nNote\n\n${note}` : "", analysis ? `\nModel analysis\n\n${analysis}` : ""].join("\n").trim() + "\n";
  return { title, markdown, plain };
}

/** 2 full text, 1 partial (paywall cut it short), 0 none: only the stub with summary. */
export function accessQuality(access: ArticleAccess, article: string): 0 | 1 | 2 {
  if (access === "full" && article.trim()) return 2;
  return article.trim() ? 1 : 0;
}

/** Quality of a saved note body, read from the access note written at save time. */
export function noteQuality(body: string): 0 | 1 | 2 {
  if (/^Full article not available\./m.test(body)) return 0;
  if (/^Only part of this article could be read\./m.test(body)) return 1;
  return 2;
}

/** Compare URLs without fragment, trailing slash, `www.` or host case. */
export function urlKey(url: string): string {
  const raw = url.trim();
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${host}${parsed.port ? `:${parsed.port}` : ""}${pathname}${parsed.search}`;
  } catch {
    return raw.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

export type SavedLike = { id: string; url: string; tags: string[]; body: string };

export type SaveDecision = { action: "create" } | { action: "update"; id: string } | { action: "skip"; id: string; reason: "manual" | "same-or-better" };

/** Notes already saved for this URL (any source tag), newest first as stored. */
export function notesForUrl<T extends SavedLike>(notes: T[], url: string): T[] {
  const key = urlKey(url);
  if (!key) return [];
  return notes.filter((note) => note.url && urlKey(note.url) === key);
}

/**
 * One note per article URL. Create when none exists. Update only an auto-saved note whose stored text is
 * strictly worse than the new fetch (stub → partial or full). Notes saved by hand are never touched.
 */
export function saveDecision(notes: SavedLike[], url: string, newQuality: 0 | 1 | 2): SaveDecision {
  const existing = notesForUrl(notes, url);
  if (existing.length === 0) return { action: "create" };
  const auto = existing.find((note) => note.tags.includes(AUTO_SAVED_TAG));
  if (!auto || existing.some((note) => !note.tags.includes(AUTO_SAVED_TAG))) return { action: "skip", id: (auto ?? existing[0]!).id, reason: "manual" };
  if (newQuality > noteQuality(auto.body)) return { action: "update", id: auto.id };
  return { action: "skip", id: auto.id, reason: "same-or-better" };
}

/** Before fetching: is there any chance this URL needs work? (no note, or an auto-saved stub that could improve) */
export function mightImprove(notes: SavedLike[], url: string): boolean {
  const existing = notesForUrl(notes, url);
  if (existing.length === 0) return true;
  if (existing.some((note) => !note.tags.includes(AUTO_SAVED_TAG))) return false;
  return existing.some((note) => noteQuality(note.body) < 2);
}

/** The "Score N.N" written into the source line (third line of the note). null when the note has none. */
export function scoreOf(body: string): number | null {
  const head = body.split("\n").slice(0, 6);
  for (const line of head) {
    if (line.startsWith("#") || line.startsWith("http")) continue;
    const match = /(?:^|·\s*)Score (-?\d+(?:\.\d+)?)\s*$/.exec(line.trim());
    if (match) return Number(match[1]);
  }
  return null;
}

/** Text of a `## Heading` section (until the next `## ` heading), "" when absent. */
export function sectionOf(body: string, heading: string): string {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^## /.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

/** seenUrls entries the automation owns: "aa:" handled for good, "aa?:" stub saved, retried once. */
export const SEEN_DONE = "aa:";
export const SEEN_RETRY = "aa?:";
export const SEEN_LIMIT = 150;

export function seenState(seen: string[], url: string): "new" | "retry" | "done" {
  const key = urlKey(url);
  if (seen.includes(`${SEEN_DONE}${key}`)) return "done";
  if (seen.includes(`${SEEN_RETRY}${key}`)) return "retry";
  return "new";
}

/**
 * Record a URL. Other actions' entries (breaking news, hazards) stay first so their own front slices keep them;
 * the automation's entries go last, newest first, bounded to SEEN_LIMIT.
 */
export function markSeen(seen: string[], url: string, state: "retry" | "done"): string[] {
  const key = urlKey(url);
  const rest = seen.filter((item) => item !== `${SEEN_DONE}${key}` && item !== `${SEEN_RETRY}${key}`);
  const entry = `${state === "done" ? SEEN_DONE : SEEN_RETRY}${key}`;
  const mine = rest.filter((item) => item.startsWith(SEEN_DONE) || item.startsWith(SEEN_RETRY));
  const others = rest.filter((item) => !(item.startsWith(SEEN_DONE) || item.startsWith(SEEN_RETRY)));
  return [...others, entry, ...mine.slice(0, SEEN_LIMIT - 1)];
}
