/**
 * 1.2.7 item 5: small local models sometimes echo the brief instructions back ("Write ## Needs attention now, then
 * ...") and flatten their bullets into one paragraph with inline dashes. cleanBrief() strips the echoed instruction
 * sentences, turns the three section names into real `##` headings and splits inline dash runs into list lines.
 * It is pure and idempotent, so it runs both before a brief is saved and when an older saved brief is shown.
 */

export const BRIEF_SECTIONS = ["Needs attention now", "Worth watching", "What connects them"] as const;

/** Instruction sentences the brief prompts send (brief-context.ts, brief.tsx). Matched anywhere in a line. */
const ECHO_SENTENCES: RegExp[] = [
  /Write\s+(?:##\s*)?Needs attention now,?\s+then\s+(?:##\s*)?Worth watching,?\s+then\s+(?:##\s*)?What connects them\.?/gi,
  // 1.2.11 fix 1: the half-echo after a real heading ("## Needs attention now, then ## Worth watching, then ## What connects them.").
  /,?\s*then\s+(?:##\s*)?Worth watching,?\s+then\s+(?:##\s*)?What connects them\.?/gi,
  /,?\s*then\s+(?:##\s*)?(?:Worth watching|What connects them)\.?(?=\s*$)/gi,
  /Reply with tagged lines only[^\n]*/gi,
  /Order by the significance numbers\.?/gi,
  /Use the full article when it is included\.?/gi,
  /Do not recap each headline\.?/gi,
  /Write the full brief now\.?/gi,
  /Keep Needs attention now,\s*Worth watching,?\s*and What connects them\.?/gi,
  /Do not turn it into a headline list\.?/gi,
  /Do not emit a search fence\.?/gi,
  /Developments ordered by significance:[^.\n]*\.?/gi,
  /This is not a top-ten list\.?/gi,
  /Treat a repeated listing as one development\.?/gi,
  /Mention a hazard only if it is significant[^.\n]*\.?/gi,
  /Live search results\.\s*Keep each URL you use:?/gi,
  /Further live results:?/gi,
];

const SECTION_RE = new RegExp(
  `^\\s*(?:#{1,6}\\s*)?(?:\\*\\*|__)?\\s*(${BRIEF_SECTIONS.map((name) => name.replace(/ /g, "\\s+")).join("|")})\\s*(?:\\*\\*|__)?\\s*[:\\-\u2013\u2014]?\\s*(?:\\*\\*|__)?\\s*(.*)$`,
  "i",
);

const BULLET_SPLIT = /\s+[-\u2013\u2022]\s+(?=[A-Z0-9*_"'\u201c([])/;

function canonicalSection(found: string): string {
  const flat = found.replace(/\s+/g, " ").toLowerCase();
  return BRIEF_SECTIONS.find((name) => name.toLowerCase() === flat) ?? found;
}

function stripEcho(line: string): string {
  let out = line;
  for (const re of ECHO_SENTENCES) out = out.replace(re, "");
  return out.replace(/\s{2,}/g, " ").replace(/^\s*[#>*]+\s*$/, "").trimEnd();
}

/** Split "Lead: - One - Two - Three" (or "- One - Two") into a lead line plus list lines. */
function splitInlineList(line: string): string[] {
  const trimmed = line.trim();
  if (/^#{1,6}\s/.test(trimmed) || /^\|/.test(trimmed)) return [line];
  const startsBullet = /^[-*\u2022]\s+/.test(trimmed);
  const body = startsBullet ? trimmed.replace(/^[-*\u2022]\s+/, "") : trimmed;
  const parts = body.split(BULLET_SPLIT).map((part) => part.trim()).filter(Boolean);
  if (parts.length < (startsBullet ? 2 : 3)) return [line];
  // Never cut inside a markdown link or a parenthesis (source lines like "- [Title - Outlet](url)").
  const balanced = (part: string) => (part.match(/\[/g)?.length ?? 0) === (part.match(/\]/g)?.length ?? 0) && (part.match(/\(/g)?.length ?? 0) === (part.match(/\)/g)?.length ?? 0);
  if (!parts.every(balanced)) return [line];
  if (startsBullet) return parts.map((part) => `- ${part}`);
  const [lead, ...items] = parts;
  return [lead, "", ...items.map((part) => `- ${part}`)];
}

export function cleanBrief(text: string): string {
  if (!text) return "";
  const out: string[] = [];
  let inFence = false;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*```/.test(raw)) {
      inFence = !inFence;
      out.push(raw);
      continue;
    }
    if (inFence) {
      out.push(raw);
      continue;
    }
    const line = stripEcho(raw);
    if (!line.trim()) {
      out.push("");
      continue;
    }
    const section = SECTION_RE.exec(line);
    if (section) {
      out.push("", `## ${canonicalSection(section[1])}`, "");
      const rest = section[2].replace(/^(?:\*\*|__)\s*/, "").trim();
      if (rest) out.push(...splitInlineList(rest.startsWith("- ") ? rest : rest.includes(" - ") ? `- ${rest}` : rest));
      continue;
    }
    out.push(...splitInlineList(line));
  }
  // Blank line between a paragraph and a following list, then collapse runs of blank lines.
  const spaced: string[] = [];
  for (const line of out) {
    const prev = spaced[spaced.length - 1];
    if (/^\s*[-*]\s/.test(line) && prev !== undefined && prev.trim() && !/^\s*([-*]|\d+\.)\s/.test(prev) && !/^#{1,6}\s/.test(prev)) spaced.push("");
    spaced.push(line);
  }
  return spaced.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export interface BriefExcerpt {
  heading: string | null;
  items: string[];
  lead: string;
}

function plainInline(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Structured Sitrep excerpt: the first section heading, its list items (up to max) or its first paragraph. */
export function briefExcerpt(text: string, max = 3): BriefExcerpt {
  const lines = cleanBrief(text).split("\n");
  let heading: string | null = null;
  const items: string[] = [];
  const prose: string[] = [];
  for (const line of lines) {
    const h = /^#{1,6}\s+(.+)$/.exec(line);
    if (h) {
      if (items.length || prose.length) break;
      heading = plainInline(h[1]);
      continue;
    }
    const bullet = /^\s*(?:[-*\u2022]|\d+\.)\s+(.+)$/.exec(line);
    if (bullet) {
      if (items.length < max) items.push(plainInline(bullet[1]));
      continue;
    }
    if (line.trim() && !items.length) prose.push(plainInline(line));
  }
  return { heading, items, lead: prose.join(" ") };
}
