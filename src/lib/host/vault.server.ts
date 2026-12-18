// NuzeHub on a Second Brain vault: notes live as Markdown files (NUZEHUB_VAULT), not inside data/instance.json.
// Only files NuzeHub can see are ever written, moved or trashed; secret notes (and, in cloud-ok mode, local
// notes) are invisible and untouched. Deleted notes go to <vault>/.brain/trash, never rm.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import path from "node:path";
import { envSetting } from "./env-file.ts";
import { expandHomePath } from "./expand-home.ts";
import type { BrainNote } from "@/lib/brain/types";
import type { Idea } from "@/lib/desk/types";
import { isAccessCode, vaultBlockedMessage } from "./vault-access.ts";
import { IDEAS_DIR, PARA_DIRS, fileNameFor, ideaFromMarkdown, isIdeaMeta, markdownFromIdea, markdownFromNote, noteFromMarkdown, paraFromRel, splitFront, visibleIn, type VaultMode } from "./vault-md.ts";

/** `files`/`hidden` are Brain notes; `ideaFiles`/`hiddenIdeas` are NuzeHub Ideas (`type: idea`). Each save only touches its own kind. */
export type VaultScan = {
  notes: BrainNote[];
  files: Map<string, string>;
  hidden: Set<string>;
  ideas: Idea[];
  ideaFiles: Map<string, string>;
  hiddenIdeas: Set<string>;
  taken: Set<string>;
  print: string;
  /** Folders (or files) macOS refused to open (EPERM / EACCES), as paths inside the notes folder. Empty on a healthy vault. */
  skipped: string[];
};

/** The notes folder is closed to this node program (macOS privacy: Removable Volumes / Full Disk Access). Its message says what to do. */
export class VaultAccessError extends Error {
  readonly vault: string;
  readonly node: string;
  constructor(vault: string, node = nodeBinary()) {
    super(vaultBlockedMessage(vault, node));
    this.name = "VaultAccessError";
    this.vault = vault;
    this.node = node;
  }
}

/** The node binary running NuzeHub, as macOS sees it (the real file, not the Homebrew symlink). */
export function nodeBinary(): string {
  try {
    return realpathSync(process.execPath);
  } catch {
    return process.execPath;
  }
}

function accessDenied(e: unknown): boolean {
  return isAccessCode((e as { code?: unknown } | null)?.code);
}

/** Is the folder there? A refusal (EPERM / EACCES) is its own answer; any other failure counts as missing, as before. */
function probe(full: string): "present" | "missing" | "denied" {
  if (existsSync(full)) return "present";
  try {
    statSync(full);
    return "present";
  } catch (e) {
    return accessDenied(e) ? "denied" : "missing";
  }
}

let announced = false;

export function vaultDir(): string | null {
  const raw = envSetting("NUZEHUB_VAULT");
  const dir = raw ? expandHomePath(raw) : raw; // B15: a leading "~" or "~/" is the running user's home
  const full = dir ? path.resolve(dir) : null;
  if (!announced) {
    announced = true;
    const mode = envSetting("NUZEHUB_VAULT_MODE") || "auto (cloud-ok while a cloud key is set)";
    console.log(full ? `[nuzehub] Brain notes and Ideas in the notes folder: ${full} (visibility: ${mode})` : "[nuzehub] Brain notes in data/instance.json (NUZEHUB_VAULT not set)");
  }
  return full;
}

/**
 * NUZEHUB_VAULT_MODE=all|cloud-ok (environment, .env.local or .env). Default: cloud-ok while any cloud model key is
 * configured, else all. Set `all` to keep local notes visible in NuzeHub even after a cloud key is added.
 */
export function vaultMode(cloudKeysPresent: boolean): VaultMode {
  const env = envSetting("NUZEHUB_VAULT_MODE");
  if (env === "all" || env === "cloud-ok") return env;
  return cloudKeysPresent ? "cloud-ok" : "all";
}

function walk(root: string, rel: string, out: string[], skipped: string[]): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch (e) {
    if (!accessDenied(e)) throw e;
    skipped.push(rel);
    return;
  }
  for (const ent of entries) {
    if (ent.name.startsWith(".")) continue;
    const child = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) walk(root, child, out, skipped);
    else if (ent.isFile() && ent.name.toLowerCase().endsWith(".md")) out.push(child);
  }
}

