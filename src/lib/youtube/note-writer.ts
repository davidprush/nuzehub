/**
 * Modular Plan Stage B5: the file side of NuzeHub's native transcript notes, a faithful port of Second Brain 1.6.8
 * brainlib/youtube/notes.py Writer (paths, collisions, keep-what-David-added, write-only-when-changed, channel notes).
 *
 * Layout (resolveNotesLayout):
 *   NUZEHUB_VAULT set   -> Second Brain's exact vault layout under that vault:
 *                          30 Resources/YouTube/<Channel>/<Title>.md, .../<Channel>/<Channel>.md (written once),
 *                          30 Resources/YouTube/One-Off/<Channel>/[Playlist-<Title>/]<Title>.md
 *   otherwise           -> the same layout without the vault root, under <dataDir>/youtube/transcripts/ (default
 *                          data/youtube/transcripts/<Channel>/<Title>.md)
 * Collisions (notes.py): a title taken by another video in the same folder becomes <Title>-<published>, then
 * <Title>-<video_id>; a channel / playlist folder taken by another id gets -<channel_id> / -<playlist_id>, kept in the state
 * store's folders table so names never move. A note keeps its path, id (ULID) and created for ever.
 *
 * Kept on rewrite (notes.py rules): every front-matter key that is not one of MANAGED (summary, rating, privacy: cloud-ok ...),
 * extra tags (lower-cased, after youtube / transcript), privacy, and a "## Summary" section. Stage B9 (David's choice, one step
 * more careful than Second Brain): every other "## " section David adds to the body is kept too, verbatim and in its place
 * before or after "## Transcript"; only the "## Transcript" lines (and the generated title / watch line) are rewritten.
 * Rewriting identical content does not touch the file (not even updated).
 *
 * Writes are atomic: the note is written to a hidden temp file in the same folder, fsynced and renamed over the note, so a
 * crash or kill mid-write leaves the old note (or none), never half of one. A stale temp from such a crash is removed by the
 * next write of that note.
 *
 * Shadow only (Stage B5): nothing in NuzeHub imports this module yet. MIT, David P. Rush <davidprush@gmail.com>
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { channelNoteText, customSectionsOf, isOneOff, renderNote, safeName, splitFrontMatter, summaryOf, universalNewlines, type CustomSections, type Meta, type NoteSegment, type NoteVideo } from "./note-format.ts";

export type NotesPrefs = { root: string; one_off_folder: string; group_playlists: boolean; channel_notes: boolean };
/** Second Brain 1.6.8 settings.py defaults for [notes]. */
export const SB_NOTES_DEFAULTS: NotesPrefs = { root: "30 Resources/YouTube", one_off_folder: "One-Off", group_playlists: true, channel_notes: true };

export type NotesLayout = { mode: "vault" | "data"; base: string; prefs: NotesPrefs };

export class NotesLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotesLayoutError";
  }
}

function checkInside(key: string, v: string, mustStartResources: boolean): void {
  if (v.startsWith("/") || v.startsWith("~") || v.split("/").includes("..") || v.includes("\\")) throw new NotesLayoutError("notes." + key + " must be a folder inside the vault (got " + JSON.stringify(v) + ")");
  if (mustStartResources && !v.startsWith("30 Resources/")) throw new NotesLayoutError("notes.root must stay under 30 Resources/ (PARA: reference material)");
}

/** Where notes go: Second Brain's vault layout when NUZEHUB_VAULT is set, else <dataDir>/youtube/transcripts/. */
export function resolveNotesLayout(opts: { env?: Record<string, string | undefined>; dataDir?: string; prefs?: Partial<NotesPrefs> } = {}): NotesLayout {
  const env = opts.env ?? (process.env as Record<string, string | undefined>);
  const vault = (env.NUZEHUB_VAULT ?? "").trim();
  const prefs: NotesPrefs = { ...SB_NOTES_DEFAULTS, ...(opts.prefs ?? {}) };
  if (vault) {
    if (!isAbsolute(vault)) throw new NotesLayoutError("NUZEHUB_VAULT must be an absolute path");
    checkInside("root", prefs.root, true);
    checkInside("one_off_folder", prefs.one_off_folder, false);
    if (!prefs.root || !prefs.one_off_folder) throw new NotesLayoutError("notes.root and notes.one_off_folder must be set");
    return { mode: "vault", base: resolve(vault), prefs };
  }
  const p: NotesPrefs = { ...prefs, root: "" };
  checkInside("one_off_folder", p.one_off_folder, false);
  return { mode: "data", base: join(opts.dataDir ?? "data", "youtube", "transcripts"), prefs: p };
}

