import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_SAVED_TAG,
  accessQuality,
  composeArticle,
  markSeen,
  mightImprove,
  noteQuality,
  saveDecision,
  scoreOf,
  sectionOf,
  seenState,
  urlKey,
} from "./article-save.ts";
import { toPlainText } from "./parse-feed.ts";
import { markdownFromNote, noteFromMarkdown } from "../host/vault-md.ts";
import type { BrainNote } from "../brain/types.ts";

const story = {
  title: "Fed &amp; markets <b>hold</b>",
  sourceName: "Wire",
  publishedAt: "2026-11-12T09:30:00Z",
  url: "https://example.com/fed",
  summary: "<p>The central bank held rates.</p>",
};

// The manual panel's compose() before the refactor, kept verbatim as the reference layout.
function legacyCompose(scope: "full" | "brief", article: string, articleNote: string, note: string) {
  const title = toPlainText(story.title);
  const sourceLine = [story.sourceName, story.publishedAt?.slice(0, 10)].filter(Boolean).join(" · ");
  const summary = toPlainText(story.summary);
  const full = (article ?? "").trim();
  const access = articleNote.trim();
  const parts: string[] = [];
  if (access) parts.push(access);
  if (scope === "full") {
    if (full) parts.push(full);
    else if (summary) parts.push(summary);
  } else {
    if (summary) parts.push(summary);
    if (full && full !== summary) parts.push(full);
  }
  const body = parts.join("\n\n");
  const markdown = [`# ${title}`, "", sourceLine, "", story.url, "", body, note ? `\n## Note\n\n${note}` : ""].filter((line) => line !== undefined).join("\n").trim() + "\n";
  const plain = [title, sourceLine, story.url, "", body, note ? `\nNote\n\n${note}` : ""].join("\n").trim() + "\n";
  return { title, markdown, plain };
}

test("article-save: manual layout is byte-identical to the pre-refactor compose", () => {
  for (const scope of ["full", "brief"] as const) {
    for (const [article, accessNote] of [
      ["Paragraph one.\n\nParagraph two.", ""],
      ["", "Full article not available. The page is behind a paywall or could not be opened."],
      ["Partial text.", "Only part of this article could be read. The rest is behind a paywall or blocked."],
    ]) {
      for (const note of ["", "My note"]) {
        const got = composeArticle({ ...story, article: article!, accessNote: accessNote!, scope, note });
        assert.deepEqual(got, legacyCompose(scope, article!, accessNote!, note));
      }
    }
  }
});

test("article-save: full text compose with score", () => {
  const doc = composeArticle({ ...story, article: "Body text here.", accessNote: "", scope: "full", score: 14.237 });
  assert.equal(doc.title, "Fed & markets hold");
  assert.equal(doc.markdown, "# Fed & markets hold\n\nWire · 2026-11-12 · Score 14.2\n\nhttps://example.com/fed\n\nBody text here.\n");
  assert.equal(scoreOf(doc.markdown), 14.2);
  assert.equal(noteQuality(doc.markdown), 2);
});