export function loadVault(dir: string, mode: VaultMode): VaultScan {
  if (!existsSync(dir)) throw new Error(`Notes folder ${dir} is not available (is NUZEHUB_VAULT correct, and is the folder mounted?).`);
  // A notes folder macOS will not list at all is reported clearly; any other failure here is ignored, as before.
  try {
    readdirSync(dir);
  } catch (e) {
    if (accessDenied(e)) throw new VaultAccessError(dir);
  }
  const rels: string[] = [];
  const skipped: string[] = [];
  let tops = 0;
  for (const top of Object.values(PARA_DIRS)) {
    const seen = probe(path.join(dir, top));
    if (seen === "missing") continue;
    tops += 1;
    if (seen === "denied") skipped.push(top);
    else walk(dir, top, rels, skipped);
  }
  // Every top-level folder refused: the whole notes folder is closed to this program, so say so instead of showing an empty vault.
  if (tops > 0 && Object.values(PARA_DIRS).filter((top) => skipped.includes(top)).length === tops) throw new VaultAccessError(dir);
  rels.sort();
  const notes: BrainNote[] = [];
  const files = new Map<string, string>();
  const hidden = new Set<string>();
  const ideas: Idea[] = [];
  const ideaFiles = new Map<string, string>();
  const hiddenIdeas = new Set<string>();
  const taken = new Set<string>();
  const hash = createHash("sha1");
  for (const rel of rels) {
    taken.add(rel.toLowerCase());
    const full = path.join(dir, rel);
    let text: string;
    let st: Stats;
    try {
      text = readFileSync(full, "utf8");
      st = statSync(full);
    } catch (e) {
      if (!accessDenied(e)) throw e;
      skipped.push(rel);
      continue;
    }
    const fallback = `v-${createHash("sha1").update(rel).digest("hex").slice(0, 16)}`;
    const { meta } = splitFront(text);
    const id = String(meta.id || fallback);
    if (isIdeaMeta(meta)) {
      if (!visibleIn(mode, meta, rel)) hiddenIdeas.add(id);
      else if (!ideaFiles.has(id)) {
        hash.update(`${rel}\0${st.size}\0${st.mtimeMs}\n`);
        ideas.push(ideaFromMarkdown(text, rel, fallback, st.mtime.toISOString()));
        ideaFiles.set(id, rel);
      }
      continue;
    }
    if (!visibleIn(mode, meta, rel)) {
      hidden.add(id);
      continue;
    }
    if (files.has(id)) continue; // duplicate id (copied file): first one wins, the copy stays read-only
    hash.update(`${rel}\0${st.size}\0${st.mtimeMs}\n`);
    notes.push(noteFromMarkdown(text, rel, fallback, st.mtime.toISOString()));
    files.set(id, rel);
  }
  ideas.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.title.localeCompare(b.title));
  // A skipped folder changes the fingerprint (so the desk notices when access comes back); a healthy vault's fingerprint is unchanged.
  if (skipped.length) hash.update(`skipped\0${[...skipped].sort().join("\0")}\n`);
  return { notes, files, hidden, ideas, ideaFiles, hiddenIdeas, taken, print: `${mode}:${hash.digest("hex")}`, skipped: [...skipped].sort() };
}

function sameNote(a: BrainNote, b: BrainNote): boolean {
  const strip = (n: BrainNote) => JSON.stringify({ ...n, embeddedHash: "", body: n.body.replace(/\s+$/, "") });
  return strip(a) === strip(b);
}