/** What the writer needs from the state store (YoutubeStateStore has all of it). */
export type NoteStateLike = {
  folder(scope: string, key: string, want: string, alt: string): string;
  playlistTitle(playlistId: string): string;
  segments(videoId: string): NoteSegment[];
};

export type WriteResult = { rel: string; ulid: string; changed: boolean; hash: string };

/** Second Brain vault.new_id(): ULID, 48-bit ms time + 80 random bits, Crockford base32. */
export function newUlid(now: number = Date.now()): string {
  const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let n = (BigInt(Math.trunc(now)) << 80n) | BigInt("0x" + randomBytes(10).toString("hex"));
  const out: string[] = [];
  for (let i = 0; i < 26; i++) {
    out.push(CROCK[Number(n & 31n)]);
    n >>= 5n;
  }
  return out.reverse().join("");
}

export function noteHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

const joinRel = (...parts: string[]): string => parts.filter((p) => p !== "").join("/");

export type WriterOptions = {
  layout: NotesLayout;
  store: NoteStateLike;
  /** now_iso() for created / updated / fetched (default the real local time with offset). */
  now?: () => string;
  /** vault.new_id() (default a real ULID). */
  newId?: () => string;
  /** Test hook: called after the temp file is written and fsynced, before the rename. */
  beforeRename?: (tmp: string, final: string) => void;
  /** Stage B9: keep the "## " sections David added outside "## Transcript" (default true, David's choice). false = Second
   * Brain's exact rule (only "## Summary" is kept), which the parity tests use. */
  keepCustomSections?: boolean;
};

export function readText(p: string): string {
  return universalNewlines(new TextDecoder("utf-8", { fatal: false }).decode(readFileSync(p)));
}

export class NoteWriter {
  readonly layout: NotesLayout;
  readonly base: string;
  private readonly st: NoteStateLike;
  private readonly prefs: NotesPrefs;
  private readonly now: () => string;
  private readonly newId: () => string;
  private readonly beforeRename?: (tmp: string, final: string) => void;
  readonly keepCustomSections: boolean;

  constructor(o: WriterOptions) {
    this.keepCustomSections = o.keepCustomSections !== false;
    this.layout = o.layout;
    this.base = o.layout.base;
    this.prefs = o.layout.prefs;
    this.st = o.store;
    this.now = o.now ?? defaultNow;
    this.newId = o.newId ?? (() => newUlid());
    this.beforeRename = o.beforeRename;
  }

  private abs(rel: string): string {
    return join(this.base, rel);
  }

  // --- paths ------------------------------------------------------------------------------------------------------------
  channelFolder(v: NoteVideo, oneOff: boolean): string {
    const cid = v.channel_id || "";
    const title = v.channel_title || "";
    const scope = oneOff ? "one-off-channel" : "channel";
    if (!cid) return safeName(title, "Unknown Channel");
    const want = safeName(title, cid);
    return this.st.folder(scope, cid, want, safeName(want + "-" + cid, cid));
  }

  playlistFolder(v: NoteVideo): string {
    const pid = v.playlist_id || "";
    const want = "Playlist-" + safeName(this.st.playlistTitle(pid), pid);
    return this.st.folder("playlist", pid, want, want + "-" + pid);
  }

  /** (folder of the note, folder of its channel) relative to the base. */
  folderRel(v: NoteVideo): [string, string] {
    const oneOff = isOneOff(v);
    const chan = this.channelFolder(v, oneOff);
    const chanRel = oneOff ? joinRel(this.prefs.root, this.prefs.one_off_folder, chan) : joinRel(this.prefs.root, chan);
    let rel = chanRel;
    if (oneOff && v.playlist_id && this.prefs.group_playlists) rel = chanRel + "/" + this.playlistFolder(v);
    return [rel, chanRel];
  }

  private owner(p: string): string {
    try {
      const v = splitFrontMatter(readText(p)).meta.video_id;
      return typeof v === "string" ? v : v ? String(v) : "";
    } catch {
      return "";
    }
  }

