import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PREFS, WAPO_FEED, WAPO_RETIRED_FEED, withCatalogSources } from "./defaults.ts";
import { feedChipTitle, feedErrorNames } from "./feed-errors.ts";

test("1.2.11 fix 12: no default feed uses the dead Washington Post arcio endpoint", () => {
  assert.ok(!DEFAULT_PREFS.sources.some((source) => source.url === WAPO_RETIRED_FEED));
  assert.equal(DEFAULT_PREFS.sources.find((source) => source.id === "washington-post")?.url, WAPO_FEED);
});

test("1.2.11 fix 12: saved prefs with the arcio URL are repaired on load", () => {
  const saved = DEFAULT_PREFS.sources.map((source) => (source.id === "washington-post" ? { ...source, url: WAPO_RETIRED_FEED } : source));
  const merged = withCatalogSources(saved, undefined, 2);
  assert.equal(merged.sources.find((source) => source.id === "washington-post")?.url, WAPO_FEED);
  assert.equal(merged.sources.length, saved.length);
});

test("1.2.11 fix 12: failed feeds are named, not just counted", () => {
  const errors = [{ url: WAPO_FEED, message: "timeout" }, { url: "https://www.example.test/rss", message: "404" }];
  assert.deepEqual(feedErrorNames(errors, DEFAULT_PREFS.sources), ["The Washington Post", "example.test"]);
  assert.equal(feedChipTitle([], DEFAULT_PREFS.sources), "All feeds answered");
  assert.match(feedChipTitle(errors, DEFAULT_PREFS.sources), /^Did not load: The Washington Post, example.test$/);
});
