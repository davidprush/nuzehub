import type { NewsVote, Prefs, Story } from "@/lib/desk/types";

export type RankedStory = Story & { score: number; hits: string[]; sourceName: string; taste: number };

export type NewsWindow = "1" | "3" | "7" | "all";

const STOP = new Set([
  "about",
  "after",
  "again",
  "also",
  "amid",
  "and",
  "are",
  "been",
  "before",
  "being",
  "but",
  "can",
  "could",
  "did",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "her",
  "his",
  "how",
  "into",
  "its",
  "just",
  "more",
  "most",
  "new",
  "not",
  "now",
  "off",
  "one",
  "our",
  "out",
  "over",
  "said",
  "say",
  "says",
  "she",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "they",
  "this",
  "was",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function blobOf(story: Story): string {
  return `${story.title} ${story.summary}`.toLowerCase();
}

function tokensOf(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z][a-z0-9'+-]{3,}/g) ?? [];
  return [...new Set(words.filter((word) => !STOP.has(word)))];
}

function tasteMaps(votes: NewsVote[]) {
  const liked = new Map<string, number>();
  const disliked = new Map<string, number>();
  for (const vote of votes) {
    const bag = vote.vote === 1 ? liked : disliked;
    for (const token of tokensOf(`${vote.title} ${vote.summary}`)) bag.set(token, (bag.get(token) ?? 0) + 1);
  }
  return { liked, disliked };
}

function tasteFor(tokens: string[], vote: NewsVote | undefined, liked: Map<string, number>, disliked: Map<string, number>): number {
  if (!tokens.length || (liked.size === 0 && disliked.size === 0)) return 0;
  const own = vote ? new Set(tokensOf(`${vote.title} ${vote.summary}`)) : new Set<string>();
  let up = 0;
  let down = 0;
  let hit = 0;
  for (const token of tokens) {
    let like = liked.get(token) ?? 0;
    let dislike = disliked.get(token) ?? 0;
    if (own.has(token) && vote) {
      if (vote.vote === 1) like = Math.max(0, like - 1);
      else dislike = Math.max(0, dislike - 1);
    }
    if (!like && !dislike) continue;
    hit += 1;
    up += like;
    down += dislike;
  }
  if (!hit) return 0;
  return Math.max(-6, Math.min(6, ((up - down) / hit) * 2.5));
}

export function rankStories(stories: Story[], prefs: Prefs, window: NewsWindow, now = Date.now(), votes: NewsVote[] = []): RankedStory[] {
  const blocks = prefs.blockKeywords.map((k) => k.toLowerCase()).filter(Boolean);
  const concerns = prefs.concerns.map((k) => k.toLowerCase()).filter(Boolean);
  const hosts = prefs.blockedHosts.map((h) => h.toLowerCase().replace(/^www\./, "")).filter(Boolean);
  const names = new Map(prefs.sources.map((s) => [s.url, s.name]));
  const maxAge = window === "all" ? Infinity : Number(window) * 864e5;
  const byUrl = new Map(votes.map((vote) => [vote.url, vote]));
  const { liked, disliked } = tasteMaps(votes);

  const ranked: RankedStory[] = [];
  for (const story of stories) {
    const host = hostOf(story.url);
    if (hosts.some((b) => host === b || host.endsWith(`.${b}`))) continue;
    const blob = blobOf(story);
    if (blocks.some((k) => blob.includes(k))) continue;
    if (concerns.some((k) => blob.includes(k))) continue;
    if (story.publishedAt && maxAge < Infinity) {
      const t = Date.parse(story.publishedAt);
      if (Number.isFinite(t) && now - t > maxAge) continue;
    }
    if (!story.publishedAt && window === "1") continue;

    let score = 1;
    const hits: string[] = [];
    for (const topic of prefs.topics) {
      const words = topic.name.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
      if (words.length === 0) continue;
      const matched = words.filter((w) => blob.includes(w));
      if (matched.length === words.length || matched.length >= 1) {
        score += Math.min(10, Math.max(1, topic.weight)) * (matched.length / words.length);
        hits.push(topic.name);
      }
    }
    for (const keyword of prefs.boostKeywords) {
      const k = keyword.toLowerCase();
      if (k && blob.includes(k)) {
        score += 2;
        hits.push(keyword);
      }
    }
    if (story.publishedAt) {
      const age = now - Date.parse(story.publishedAt);
      if (Number.isFinite(age) && age < 12 * 36e5) score += 0.6;
    }
    const taste = tasteFor(tokensOf(`${story.title} ${story.summary}`), byUrl.get(story.url), liked, disliked);
    score += taste;
    ranked.push({
      ...story,
      score,
      taste,
      hits: [...new Set(hits)],
      sourceName: names.get(story.feedUrl) ?? hostOf(story.feedUrl),
    });
  }

  ranked.sort((a, b) => b.score - a.score || String(b.publishedAt).localeCompare(String(a.publishedAt)));
  return ranked;
}

export function matchNote(story: RankedStory): string {
  const taste =
    story.taste > 0.4 ? " Similar to stories you liked." : story.taste < -0.4 ? " Similar to stories you disliked." : "";
  if (story.hits.length === 0) {
    return `On your source list, with no topic match yet.${taste}`;
  }
  return `On-device match: ${story.hits.join(", ")}.${taste}`;
}

const GEO_TERMS = [
  "war",
  "wars",
  "sanction",
  "sanctions",
  "nato",
  "election",
  "elections",
  "diplomat",
  "diplomacy",
  "border",
  "missile",
  "missiles",
  "ceasefire",
  "treaty",
  "invasion",
  "ukraine",
  "gaza",
  "taiwan",
  "nuclear",
  "military",
  "conflict",
  "summit",
  "troops",
  "embargo",
  "coup",
  "airstrike",
  "airstrikes",
];

export function geopoliticalStories(stories: RankedStory[]): RankedStory[] {
  return stories.filter((story) => {
    const blob = `${story.title} ${story.summary}`;
    return GEO_TERMS.some((term) => new RegExp(`\\b${term}\\b`, "i").test(blob));
  });
}

const GENERIC_TITLE = new Set([
  "government",
  "president",
  "election",
  "elections",
  "military",
  "minister",
  "officials",
  "countries",
  "national",
  "international",
  "security",
  "economic",
  "economy",
  "markets",
  "company",
  "companies",
  "report",
  "reports",
  "people",
  "against",
  "between",
  "during",
  "billion",
  "million",
]);

export type BriefCluster = {
  significance: number;
  topicWeight: number;
  outlets: string[];
  lead: RankedStory;
  also: RankedStory[];
};

function titleTokens(title: string): string[] {
  return tokensOf(title).filter((word) => word.length >= 4 && !GENERIC_TITLE.has(word));
}

function sameListing(left: string[], right: string[]): boolean {
  if (!left.length || !right.length) return false;
  const bag = new Set(right);
  const shared = left.filter((token) => bag.has(token));
  if (shared.length >= 2) return true;
  return shared.length === 1 && shared[0]!.length >= 8;
}

function weightFor(story: RankedStory, prefs: Prefs): number {
  let best = 0;
  for (const name of story.hits) {
    const topic = prefs.topics.find((item) => item.name === name);
    if (topic) best = Math.max(best, topic.weight);
  }
  return best;
}

/** Group the same listing across outlets, then order by topic weight, repetition, and rank. */
export function briefClusters(stories: RankedStory[], prefs: Prefs, limit = 8): BriefCluster[] {
  const clusters: { lead: RankedStory; also: RankedStory[]; tokens: string[] }[] = [];
  for (const story of stories) {
    const tokens = titleTokens(story.title);
    const cluster = clusters.find((item) => sameListing(item.tokens, tokens));
    if (!cluster) clusters.push({ lead: story, also: [], tokens });
    else if (cluster.also.length < 4) cluster.also.push(story);
  }
  const scored: BriefCluster[] = clusters.map((cluster) => {
    const members = [cluster.lead, ...cluster.also];
    const topicWeight = Math.max(...members.map((story) => weightFor(story, prefs)));
    const outlets = [...new Set(members.map((story) => story.sourceName).filter(Boolean))];
    const significance = (topicWeight || 0.4) * 4 + Math.min(outlets.length, 5) * 3 + cluster.lead.score;
    return { significance, topicWeight, outlets, lead: cluster.lead, also: cluster.also };
  });
  scored.sort((a, b) => b.significance - a.significance || b.lead.score - a.lead.score);
  const picked: BriefCluster[] = [];
  const deferred: BriefCluster[] = [];
  const counts = new Map<string, number>();
  for (const cluster of scored) {
    const source = cluster.lead.sourceName || cluster.lead.feedUrl;
    const count = counts.get(source) ?? 0;
    if (count >= 2) {
      deferred.push(cluster);
      continue;
    }
    picked.push(cluster);
    counts.set(source, count + 1);
    if (picked.length >= limit) return picked;
  }
  for (const cluster of deferred) {
    if (picked.length >= limit) break;
    picked.push(cluster);
  }
  picked.sort((a, b) => b.significance - a.significance || b.lead.score - a.lead.score);
  return picked;
}