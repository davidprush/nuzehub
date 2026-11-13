/**
 * Brain Library "Search and filters": pure so it runs under `node --test`.
 * Text search reuses the fuzzy matcher from the Search pane; filters narrow by tag, created date,
 * stored score (the "Score N.N" line auto-saved articles carry) and the auto-saved tag.
 */
import { fuzzyScore, queryWords } from "./search.ts";
import { AUTO_SAVED_TAG, scoreOf } from "../desk/article-save.ts";
import type { BrainNote, ParaFolder } from "./types.ts";

export type LibraryFilter = {
  query: string;
  /** Show notes carrying any of these tags. Empty = no tag filter. */
  tags: string[];
  /** Created on or after / on or before, local dates "YYYY-MM-DD". Empty = open. */
  from: string;
  to: string;
  /** Minimum stored score. Notes without a score are not affected. null = off. */
  minScore: number | null;
  autoOnly: boolean;
  allFolders: boolean;
};

export const EMPTY_FILTER: LibraryFilter = { query: "", tags: [], from: "", to: "", minScore: null, autoOnly: false, allFolders: false };

export type LibraryHit = { note: BrainNote; score: number | null; why: string };

export function filterActive(filter: LibraryFilter): boolean {
  return Boolean(filter.query.trim() || filter.tags.length || filter.from || filter.to || filter.minScore !== null || filter.autoOnly || filter.allFolders);
}

function localDayStart(day: string): number {
  const t = new Date(`${day}T00:00:00`).getTime();
  return Number.isNaN(t) ? NaN : t;
}

/** Notes in scope (folder or all), narrowed by every filter; fuzzy-ranked when there is a query, else in stored order. */
export function filterLibrary(notes: BrainNote[], folder: ParaFolder, filter: LibraryFilter): LibraryHit[] {
  const words = queryWords(filter.query);
  const from = filter.from ? localDayStart(filter.from) : NaN;
  const to = filter.to ? localDayStart(filter.to) + 86_400_000 : NaN;
  const wanted = filter.tags.map((tag) => tag.toLowerCase());
  const hits: (LibraryHit & { rank: number; index: number })[] = [];
  notes.forEach((note, index) => {
    if (!filter.allFolders && note.para !== folder) return;
    if (filter.autoOnly && !note.tags.includes(AUTO_SAVED_TAG)) return;
    if (wanted.length && !note.tags.some((tag) => wanted.includes(tag.toLowerCase()))) return;
    if (!Number.isNaN(from) || !Number.isNaN(to)) {
      const created = new Date(note.createdAt).getTime();
      if (Number.isNaN(created)) return;
      if (!Number.isNaN(from) && created < from) return;
      if (!Number.isNaN(to) && created >= to) return;
    }
    const score = scoreOf(note.body);
    if (filter.minScore !== null && score !== null && score < filter.minScore) return;
    let rank = 0;
    let why = "";
    if (words.length) {
      const match = fuzzyScore(note, words);
      if (match.score <= 0) return;
      rank = match.score;
      why = match.why;
    }
    hits.push({ note, score, why, rank, index });
  });
  if (words.length) hits.sort((a, b) => b.rank - a.rank || a.index - b.index);
  return hits.map(({ note, score, why }) => ({ note, score, why }));
}

/** Tags present in the notes, most used first, for the filter chips. */
export function tagsIn(notes: BrainNote[], limit = 40): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const note of notes) for (const tag of note.tags) if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}
