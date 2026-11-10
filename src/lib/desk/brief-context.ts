import type { BriefCluster, RankedStory } from "@/lib/desk/rank";
import { fetchArticle } from "@/lib/desk/server-fns";

export type BriefArticle = { text: string; note: string };

function savedBody(text: string): string {
  const start = text.indexOf("Article:\n");
  if (start < 0) return "";
  const body = text
    .slice(start + "Article:\n".length)
    .replace(/\n+https?:\/\/\S+\s*$/, "")
    .trim();
  return body.length >= 80 ? body.slice(0, 6000) : "";
}

function savedNote(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => /paywall|not available|could not be read|could not be opened/i.test(line)) ?? "";
}

async function readArticle(url: string): Promise<BriefArticle> {
  try {
    const res = await fetchArticle({ data: { url } });
    const text = (res.text ?? "").trim().slice(0, 6000);
    const note = res.access === "full" ? "" : res.note || "Full article not available. The link did not return a readable article.";
    return { text, note };
  } catch (error) {
    return {
      text: "",
      note: error instanceof Error ? error.message : "Full article not available. The link could not be opened.",
    };
  }
}

/** One full article per development: a saved copy when the desk already has it, otherwise the link. */
export async function loadBriefArticles(
  clusters: BriefCluster[],
  clippings: { url: string; text: string }[],
): Promise<Map<string, BriefArticle>> {
  const articles = new Map<string, BriefArticle>();
  const missing: BriefCluster[] = [];
  for (const cluster of clusters) {
    const saved = [cluster.lead, ...cluster.also]
      .map((story) => ({
        story,
        text: clippings.find((item) => item.url === story.url)?.text ?? "",
      }))
      .find((item) => savedBody(item.text));
    if (saved) {
      const body = savedBody(saved.text);
      const readFrom = saved.story.url === cluster.lead.url ? body : `Read from ${saved.story.sourceName}:\n${body}`;
      articles.set(cluster.lead.url, { text: readFrom, note: savedNote(saved.text) });
    } else missing.push(cluster);
  }
  let cursor = 0;
  async function worker() {
    while (cursor < missing.length) {
      const cluster = missing[cursor];
      cursor += 1;
      if (!cluster) continue;
      articles.set(cluster.lead.url, await readArticle(cluster.lead.url));
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, missing.length) }, () => worker()));
  return articles;
}

function leadLine(story: RankedStory): string {
  const topics = story.hits.length ? ` Topics: ${story.hits.join(", ")}.` : "";
  return `${story.title} (${story.sourceName}).${topics} ${story.url}`;
}

export function formatBriefStories(clusters: BriefCluster[], articles: Map<string, BriefArticle>): string {
  if (clusters.length === 0) return "No stories are loaded.";
  const blocks = clusters.map((cluster, index) => {
    const article = articles.get(cluster.lead.url);
    const topic = cluster.topicWeight ? `Highest topic weight ${cluster.topicWeight}.` : "No topic match.";
    const outlets =
      cluster.outlets.length > 1
        ? `Listed by ${cluster.outlets.length} outlets: ${cluster.outlets.join(", ")}.`
        : `Listed by one outlet: ${cluster.outlets[0] || cluster.lead.sourceName}.`;
    const body = article?.text.trim()
      ? `Full article:\n${article.text.trim()}${article.note.trim() ? `\n${article.note.trim()}` : ""}`
      : `Full article not available. ${article?.note.trim() || "The link was not read."}\nExcerpt: ${cluster.lead.summary.slice(0, 500)}`;
    const also = cluster.also
      .map((story) => `- Also listed: ${leadLine(story)} ${story.summary.slice(0, 220)}`)
      .join("\n");
    return [`${index + 1}. Significance ${cluster.significance.toFixed(1)}. ${topic} ${outlets}`, `Lead: ${leadLine(cluster.lead)}`, body, also]
      .filter(Boolean)
      .join("\n");
  });
  return [
    "Developments ordered by significance: topic weight, then how many outlets listed the same story, then rank. This is not a top-ten list. Treat a repeated listing as one development.",
    ...blocks,
    "Write ## Needs attention now, then ## Worth watching, then ## What connects them. Order by the significance numbers. Use the full article when it is included. Do not recap each headline.",
  ].join("\n\n");
}
