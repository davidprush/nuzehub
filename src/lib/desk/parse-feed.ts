import type { Story } from "@/lib/desk/types";

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  shy: "",
};

function decodeEntitiesOnce(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (_full, ent: string) => {
    if (ent[0] === "#") {
      const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return " ";
      return String.fromCodePoint(code);
    }
    return NAMED[ent.toLowerCase()] ?? " ";
  });
}

export function decodeEntities(input: string): string {
  let text = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  for (let i = 0; i < 2; i++) {
    const next = decodeEntitiesOnce(text);
    if (next === text) break;
    text = next;
  }
  return text.replace(/\s+/g, " ").trim();
}

/** Feed excerpts are often escaped HTML. Decode first, then drop the tags. */
export function toPlainText(input: string): string {
  let text = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  for (let i = 0; i < 3; i++) {
    const next = decodeEntitiesOnce(text);
    if (next === text) break;
    text = next;
  }
  text = text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote|section|article|ul|ol|figure|figcaption|table|header|footer)>/gi, " ")
    .replace(/<\/?[a-zA-Z!][^>]*>/g, "")
    .replace(/<\/?[a-zA-Z!][^>]*$/g, "");
  text = decodeEntitiesOnce(text);
  return text.replace(/\s+/g, " ").trim();
}

const STOP_HEADING =
  /^(?:related(?:\s+topics|\s+stories|\s+articles)?|more on this(?: story)?|more to explore|more from\b.*|the video playlist|top stories|elsewhere on the bbc|most (?:read|viewed|watched|popular)|recommended|you may also like|watch\/listen|bbc news services)$/i;

const CHROME_LINE =
  /^(?:share(?: this)?|follow|following|unfollow|sign in|log in|subscribe|register|menu|search|home|advertisement|sponsored|image source|image caption|published|updated|cookie settings|related topics|more on this story|read more|newsletter)$/i;

function stripTag(html: string, tag: string): string {
  const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
  let text = html;
  let prev = "";
  while (text !== prev) {
    prev = text;
    text = text.replace(re, " ");
  }
  return text;
}

function stripNoise(html: string): string {
  let text = html.replace(/<!--[\s\S]*?-->/g, " ");
  for (const tag of ["script", "style", "noscript", "svg", "iframe", "form", "nav", "footer", "aside", "button", "header"]) {
    text = stripTag(text, tag);
  }
  return text;
}

function balancedRegions(html: string, tag: string): string[] {
  const regions: string[] = [];
  const openRe = new RegExp(`<${tag}\\b[^>]*>`, "gi");
  const tokenRe = new RegExp(`<${tag}\\b[^>]*>|</${tag}>`, "gi");
  let start = openRe.exec(html);
  while (start) {
    tokenRe.lastIndex = start.index + start[0].length;
    let depth = 1;
    let end = -1;
    let next = tokenRe.exec(html);
    while (next) {
      depth += next[0].startsWith("</") ? -1 : 1;
      if (depth === 0) {
        end = next.index + next[0].length;
        break;
      }
      next = tokenRe.exec(html);
    }
    if (end > start.index) regions.push(html.slice(start.index, end));
    openRe.lastIndex = end > start.index ? end : start.index + start[0].length;
    start = openRe.exec(html);
  }
  return regions;
}

function metaContent(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = new RegExp(`<meta\\b[^>]*?(?:property|name|itemprop)\\s*=\\s*["']${escaped}["'][^>]*?content\\s*=\\s*["']([^"']*)["']`, "i");
  const flipped = new RegExp(`<meta\\b[^>]*?content\\s*=\\s*["']([^"']*)["'][^>]*?(?:property|name|itemprop)\\s*=\\s*["']${escaped}["']`, "i");
  return toPlainText(html.match(named)?.[1] ?? html.match(flipped)?.[1] ?? "");
}

function jsonNodes(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(jsonNodes);
  const record = value as Record<string, unknown>;
  const nested = record["@graph"];
  const here = record.headline || record.articleBody || record.datePublished ? [record] : [];
  return [...here, ...jsonNodes(nested)];
}

function personNames(value: unknown): string[] {
  if (!value) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(personNames);
  if (typeof value === "object" && value && "name" in value && typeof value.name === "string") return [value.name];
  return [];
}

function cleanName(value: string): string {
  const text = value.replace(/^by\s+/i, "").replace(/\s+/g, " ").trim();
  if (!text || /^https?:/i.test(text) || text.length > 160) return "";
  return text;
}