function atomicWrite(full: string, text: string): void {
  mkdirSync(path.dirname(full), { recursive: true });
  const tmp = `${full}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, full);
}

export type SaveReport = { written: number; created: number; moved: number; trashed: number; skippedHidden: number };

export function saveVault(dir: string, notes: BrainNote[], mode: VaultMode, now = new Date()): SaveReport {
  const cur = loadVault(dir, mode);
  const report: SaveReport = { written: 0, created: 0, moved: 0, trashed: 0, skippedHidden: 0 };
  const keep = new Set<string>();
  for (const note of notes) {
    if (cur.hidden.has(note.id)) {
      report.skippedHidden += 1;
      continue;
    }
    keep.add(note.id);
    const rel = cur.files.get(note.id);
    if (rel) {
      const full = path.join(dir, rel);
      const before = readFileSync(full, "utf8");
      const st = statSync(full);
      const fallback = `v-${createHash("sha1").update(rel).digest("hex").slice(0, 16)}`;
      if (sameNote(noteFromMarkdown(before, rel, fallback, st.mtime.toISOString()), note)) continue;
      const after = markdownFromNote(note, before);
      let target = rel;
      if (paraFromRel(rel) !== note.para) {
        const top = PARA_DIRS[note.para];
        target = `${top}/${fileNameFor(rel.split("/").pop()!.replace(/\.md$/i, ""), cur.taken, top)}`;
      }
      if (target !== rel) {
        atomicWrite(full, after);
        mkdirSync(path.dirname(path.join(dir, target)), { recursive: true });
        renameSync(full, path.join(dir, target));
        report.moved += 1;
      } else if (after !== before) {
        atomicWrite(full, after);
        report.written += 1;
      }
    } else {
      const top = PARA_DIRS[note.para] ?? PARA_DIRS.inbox;
      atomicWrite(path.join(dir, top, fileNameFor(note.title, cur.taken, top)), markdownFromNote(note));
      report.created += 1;
    }
  }
  for (const [id, rel] of cur.files) {
    if (keep.has(id)) continue;
    renameSync(path.join(dir, rel), trashPath(dir, rel, now));
    report.trashed += 1;
  }
  return report;
}

function sameIdea(a: Idea, b: Idea): boolean {
  const norm = (i: Idea) => JSON.stringify([i.id, i.kind, i.title, i.body.replace(/\s+$/, ""), i.rating, Boolean(i.saved), i.createdAt, i.sourceUrl ?? ""]);
  return norm(a) === norm(b);
}

export type IdeaReport = { written: number; created: number; trashed: number; skippedHidden: number };

/**
 * Write NuzeHub Ideas as vault notes: edit in place (wherever the file now lives), create new ones in
 * IDEAS_DIR, move removed ones to .brain/trash. Unchanged ideas are never rewritten; Brain notes are not touched.
 */
export function saveIdeas(dir: string, ideas: Idea[], mode: VaultMode, now = new Date()): IdeaReport {
  const cur = loadVault(dir, mode);
  const report: IdeaReport = { written: 0, created: 0, trashed: 0, skippedHidden: 0 };
  const keep = new Set<string>();
  for (const idea of ideas) {
    if (!idea || typeof idea.id !== "string" || !idea.id) continue;
    if (cur.hiddenIdeas.has(idea.id) || cur.hidden.has(idea.id) || cur.files.has(idea.id)) {
      report.skippedHidden += 1;
      continue;
    }
    keep.add(idea.id);
    const rel = cur.ideaFiles.get(idea.id);
    if (rel) {
      const full = path.join(dir, rel);
      const before = readFileSync(full, "utf8");
      const st = statSync(full);
      const fallback = `v-${createHash("sha1").update(rel).digest("hex").slice(0, 16)}`;
      if (sameIdea(ideaFromMarkdown(before, rel, fallback, st.mtime.toISOString()), idea)) continue;
      const after = markdownFromIdea(idea, before);
      if (after !== before) {
        atomicWrite(full, after);
        report.written += 1;
      }
    } else {
      atomicWrite(path.join(dir, IDEAS_DIR, fileNameFor(idea.title, cur.taken, IDEAS_DIR)), markdownFromIdea(idea));
      report.created += 1;
    }
  }
  for (const [id, rel] of cur.ideaFiles) {
    if (keep.has(id)) continue;
    renameSync(path.join(dir, rel), trashPath(dir, rel, now));
    report.trashed += 1;
  }
  return report;
}

function trashPath(dir: string, rel: string, now: Date): string {
  const trash = path.join(dir, ".brain", "trash");
  mkdirSync(trash, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  return path.join(trash, `${stamp} ${rel.replace(/\//g, " - ")}`);
}
