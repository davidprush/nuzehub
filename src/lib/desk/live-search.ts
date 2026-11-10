import { createServerFn } from "@tanstack/react-start";
import { assertHost } from "@/lib/host/api";
import { decodeEntities, toPlainText } from "@/lib/desk/parse-feed";

export type SearchHit = {
  title: string;
  url: string;
  source: string;
  snippet: string;
  publishedAt: string | null;
};

export function searchQueries(input: {
  topics: { name: string; weight: number }[];
  headlines: string[];
  symbols: string[];
  question?: string;
}): string[] {
  const queries: string[] = [];
  const asked = input.question?.trim();
  if (asked) queries.push(asked.slice(0, 180));
  const topics = [...input.topics].sort((a, b) => b.weight - a.weight);
  for (const topic of topics) {
    const name = topic.name.trim();
    if (name) queries.push(`${name} news`);
    if (queries.length >= 3) break;
  }
  for (const title of input.headlines) {
    const clean = title.trim();
    if (clean) queries.push(clean.slice(0, 140));
    if (queries.length >= 4) break;
  }
  for (const symbol of input.symbols) {
    if (queries.length >= 4) break;
    const clean = symbol.trim();
    if (clean) queries.push(`${clean} stock news`);
  }
  return [...new Set(queries.map((query) => query.replace(/\s+/g, " ").trim()))].filter((query) => query.length > 2).slice(0, 4);
}

export function searchRequest(text: string): string[] {
  const match = /```search\s*([\s\S]*?)```/i.exec(text);
  if (!match?.[1]) return [];
  return [
    ...new Set(
      match[1]
        .split(/\n+/)
        .map((line) => line.replace(/^[-*\d.)\s]+/, "").trim())
        .filter((line) => line.length > 2 && line.length < 180),
    ),
  ].slice(0, 3);
}

export function withoutSearchFence(text: string): string {
  return text.replace(/```search\s*[\s\S]*?```/gi, "").trim();
}

export function withSources(text: string, hits: SearchHit[]): string {
  const body = text.trim();
  if (hits.length === 0) return body;
  const missing = hits.filter((hit) => hit.url && !body.includes(hit.url));
  if (missing.length === 0) return body;
  const lines = missing.map((hit) => `- [${hit.title}](${hit.url})${hit.source ? ` — ${hit.source}` : ""}`);
  return `${body}\n\n## Sources\n${lines.join("\n")}`;
}

export function formatHits(hits: SearchHit[]): string {
  if (hits.length === 0) return "";
  return hits
    .map((hit, index) => {
      const when = hit.publishedAt ? ` (${hit.publishedAt})` : "";
      const source = hit.source ? `${hit.source}${when}` : when.trim();
      return `${index + 1}. ${hit.title}${source ? ` — ${source}` : ""}\n${hit.snippet}\n${hit.url}`;
    })
    .join("\n\n");
}

function itemFields(item: string): SearchHit | null {
  const title = decodeEntities(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const url = decodeEntities(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "");
  const source = decodeEntities(item.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? "");
  const publishedAt = decodeEntities(item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? "") || null;
  const description = toPlainText(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? "");
  if (!title || !url.startsWith("https://")) return null;
  if (!url.includes("/articles/")) return null;
  return {
    title: title.slice(0, 220),
    url,
    source: source.slice(0, 80),
    snippet: description.slice(0, 280),
    publishedAt,
  };
}

export function parseNewsRss(xml: string): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const item of xml.split("<item>").slice(1)) {
    const hit = itemFields(item.split("</item>")[0] ?? "");
    if (!hit) continue;
    hits.push(hit);
    if (hits.length >= 4) break;
  }
  return hits;
}

export const searchWeb = createServerFn({ method: "POST" })
  .validator((input: { queries?: string[] }) => {
    const queries = [
      ...new Set((input?.queries ?? []).map((query) => String(query ?? "").replace(/\s+/g, " ").trim().slice(0, 180))),
    ].filter((query) => query.length > 2);
    if (queries.length === 0) throw new Error("Missing search");
    return { queries: queries.slice(0, 4) };
  })
  .handler(async ({ data }) => {
    await assertHost();
    const hits: SearchHit[] = [];
    const seen = new Set<string>();
    let note: string | null = null;
    for (const query of data.queries) {
      try {
        const found = await newsSearch(query);
        for (const hit of found) {
          if (seen.has(hit.url)) continue;
          seen.add(hit.url);
          hits.push(hit);
          if (hits.length >= 10) return { hits, note };
        }
      } catch (error) {
        note = error instanceof Error ? error.message : "Live search failed.";
      }
    }
    if (hits.length === 0 && !note) note = "The live news index returned nothing for those queries.";
    return { hits, note: hits.length ? null : note };
  });

async function newsSearch(query: string): Promise<SearchHit[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: "application/rss+xml, application/xml, text/xml", "User-Agent": "NuzeHub/1.0" },
    });
    if (!res.ok) throw new Error(`Live search returned ${res.status}.`);
    const xml = (await res.text()).slice(0, 400_000);
    return parseNewsRss(xml);
  } finally {
    clearTimeout(timer);
  }
}
