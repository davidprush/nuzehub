/**
 * Load a read-only Transcripts snapshot from fixtures or by scanning vault notes.
 *
 * Server and test only: this module reads the disk with node:fs. Client code
 * imports the shape and pure helpers from ./snapshot-core.ts instead.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { noteToItem } from "./notes.ts";
import { EMPTY_SNAPSHOT, snapshotFromNotes, type Snapshot } from "./snapshot-core.ts";
import type { TranscriptItem } from "./types.ts";

export { EMPTY_SNAPSHOT, defaultSettings, emptySnapshot, snapshotFromNotes } from "./snapshot-core.ts";
export type { Snapshot } from "./snapshot-core.ts";

function walk(root: string, rel = ""): string[] {
  const dir = rel ? join(root, rel) : root;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const child = rel ? `${rel}/${name}` : name;
    const full = join(root, child);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) out.push(...walk(root, child));
    else if (name.endsWith(".md")) out.push(child);
  }
  return out;
}

export function loadNotesFromVault(dir: string): TranscriptItem[] {
  return walk(dir)
    .map((rel) => {
      try {
        return noteToItem(readFileSync(join(dir, rel), "utf8"), rel.replace(/\\/g, "/"));
      } catch {
        return null;
      }
    })
    .filter((item): item is TranscriptItem => Boolean(item));
}

export function loadFixtureSnapshot(dir: string): Snapshot {
  const tryNotes = (folder: string): TranscriptItem[] => {
    try {
      return loadNotesFromVault(folder);
    } catch {
      return [];
    }
  };
  let items = tryNotes(join(dir, "notes"));
  if (!items.length) items = tryNotes(dir);
  let extra: Partial<Snapshot> = {};
  try {
    extra = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8")) as Partial<Snapshot>;
  } catch {
    /* optional sidecar */
  }
  if (!items.length && !extra.items?.length) return { ...EMPTY_SNAPSHOT, message: "No fixture notes found." };
  return snapshotFromNotes(extra.items?.length ? extra.items : items, extra);
}
