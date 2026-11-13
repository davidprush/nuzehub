import type { BrainNote } from "@/lib/brain/types";

export type SearchHit = { note: BrainNote; score: number; why: string };

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1);
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = row[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? prev : Math.min(prev, row[j - 1] ?? 0, next) + 1;
      prev = next;
      row[j] = cost;
    }
  }
  return row[b.length] ?? 3;
}

/** Fuzzy match of one note against query words (title 6, body or tag 3, near-miss spelling 1 per word). */
export function fuzzyScore(note: BrainNote, words: string[]): { score: number; why: string } {
  const titleTokens = tokens(note.title);
  const bodyTokens = tokens(`${note.body} ${note.tags.join(" ")} ${note.sourceTag}`);
  let score = 0;
  const matched: string[] = [];
  for (const word of words) {
    if (note.title.toLowerCase().includes(word)) {
      score += 6;
      matched.push(word);
      continue;
    }
    if (note.body.toLowerCase().includes(word) || note.tags.some((tag) => tag.toLowerCase().includes(word))) {
      score += 3;
      matched.push(word);
      continue;
    }
    const near =
      titleTokens.some((token) => editDistance(token, word) <= 1) ||
      bodyTokens.some((token) => token.length > 3 && editDistance(token, word) <= 1);
    if (near) {
      score += 1;
      matched.push(`${word}~`);
    }
  }
  return { score, why: matched.join(", ") };
}

export function queryWords(query: string): string[] {
  return tokens(query);
}

export function fuzzySearch(notes: BrainNote[], query: string, includeArchives: boolean): SearchHit[] {
  const words = tokens(query);
  if (!words.length) return [];
  const hits: SearchHit[] = [];
  for (const note of notes) {
    if (!includeArchives && note.para === "archives") continue;
    const { score, why } = fuzzyScore(note, words);
    if (score > 0) hits.push({ note, score, why });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 30);
}

export function cosine(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < length; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    aa += av * av;
    bb += bv * bv;
  }
  if (!aa || !bb) return 0;
  return dot / (Math.sqrt(aa) * Math.sqrt(bb));
}