function cleanTitle(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/\s+[|\-–—]\s+(?:BBC News|BBC|The Guardian|Guardian|NPR|Reuters|AP News|Associated Press)$/i, "")
    .trim()
    .slice(0, 240);
}

function formatWhen(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return "";
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return text.slice(0, 40);
  return new Date(parsed).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function genericAuthor(name: string): boolean {
  return /staff reporter|staff writer|\bstaff\b|newsroom/i.test(name);
}

function articleMeta(html: string): { title: string; author: string; date: string; articleBody: string } {
  let title = "";
  let schemaAuthor = "";
  let date = "";
  let articleBody = "";
  const scripts = html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) ?? [];
  for (const script of scripts) {
    const raw = script.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "").trim();
    try {
      for (const node of jsonNodes(JSON.parse(raw))) {
        if (!title && typeof node.headline === "string") title = node.headline;
        if (!date && typeof node.datePublished === "string") date = node.datePublished;
        if (!schemaAuthor) schemaAuthor = personNames(node.author).map(cleanName).filter(Boolean).join(", ");
        if (!articleBody && typeof node.articleBody === "string" && node.articleBody.trim().length > articleBody.length) {
          articleBody = node.articleBody;
        }
      }
    } catch {
      /* the next script, or the page itself, can still supply the fields */
    }
  }
  const head = html.slice(0, 250_000);
  title ||= metaContent(head, "og:title") || metaContent(head, "twitter:title") || toPlainText(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const metaAuthor = cleanName(metaContent(head, "author") || metaContent(head, "article:author") || metaContent(head, "byl"));
  const author = schemaAuthor && !genericAuthor(schemaAuthor) ? schemaAuthor : metaAuthor || schemaAuthor;
  date ||= metaContent(head, "article:published_time") || metaContent(head, "pubdate") || metaContent(head, "date") || head.match(/<time\b[^>]*datetime=["']([^"']+)["']/i)?.[1] || "";
  return { title: cleanTitle(title), author: cleanName(author), date: formatWhen(date), articleBody: articleBody.trim() };
}

