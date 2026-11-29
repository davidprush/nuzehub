import { test } from "node:test";
import assert from "node:assert/strict";
import { revealFilters, targetKey, type NewsFilters } from "./nav-intent.ts";
import { defaultBriefSections, applyBriefHomeOrder } from "./brief-order.ts";

const base: NewsFilters = { window: "3", topic: null, xOnly: false, minScore: 0 };
const WINDOWS = ["1", "3", "7", "all"];

test("targetKey", () => {
  assert.equal(targetKey({ view: "brief", section: "model" }), "brief:model");
  assert.equal(targetKey({ view: "news", storyId: "abc", url: "https://x" }), "news:abc");
  assert.equal(targetKey({ view: "markets", symbol: "AAPL" }), "markets:chart");
  assert.equal(targetKey({ view: "settings", section: "model" }), "settings:model");
  assert.equal(targetKey({ view: "transcripts", itemId: "youtube:vidDemo0001", anchor: "s0002" }), "transcripts:youtube:vidDemo0001:s0002");
  assert.equal(targetKey({ view: "transcripts", panel: "grab" }), "transcripts:panel:grab");
});

test("revealFilters: already visible -> no change", () => {
  assert.deepEqual(revealFilters(base, WINDOWS, () => true), { filters: base, changed: [] });
});

test("revealFilters: drops topic before widening the window", () => {
  const r = revealFilters({ ...base, topic: "Economy", minScore: 5 }, WINDOWS, (f) => f.topic === null);
  assert.deepEqual(r.filters, { ...base, topic: null, minScore: 5 });
  assert.deepEqual(r.changed, ["cleared the topic filter"]);
});

test("revealFilters: widens the window step by step", () => {
  const r = revealFilters({ ...base, minScore: 3 }, WINDOWS, (f) => f.minScore === 0 && (f.window === "7" || f.window === "all"));
  assert.deepEqual(r.filters, { ...base, window: "7" });
  assert.deepEqual(r.changed, ["removed the minimum score", "widened the time range to 7 days"]);
});

test("revealFilters: impossible -> null", () => {
  assert.deepEqual(revealFilters(base, WINDOWS, () => false), { filters: null, changed: [] });
});

test("brief order: sources, then the model brief, then From News", () => {
  const ids = defaultBriefSections(undefined);
  assert.deepEqual(ids.slice(0, 3), ["sources", "model", "news-clips"]);
  assert.ok(ids.indexOf("geo") > ids.indexOf("news-clips"));
  const moved = applyBriefHomeOrder(undefined, ["rail", "feeds", "geo"]);
  assert.deepEqual(moved.slice(0, 3), ["sources", "model", "news-clips"]);
  assert.deepEqual(moved.slice(-5), ["day", "watchlist", "feeds", "geo", "hazards"]);
  // An old saved order with the model after the clips is normalised.
  assert.deepEqual(applyBriefHomeOrder(["sources", "pinned", "news-clips", "market-clips", "model", "geo", "feeds", "day", "watchlist"], undefined).slice(0, 3), ["sources", "model", "news-clips"]);
});
