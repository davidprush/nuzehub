import type { BrainNote } from "@/lib/brain/types";

const LINK = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;

export function noteTitle(body: string, fallback = "Untitled"): string {
  const line = body
    .split("\n")
    .map((item) => item.trim())
    .find((item) => item && !item.startsWith("[["));
  if (!line) return fallback;
  return line.replace(/^#+\s*/, "").slice(0, 80);
}

export function outgoingTitles(body: string): string[] {
  const titles: string[] = [];
  for (const match of body.matchAll(LINK)) {
    const title = match[1]?.trim();
    if (title && !titles.some((item) => item.toLowerCase() === title.toLowerCase())) titles.push(title);
  }
  return titles;
}

export function findNoteByTitle(notes: BrainNote[], title: string): BrainNote | undefined {
  const key = title.trim().toLowerCase();
  return notes.find((note) => note.title.trim().toLowerCase() === key);
}

export function backlinks(notes: BrainNote[], note: BrainNote): BrainNote[] {
  const key = note.title.trim().toLowerCase();
  if (!key) return [];
  return notes.filter((other) => other.id !== note.id && outgoingTitles(other.body).some((title) => title.toLowerCase() === key));
}

export function linkedNotes(notes: BrainNote[], note: BrainNote): BrainNote[] {
  return outgoingTitles(note.body)
    .map((title) => findNoteByTitle(notes, title))
    .filter((item): item is BrainNote => Boolean(item));
}

export function contentHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return String(hash);
}