  noteRel(v: NoteVideo): string {
    const vid = v.video_id;
    const old = v.note_rel || "";
    if (old && existsSync(this.abs(old)) && this.owner(this.abs(old)) === vid) return old;
    if (old && !existsSync(this.abs(old))) return old; // a deleted note comes back at the same place
    const [folder] = this.folderRel(v);
    const base = safeName(v.title || "", vid);
    const cands = [base];
    if (v.published) cands.push(base + "-" + v.published);
    cands.push(base + "-" + vid);
    for (const c of cands) {
      const p = this.abs(folder + "/" + c + ".md");
      if (!existsSync(p) || this.owner(p) === vid) return folder + "/" + c + ".md";
    }
    return folder + "/" + base + "-" + vid + ".md";
  }

  // --- writes -----------------------------------------------------------------------------------------------------------
  writeChannelNote(v: NoteVideo, chanRel: string): string {
    const name = chanRel.split("/").pop() as string;
    const rel = chanRel + "/" + name + ".md";
    if (!this.prefs.channel_notes || !(v.channel_id || v.channel_title)) return "";
    const p = this.abs(rel);
    if (existsSync(p)) return rel.slice(0, -3);
    const t = this.now();
    this.atomic(p, channelNoteText(v, chanRel, name, this.newId(), t));
    return rel.slice(0, -3);
  }

  /** Write (or confirm) the note for one video. segments default to the store's lines. Returns rel, ulid, changed, hash. */
  write(v: NoteVideo, opts: { fetched?: string; segments?: readonly NoteSegment[] } = {}): WriteResult {
    const segs = opts.segments ?? this.st.segments(v.video_id);
    if (!segs.length) throw new Error(v.video_id + ": no stored transcript lines");
    const rel = this.noteRel(v);
    const p = this.abs(rel);
    let keepMeta: Meta = Object.create(null) as Meta;
    let keepSummary = "";
    let keepSections: CustomSections = { before: [], after: [] };
    const existed = existsSync(p);
    let current = "";
    if (existed) {
      current = readText(p);
      const sp = splitFrontMatter(current);
      keepMeta = sp.meta;
      keepSummary = summaryOf(sp.body);
      if (this.keepCustomSections) keepSections = customSectionsOf(sp.body);
    }
    const ulid = kv(keepMeta.id) || v.ulid || this.newId();
    const t = this.now();
    const created = kv(keepMeta.created) || t;
    const folder = rel.slice(0, rel.lastIndexOf("/"));
    const chanRel = folder.includes("/Playlist-") ? folder.split("/Playlist-")[0] : folder;
    const chanLink = this.prefs.channel_notes ? this.writeChannelNote(v, chanRel) : "";
    const oldUpdated = kv(keepMeta.updated) || t;
    const oldFetched = kv(keepMeta.fetched) || opts.fetched || v.fetched || t;
    const common = { ulid, created, chanLink, keepMeta, keepSummary, keepSections, playlistTitle: v.playlist_id ? this.st.playlistTitle(v.playlist_id) : "" };
    const same = renderNote(v, segs, { ...common, updated: oldUpdated, fetched: oldFetched });
    if (existed && current === same) return { rel, ulid, changed: false, hash: noteHash(same) };
    const text = renderNote(v, segs, { ...common, updated: t, fetched: opts.fetched || v.fetched || t });
    this.atomic(p, text);
    return { rel, ulid, changed: true, hash: noteHash(text) };
  }

  /** temp file in the same folder + fsync + rename (+ folder fsync). */
  private atomic(p: string, text: string): void {
    mkdirSync(dirname(p), { recursive: true });
    const name = p.slice(dirname(p).length + 1);
    const tmp = join(dirname(p), "." + name + ".nz-tmp");
    rmSync(tmp, { force: true }); // a stale temp from an earlier crash
    const fd = openSync(tmp, "wx", 0o644);
    try {
      writeSync(fd, Buffer.from(text, "utf8"));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      this.beforeRename?.(tmp, p);
      renameSync(tmp, p);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
    try {
      const dfd = openSync(dirname(p), "r");
      try {
        fsyncSync(dfd);
      } finally {
        closeSync(dfd);
      }
    } catch {
      /* best effort */
    }
  }
}

/** Python str(meta.get(k) or ...): a non-empty str as is, a non-empty list as Python prints it, else "". */
function kv(v: string | string[] | undefined): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v) && v.length) return "[" + v.map((x) => "'" + String(x).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'").join(", ") + "]";
  return "";
}

function defaultNow(): string {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  const p = (n: number): string => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()) +
    (off >= 0 ? "+" : "-") + p(Math.floor(a / 60)) + ":" + p(a % 60);
}