test("article-save: paywall and unavailable stubs keep title, date, source, summary, url and the access note", () => {
  const paywall = composeArticle({
    ...story,
    article: "",
    accessNote: "Full article not available. The page is behind a paywall or could not be opened.",
    scope: "full",
    score: 12,
    analysis: "Why it matters.",
  });
  assert.match(paywall.markdown, /^# Fed & markets hold\n\nWire · 2026-11-12 · Score 12\.0\n\nhttps:\/\/example\.com\/fed\n\nFull article not available\. The page is behind a paywall/);
  assert.match(paywall.markdown, /The central bank held rates\./);
  assert.match(paywall.markdown, /\n## Model analysis\n\nWhy it matters\.\n$/);
  assert.equal(sectionOf(paywall.markdown, "Model analysis"), "Why it matters.");
  assert.equal(noteQuality(paywall.markdown), 0);

  const unavailable = composeArticle({ ...story, article: "", accessNote: "Full article not available. The link could not be opened.", scope: "full" });
  assert.match(unavailable.markdown, /Full article not available\. The link could not be opened\.\n\nThe central bank held rates\.\n$/);
  assert.equal(scoreOf(unavailable.markdown), null);
  assert.equal(noteQuality(unavailable.markdown), 0);

  const partial = composeArticle({ ...story, article: "Some.", accessNote: "Only part of this article could be read. The rest is behind a paywall or blocked.", scope: "full" });
  assert.equal(noteQuality(partial.markdown), 1);
  assert.equal(accessQuality("paywall", "Some."), 1);
  assert.equal(accessQuality("full", "All."), 2);
  assert.equal(accessQuality("unavailable", ""), 0);
  assert.equal(accessQuality("full", "  "), 0);
});

test("article-save: dedup decision is create | update | skip, by URL across source tags", () => {
  const stub = { id: "a", url: "https://www.Example.com/fed/#top", tags: ["Economy", AUTO_SAVED_TAG], body: "x\n\nFull article not available. Paywall.\n" };
  const manual = { id: "m", url: "https://example.com/other", tags: ["Economy"], body: "Full article not available.\n" };
  const fullAuto = { id: "f", url: "https://example.com/full", tags: [AUTO_SAVED_TAG], body: "Article body\n" };
  const notes = [stub, manual, fullAuto];
  assert.deepEqual(saveDecision(notes, "https://example.com/new", 0), { action: "create" });
  assert.deepEqual(saveDecision(notes, "https://example.com/fed", 2), { action: "update", id: "a" });
  assert.deepEqual(saveDecision(notes, "https://example.com/fed", 1), { action: "update", id: "a" });
  assert.deepEqual(saveDecision(notes, "https://example.com/fed", 0), { action: "skip", id: "a", reason: "same-or-better" });
  assert.deepEqual(saveDecision(notes, "https://example.com/other", 2), { action: "skip", id: "m", reason: "manual" });
  assert.deepEqual(saveDecision(notes, "https://example.com/full", 2), { action: "skip", id: "f", reason: "same-or-better" });
  assert.equal(mightImprove(notes, "https://example.com/new"), true);
  assert.equal(mightImprove(notes, "https://example.com/fed"), true);
  assert.equal(mightImprove(notes, "https://example.com/other"), false);
  assert.equal(mightImprove(notes, "https://example.com/full"), false);
  assert.equal(urlKey("https://WWW.example.com/a/?q=1#x"), "https://example.com/a?q=1");
});

test("article-save: seenUrls bookkeeping is bounded and keeps other actions' entries first", () => {
  let seen = ["https://other.example/breaking", "quake:1"];
  assert.equal(seenState(seen, "https://example.com/a"), "new");
  seen = markSeen(seen, "https://example.com/a", "retry");
  assert.equal(seenState(seen, "https://example.com/a"), "retry");
  seen = markSeen(seen, "https://example.com/a", "done");
  assert.equal(seenState(seen, "https://example.com/a/"), "done");
  assert.deepEqual(seen.slice(0, 2), ["https://other.example/breaking", "quake:1"]);
  for (let i = 0; i < 400; i += 1) seen = markSeen(seen, `https://example.com/n${i}`, "done");
  assert.equal(seen.length, 2 + 150);
  assert.equal(seen[2], "aa:https://example.com/n399");
});

test("article-save: score and the auto-saved tag round-trip through the vault Markdown", () => {
  const doc = composeArticle({ ...story, article: "", accessNote: "Full article not available. The link could not be opened.", scope: "full", score: 13.4 });
  const note: BrainNote = {
    id: "n1",
    title: doc.title,
    body: doc.markdown,
    para: "resources",
    tags: ["Economy", AUTO_SAVED_TAG],
    sourceKind: "markdown",
    sourceTag: "article",
    url: story.url,
    attachmentId: null,
    attachmentMime: "",
    createdAt: "2026-11-13T10:00:00.000Z",
    updatedAt: "2026-11-13T10:00:00.000Z",
    summary: "",
    takeaway: "",
    actions: [],
    embeddedHash: "",
  };
  const file = markdownFromNote(note);
  const back = noteFromMarkdown(file, "30 Resources/Fed.md", "fallback");
  assert.deepEqual(back.tags, ["Economy", AUTO_SAVED_TAG]);
  assert.equal(back.para, "resources");
  assert.equal(back.url, story.url);
  assert.equal(back.sourceTag, "article");
  assert.equal(scoreOf(back.body), 13.4);
  assert.equal(noteQuality(back.body), 0);
  assert.equal(markdownFromNote(back, file), file, "re-rendering an unchanged note gives the same file");
});
