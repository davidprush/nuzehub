import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_FILTER, filterActive, filterLibrary, tagsIn } from "./library-filter.ts";
import { fuzzySearch } from "./search.ts";
import type { BrainNote, ParaFolder } from "./types.ts";

let n = 0;
function note(title: string, para: ParaFolder, created: string, tags: string[] = [], body = ""): BrainNote {
  n += 1;
  return {
    id: `n${n}`,
    title,
    body,
    para,
    tags,
    sourceKind: "markdown",
    sourceTag: "article",
    url: "",
    attachmentId: null,
    attachmentMime: "",
    createdAt: created,
    updatedAt: created,
    summary: "",
    takeaway: "",
    actions: [],
    embeddedHash: "",
  };
}

const notes = [
  note("Fed holds rates", "resources", "2026-11-12T15:00:00", ["Economy", "auto-saved"], "# Fed holds rates\n\nWire · 2026-11-12 · Score 14.2\n\nhttps://x/1\n\nBody"),
  note("Chip export rules", "resources", "2026-11-10T15:00:00", ["Security", "auto-saved"], "# Chip export rules\n\nWire · 2026-11-10 · Score 9.5\n\nhttps://x/2\n\nBody"),
  note("Reading list", "resources", "2026-11-01T15:00:00", ["Economy"], "Books about rates"),
  note("Plan the trip", "projects", "2026-11-11T15:00:00", ["Travel"], "Flights"),
  note("Old project", "archives", "2026-10-01T15:00:00", ["Economy"], "Done"),
];

test("library filter: folder scope, and All folders", () => {
  assert.deepEqual(filterLibrary(notes, "resources", EMPTY_FILTER).map((h) => h.note.title), ["Fed holds rates", "Chip export rules", "Reading list"]);
  assert.equal(filterLibrary(notes, "resources", { ...EMPTY_FILTER, allFolders: true }).length, 5);
  assert.equal(filterActive(EMPTY_FILTER), false);
  assert.equal(filterActive({ ...EMPTY_FILTER, autoOnly: true }), true);
});

test("library filter: text search reuses the fuzzy matcher, ranked, including archives when All folders", () => {
  const hits = filterLibrary(notes, "resources", { ...EMPTY_FILTER, query: "rates" });
  assert.deepEqual(hits.map((h) => h.note.title), ["Fed holds rates", "Reading list"]);
  assert.equal(hits[0]!.why, "rates");
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, query: "raets" }).length, 0);
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, query: "rate" }).map((h) => h.note.title), ["Fed holds rates", "Reading list"]);
  assert.deepEqual(filterLibrary(notes, "inbox", { ...EMPTY_FILTER, query: "done", allFolders: true }).map((h) => h.note.title), ["Old project"]);
  // The Search pane's own function is unchanged.
  assert.deepEqual(fuzzySearch(notes, "rates", false).map((h) => h.note.title), ["Fed holds rates", "Reading list"]);
});

test("library filter: tags, dates, stored score and auto-saved only", () => {
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, tags: ["security"] }).map((h) => h.note.title), ["Chip export rules"]);
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, tags: ["Security", "Economy"] }).length, 3);
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, from: "2026-11-10", to: "2026-11-11" }).map((h) => h.note.title), ["Chip export rules"]);
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, from: "2026-11-12" }).map((h) => h.note.title), ["Fed holds rates"]);
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, to: "2026-11-01" }).map((h) => h.note.title), ["Reading list"]);
  // Score only narrows notes that carry one; notes without a score stay.
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, minScore: 12 }).map((h) => h.note.title), ["Fed holds rates", "Reading list"]);
  assert.equal(filterLibrary(notes, "resources", EMPTY_FILTER)[1]!.score, 9.5);
  assert.deepEqual(filterLibrary(notes, "resources", { ...EMPTY_FILTER, autoOnly: true, minScore: 10 }).map((h) => h.note.title), ["Fed holds rates"]);
});

test("library filter: tag chips list the tags present, most used first", () => {
  assert.deepEqual(tagsIn(notes).slice(0, 2), [
    { tag: "Economy", count: 3 },
    { tag: "auto-saved", count: 2 },
  ]);
});
