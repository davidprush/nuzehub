import { test } from "node:test";
import assert from "node:assert/strict";
import { briefClusters, canonicalUrl, dedupeStories, rankStories, rankStoriesWithStats, sameStory } from "./rank.ts";
import type { Prefs, Story } from "./types.ts";

// Synthetic stories only (1.2.7 items 7 and 8).
const NOW = Date.parse("2026-12-03T17:00:00Z");
const iso = (hoursAgo: number) => new Date(NOW - hoursAgo * 36e5).toISOString();
const story = (id: string, title: string, url: string, feedUrl: string, hoursAgo = 1, summary = ""): Story => ({ id, title, url, feedUrl, summary, publishedAt: iso(hoursAgo) });

const prefs = {
  topics: [{ name: "Nvidia", weight: 6 }],
  boostKeywords: [],
  blockKeywords: ["celebrity"],
  concerns: [],
  blockedHosts: ["blocked.example"],
  sources: [
    { url: "https://feeds.example/guardian", name: "Guardian" },
    { url: "https://feeds.example/reuters", name: "Reuters" },
    { url: "https://feeds.example/ap", name: "AP" },
  ],
} as unknown as Prefs;

const guardian = story("g1", "Nvidia forecasts record revenue as demand for AI chips surges", "https://www.theguardian.example/business/2026/dec/03/nvidia-record-revenue", "https://feeds.example/guardian", 2);
const reuters = story("r1", "Nvidia forecasts record revenue as AI chip demand surges", "https://www.reuters.example/technology/nvidia-forecast-2026-12-03/", "https://feeds.example/reuters", 1);

test("item 8: the same Nvidia story from Guardian and Reuters is one story", () => {
  assert.equal(sameStory(guardian, reuters), true);
  const ranked = rankStories([guardian, reuters], prefs, "7", NOW);
  assert.equal(ranked.length, 1);
  assert.deepEqual(ranked[0]!.alsoFrom?.length, 1);
  assert.ok(["Guardian", "Reuters"].includes(ranked[0]!.sourceName));
});

test("item 8: the same link with tracking, www, amp or a trailing slash is one story", () => {
  assert.equal(canonicalUrl("https://www.example.org/a/b/?utm_source=x&id=7#top"), canonicalUrl("http://example.org/a/b?id=7"));
  assert.equal(canonicalUrl("https://amp.example.org/news/x/amp"), "example.org/news/x");
  const a = story("a", "Port strike ends", "https://www.example.org/port?utm_medium=rss", "https://feeds.example/ap");
  const b = story("b", "Dockworkers return after deal", "https://example.org/port/", "https://feeds.example/reuters");
  assert.equal(dedupeStories([a, b]).length, 1);
});

test("item 8: different stories stay apart (different places, different events, far apart in time)", () => {
  const ru = story("x1", "Russia and Ukraine: talks resume on energy corridor", "https://a.example/1", "https://feeds.example/ap");
  const ir = story("x2", "Russia and Iran: talks resume on energy corridor", "https://b.example/2", "https://feeds.example/reuters");
  assert.equal(sameStory(ru, ir), false);
  const n1 = story("n1", "Nvidia shares fall after export curbs", "https://a.example/3", "https://feeds.example/ap");
  const n2 = story("n2", "Nvidia opens a new research centre in Taipei", "https://b.example/4", "https://feeds.example/reuters");
  assert.equal(sameStory(n1, n2), false);
  const old = { ...reuters, id: "r0", url: "https://www.reuters.example/old", publishedAt: iso(24 * 5) };
  assert.equal(sameStory(guardian, old), false);
  assert.equal(dedupeStories([ru, ir, n1, n2]).length, 4);
});

test("item 8: the brief still counts every outlet that carried a merged story", () => {
  const ap = story("a1", "Nvidia forecasts record revenue as AI chip demand surges", "https://apnews.example/nvidia", "https://feeds.example/ap", 1.5);
  const ranked = rankStories([guardian, reuters, ap], prefs, "7", NOW);
  assert.equal(ranked.length, 1);
  const [cluster] = briefClusters(ranked, prefs);
  assert.equal(cluster!.outlets.length, 3);
});

test("item 7: one source of truth: shown = fetched - older - filtered - duplicates", () => {
  const list = [
    guardian,
    reuters,
    story("o1", "Storm season outlook revised", "https://c.example/old", "https://feeds.example/ap", 24 * 9),
    story("f1", "Celebrity wedding photos", "https://c.example/celeb", "https://feeds.example/ap"),
    story("f2", "Rail link opens", "https://blocked.example/rail", "https://feeds.example/ap"),
    story("k1", "Central bank holds rates steady", "https://c.example/bank", "https://feeds.example/ap"),
  ];
  const { ranked, stats } = rankStoriesWithStats(list, prefs, "7", NOW);
  assert.deepEqual(stats, { fetched: 6, shown: 2, older: 1, filtered: 2, duplicates: 1 });
  assert.equal(ranked.length, stats.shown);
  assert.equal(stats.fetched - stats.older - stats.filtered - stats.duplicates, stats.shown);
  assert.equal(rankStories(list, prefs, "7", NOW).length, stats.shown);
});
