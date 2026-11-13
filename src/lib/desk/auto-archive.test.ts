import { test } from "node:test";
import assert from "node:assert/strict";
import { describeArchive, runAutoArchive, type ArchiveDeps, type ArchiveStory } from "./auto-archive.ts";
import { AUTO_SAVED_TAG, scoreOf, type SavedLike } from "./article-save.ts";

const s = (n: number, score: number): ArchiveStory => ({ title: `Story ${n}`, url: `https://news.example/${n}`, summary: `Summary ${n}`, publishedAt: "2026-11-13T08:00:00Z", sourceName: "Wire", score, hits: ["Economy"] });

function harness(pages: Record<string, { text: string; access: "full" | "paywall" | "unavailable"; note: string }>, model: "ok" | "fail" | "throw" = "ok") {
  const notes: (SavedLike & { para?: string; sourceTag?: string })[] = [];
  const calls = { fetch: 0, analyze: 0, capture: 0, update: 0 };
  const deps: ArchiveDeps = {
    notes: () => notes,
    fetchArticle: async (url) => {
      calls.fetch += 1;
      const page = pages[url];
      if (!page) throw new Error("Full article not available. The link could not be opened.");
      return page;
    },
    analyze: async () => {
      calls.analyze += 1;
      if (model === "throw") throw new Error("model down");
      return model === "ok" ? { ok: true, text: "Model says." } : { ok: false, error: "no model" };
    },
    capture: async (input) => {
      calls.capture += 1;
      const id = `n${notes.length + 1}`;
      notes.unshift({ id, url: input.url, tags: input.tags, body: input.body, para: input.para, sourceTag: input.sourceTag });
      return id;
    },
    update: (id, patch) => {
      calls.update += 1;
      const note = notes.find((item) => item.id === id)!;
      Object.assign(note, patch);
    },
  };
  return { notes, calls, deps };
}

const opts = { minScore: 12, para: "resources" as const, analyzeMissing: false, maxAnalyses: 3, maxSaves: 10 };

test("auto-archive: saves stories over the threshold, full text and stubs, tagged and scored", async () => {
  const h = harness({ "https://news.example/1": { text: "Full body.", access: "full", note: "" } });
  const report = await runAutoArchive([s(1, 14.2), s(2, 12), s(3, 11.9)], opts, [], h.deps);
  assert.equal(report.candidates, 2);
  assert.equal(report.saved, 1);
  assert.equal(report.stubbed, 1);
  assert.equal(h.notes.length, 2);
  for (const note of h.notes) {
    assert.ok(note.tags.includes(AUTO_SAVED_TAG));
    assert.equal(note.para, "resources");
    assert.equal(note.sourceTag, "article");
  }
  const stub = h.notes.find((n) => n.url.endsWith("/2"))!;
  assert.match(stub.body, /Full article not available/);
  assert.match(stub.body, /Summary 2/);
  assert.equal(scoreOf(stub.body), 12);
  assert.match(describeArchive(report, 12), /1 saved with full text, 1 saved as summary only/);
});

test("auto-archive: a second run creates nothing and rewrites nothing; a stub is retried once, then left alone", async () => {
  const h = harness({ "https://news.example/1": { text: "Full body.", access: "full", note: "" } });
  const first = await runAutoArchive([s(1, 14), s(2, 13)], opts, [], h.deps);
  const before = JSON.stringify(h.notes);
  const second = await runAutoArchive([s(1, 14), s(2, 13)], opts, first.seen, h.deps);
  assert.equal(h.calls.capture, 2);
  assert.equal(h.calls.update, 0);
  assert.equal(h.calls.fetch, 3, "only the stub is fetched again");
  assert.equal(second.skipped, 2);
  const third = await runAutoArchive([s(1, 14), s(2, 13)], opts, second.seen, h.deps);
  assert.equal(h.calls.fetch, 3, "no more fetches after the retry");
  assert.equal(third.skipped, 2);
  assert.equal(JSON.stringify(h.notes), before);
});

test("auto-archive: a stub is upgraded in place when the full text becomes readable, keeping its analysis", async () => {
  const pages: Record<string, { text: string; access: "full" | "paywall" | "unavailable"; note: string }> = {};
  const h = harness(pages);
  const first = await runAutoArchive([s(5, 20)], { ...opts, analyzeMissing: true }, [], h.deps);
  assert.equal(first.analyses, 1);
  assert.equal(first.analysesWritten, 1);
  assert.match(describeArchive(first, 12), /1 model analysis added/);
  assert.match(h.notes[0]!.body, /## Model analysis\n\nModel says\./);
  pages["https://news.example/5"] = { text: "Now readable.", access: "full", note: "" };
  const second = await runAutoArchive([s(5, 20)], { ...opts, analyzeMissing: true }, first.seen, h.deps);
  assert.equal(second.upgraded, 1);
  assert.equal(h.notes.length, 1);
  assert.equal(h.calls.analyze, 1);
  assert.match(h.notes[0]!.body, /Now readable\./);
  assert.doesNotMatch(h.notes[0]!.body, /Full article not available/);
  assert.match(h.notes[0]!.body, /## Model analysis\n\nModel says\./);
});

test("auto-archive: notes saved by hand are never touched; per-run page and model caps hold; model failures do not block", async () => {
  const h = harness({}, "throw");
  h.notes.push({ id: "manual", url: "https://news.example/1", tags: ["Economy"], body: "Full article not available.\n" });
  const stories = [s(1, 30), ...Array.from({ length: 6 }, (_, i) => s(i + 10, 20 - i))];
  const report = await runAutoArchive(stories, { ...opts, analyzeMissing: true, maxAnalyses: 2, maxSaves: 3 }, [], h.deps);
  assert.equal(h.calls.fetch, 3);
  assert.equal(report.stubbed, 3);
  assert.equal(report.capped, 3);
  assert.equal(report.analyses, 2);
  assert.equal(h.calls.analyze, 2);
  assert.equal(report.analysesWritten, 0);
  assert.match(describeArchive(report, 12), /model analysis added to 0 of 2 \(the model did not answer for the rest\)/);
  assert.equal(h.notes.find((n) => n.id === "manual")!.body, "Full article not available.\n");
  assert.equal(report.skipped, 1);
});

test("auto-archive: a URL handled before (deleted by the user later) is not saved again", async () => {
  const h = harness({ "https://news.example/1": { text: "Body.", access: "full", note: "" } });
  const first = await runAutoArchive([s(1, 14)], opts, [], h.deps);
  h.notes.length = 0;
  const second = await runAutoArchive([s(1, 14)], opts, first.seen, h.deps);
  assert.equal(second.skipped, 1);
  assert.equal(h.notes.length, 0);
  assert.equal(describeArchive(await runAutoArchive([s(9, 3)], opts, [], h.deps), 12), "Auto-save: no loaded story scored 12 or more.");
});
