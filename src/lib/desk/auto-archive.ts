/**
 * "Auto-save top stories": save every loaded story at or above a News rank score to Brain.
 * The run is written against small callbacks (fetch, model, Brain capture / update) so it can be tested
 * without a browser; automate.tsx wires them to fetchArticle, askTask and useBrain.
 */
import {
  AUTO_SAVED_TAG,
  DEFAULT_ACCESS_NOTE,
  accessQuality,
  composeArticle,
  markSeen,
  mightImprove,
  saveDecision,
  sectionOf,
  seenState,
  type ArticleAccess,
  type SavedLike,
} from "./article-save.ts";
import { toPlainText } from "./parse-feed.ts";
import type { ParaFolder } from "@/lib/brain/types";

export type ArchiveStory = { title: string; url: string; summary: string; publishedAt?: string | null; sourceName: string; score: number; hits: string[] };

export type ArchiveOptions = { minScore: number; para: ParaFolder; analyzeMissing: boolean; maxAnalyses: number; maxSaves: number };

export type ArchiveDeps = {
  notes: () => SavedLike[];
  fetchArticle: (url: string) => Promise<{ text: string; access: ArticleAccess; note: string }>;
  analyze: (material: string) => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  capture: (input: { title: string; body: string; url: string; sourceKind: "markdown"; sourceTag: string; para: ParaFolder; tags: string[] }) => Promise<string>;
  update: (id: string, patch: { title: string; body: string; tags: string[] }) => void;
};

export type ArchiveReport = {
  candidates: number;
  saved: number;
  stubbed: number;
  upgraded: number;
  skipped: number;
  failed: number;
  /** Model calls made (the per-run cap counts these) and analyses that came back and were saved. */
  analyses: number;
  analysesWritten: number;
  capped: number;
  titles: string[];
  seen: string[];
};

/** Material for the model: title and summary only (the full text is what is missing). */
export function analysisMaterial(story: ArchiveStory): string {
  return `Title: ${toPlainText(story.title)}\nSource: ${story.sourceName}\nSummary: ${toPlainText(story.summary) || "(none)"}\nURL: ${story.url}`;
}

export async function runAutoArchive(stories: ArchiveStory[], options: ArchiveOptions, seenIn: string[], deps: ArchiveDeps): Promise<ArchiveReport> {
  let seen = [...seenIn];
  const report: ArchiveReport = { candidates: 0, saved: 0, stubbed: 0, upgraded: 0, skipped: 0, failed: 0, analyses: 0, analysesWritten: 0, capped: 0, titles: [], seen };
  const byUrl = new Set<string>();
  const over = stories.filter((story) => story.url && story.score >= options.minScore).sort((a, b) => b.score - a.score);
  let fetched = 0;
  for (const story of over) {
    if (byUrl.has(story.url)) continue;
    byUrl.add(story.url);
    report.candidates += 1;
    const state = seenState(seen, story.url);
    if (state === "done" || !mightImprove(deps.notes(), story.url)) {
      report.skipped += 1;
      if (state !== "done") seen = markSeen(seen, story.url, "done");
      continue;
    }
    if (fetched >= options.maxSaves) {
      report.capped += 1;
      continue;
    }
    fetched += 1;
    let res: { text: string; access: ArticleAccess; note: string };
    try {
      res = await deps.fetchArticle(story.url);
    } catch (error) {
      res = { text: "", access: "unavailable", note: error instanceof Error && error.message ? error.message : "Full article not available. The link could not be opened." };
    }
    const article = (res.text ?? "").trim();
    const quality = accessQuality(res.access, article);
    const accessNote = quality === 2 ? "" : (res.note || DEFAULT_ACCESS_NOTE).trim();
    const decision = saveDecision(deps.notes(), story.url, quality);
    if (decision.action === "skip") {
      report.skipped += 1;
      seen = markSeen(seen, story.url, quality === 2 || state === "retry" ? "done" : "retry");
      continue;
    }
    let analysis = "";
    const previous = decision.action === "update" ? deps.notes().find((note) => note.id === decision.id) : undefined;
    if (previous) analysis = sectionOf(previous.body, "Model analysis");
    if (quality < 2 && !analysis && options.analyzeMissing && report.analyses < options.maxAnalyses) {
      report.analyses += 1;
      try {
        const result = await deps.analyze(analysisMaterial(story));
        if (result.ok) analysis = result.text.trim();
        if (analysis) report.analysesWritten += 1;
      } catch {
        /* the note is saved without an analysis */
      }
    }
    const doc = composeArticle({ ...story, article, accessNote, scope: "full", analysis, score: story.score });
    const tags = [...new Set([...(previous?.tags ?? []), ...story.hits, AUTO_SAVED_TAG])];
    try {
      if (decision.action === "update") {
        deps.update(decision.id, { title: doc.title, body: doc.markdown, tags });
        report.upgraded += 1;
      } else {
        await deps.capture({ title: doc.title, body: doc.markdown, url: story.url, sourceKind: "markdown", sourceTag: "article", para: options.para, tags });
        if (quality === 2) report.saved += 1;
        else report.stubbed += 1;
      }
      report.titles.push(doc.title);
      seen = markSeen(seen, story.url, quality === 2 || state === "retry" ? "done" : "retry");
    } catch {
      report.failed += 1;
    }
  }
  report.seen = seen;
  return report;
}

export function describeArchive(report: ArchiveReport, minScore: number): string {
  if (report.candidates === 0) return `Auto-save: no loaded story scored ${minScore} or more.`;
  const parts = [
    report.saved ? `${report.saved} saved with full text` : "",
    report.stubbed ? `${report.stubbed} saved as summary only (full text unavailable)` : "",
    report.upgraded ? `${report.upgraded} updated with better text` : "",
    report.skipped ? `${report.skipped} already in Brain or handled` : "",
    report.capped ? `${report.capped} left for the next run (per-run limit)` : "",
    report.failed ? `${report.failed} could not be saved` : "",
    report.analyses
      ? report.analysesWritten === report.analyses
        ? `${report.analyses} model ${report.analyses === 1 ? "analysis" : "analyses"} added`
        : `model analysis added to ${report.analysesWritten} of ${report.analyses} (the model did not answer for the rest)`
      : "",
  ].filter(Boolean);
  return `Auto-save: ${parts.join(", ") || "nothing to do"}.`;
}