function mostlyLinks(inner: string, text: string): boolean {
  const anchors = [...inner.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((match) => toPlainText(match[1])).filter(Boolean);
  if (!anchors.length) return false;
  const linked = anchors.reduce((sum, item) => sum + item.length, 0);
  if (linked / text.length > 0.65 && text.length < 240) return true;
  return anchors.length === 1 && anchors[0] === text && text.length < 180 && !/[.!?]$/.test(text);
}

function keepParagraph(text: string): boolean {
  if (!text || CHROME_LINE.test(text)) return false;
  if (/^(?:copyright|all rights reserved)\b/i.test(text)) return false;
  if (text.length < 220 && /newsletter|delivered to your inbox|sign up for our/i.test(text)) return false;
  if (text.length >= 80) return true;
  return text.length >= 25 && text.split(/\s+/).length >= 6 && /[.!?]["”’)]?$/.test(text);
}

function paragraphsOf(region: string, title: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /<(p|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of region.matchAll(re)) {
    const tag = match[1].toLowerCase();
    const text = toPlainText(match[2]);
    if (!text) continue;
    if (tag.startsWith("h")) {
      if (STOP_HEADING.test(text)) break;
      continue;
    }
    if (tag === "li" && text.length < 80) continue;
    if (mostlyLinks(match[2], text) || !keepParagraph(text)) continue;
    if (title && text.toLowerCase() === title.toLowerCase()) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function bodyFromArticleText(articleBody: string, title: string): string[] {
  return articleBody
    .split(/\n{2,}|\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => keepParagraph(line) && line.toLowerCase() !== title.toLowerCase());
}

function extractArticle(html: string): { title: string; author: string; date: string; body: string } {
  const meta = articleMeta(html);
  const cleaned = stripNoise(html);
  const regions = [...balancedRegions(cleaned, "article"), ...balancedRegions(cleaned, "main")];
  let body: string[] = [];
  if (meta.articleBody.length >= 80) body = bodyFromArticleText(meta.articleBody, meta.title);
  if (body.join(" ").length < 80) {
    let best: string[] = [];
    for (const region of regions) {
      const found = paragraphsOf(region, meta.title);
      if (found.join(" ").length > best.join(" ").length) best = found;
    }
    if (best.join(" ").length >= 80) body = best;
    else if (!body.length) body = paragraphsOf(cleaned, meta.title);
  }
  return { title: meta.title, author: meta.author, date: meta.date, body: body.join("\n\n") };
}

function formatArticle(fields: { title: string; author: string; date: string; body: string }): string {
  const head = [
    fields.title ? `Title: ${fields.title}` : "",
    fields.date ? `Date: ${fields.date}` : "",
    fields.author ? `Author: ${fields.author}` : "",
  ].filter(Boolean);
  return [...head, fields.body.trim()].filter(Boolean).join("\n\n").trim();
}

/** Readable article text. Keeps the title, date, author, and body, and drops navigation and link lists. */
export function htmlToArticle(input: string): string {
  return formatArticle(extractArticle(input));
}

export type ArticleAccess = "full" | "paywall" | "unavailable";

const PAYWALL_TEXT =
  /subscribe to (?:continue|read|unlock|access)|for subscribers only|already a subscriber|sign in to (?:read|continue)|log in to (?:read|continue)|to continue reading|this (?:article|story) is (?:available|reserved) (?:only )?to subscribers|you(?:'|’)ve reached your (?:free )?(?:article|monthly) limit|register to continue reading|purchase (?:a |this )?subscription to (?:read|continue)|behind a paywall/i;

const PAYWALL_MARKUP = /(?:id|class)\s*=\s*["'][^"']*(?:paywall|subscriber-only|c-paywall|premium-gate)[^"']*["']/i;

function looksPaywalled(html: string, text: string): boolean {
  if (PAYWALL_TEXT.test(text)) return true;
  if (text.length >= 800) return false;
  return PAYWALL_MARKUP.test(html);
}

/** Pull readable article text and say when a paywall or a dead page blocked the rest. */
export function articleFromHtml(html: string, status: number): { text: string; access: ArticleAccess; note: string } {
  const fields = extractArticle(html);
  const text = formatArticle(fields).slice(0, 24000);
  const usable = fields.body.length >= 80 ? text : "";
  const denied = status === 401 || status === 402 || status === 403;
  if (denied || looksPaywalled(html, usable)) {
    return {
      text: usable,
      access: "paywall",
      note: usable
        ? "Only part of this article could be read. The rest is behind a paywall or blocked."
        : "Full article not available. The page is behind a paywall or could not be opened.",
    };
  }
  if (status >= 400 || !usable) {
    return {
      text: usable,
      access: "unavailable",
      note: "Full article not available. The link did not return a readable article.",
    };
  }
  return { text: usable, access: "full", note: "" };
}

function excerpt(input: string, max = 420): string {
  const text = toPlainText(input);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  const trimmed = (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[.,;:]+$/, "").trim();
  return `${trimmed}…`;
}

function tagText(block: string, name: string): string | null {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : null;
}

function linkFrom(block: string): string | null {
  const links = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)];
  let fallback: string | null = null;
  for (const link of links) {
    const attrs = link[1] ?? "";
    if (/rel=["'][^"']*enclosure/i.test(attrs)) continue;
    const href = attrs.match(/href=["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    if (/rel=["'][^"']*alternate/i.test(attrs) || !/rel=/i.test(attrs)) return decodeEntities(href);
    fallback ??= href;
  }
  if (fallback) return decodeEntities(fallback);
  const inner = tagText(block, "link");
  if (inner && /^https?:/i.test(decodeEntities(inner))) return decodeEntities(inner);
  return null;
}

function hashId(url: string): string {
  let h = 2166136261;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function toIso(raw: string | null): string | null {
  if (!raw) return null;
  const text = decodeEntities(raw);
  const t = Date.parse(text);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

export function parseFeed(xml: string, feedUrl: string): Story[] {
  const chunks = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  const stories: Story[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const title = toPlainText(tagText(chunk, "title") ?? "");
    const url = linkFrom(chunk);
    if (!title || !url || !/^https?:/i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const summaryRaw =
      tagText(chunk, "description") ?? tagText(chunk, "summary") ?? tagText(chunk, "content") ?? "";
    const published =
      toIso(tagText(chunk, "pubDate")) ??
      toIso(tagText(chunk, "published")) ??
      toIso(tagText(chunk, "updated")) ??
      toIso(tagText(chunk, "dc:date"));
    stories.push({
      id: hashId(url),
      title,
      url,
      feedUrl,
      summary: excerpt(summaryRaw),
      publishedAt: published,
    });
  }
  return stories;
}
