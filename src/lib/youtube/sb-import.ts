/**
 * Modular Plan Stage B8: the Second Brain YouTube importer (library). Copies Second Brain's YouTube state into NuzeHub's own
 * state database (data/youtube/state.sqlite, Stage B5 schema 4) so the native engine can take over without refetching or re-queuing.
 *
 * Decision 5 coverage: channels (+ their subscription sources and paused flag), playlists, per-channel / per-playlist / global
 * settings from youtube.toml, the whole video queue with attempts, errors, next_attempt and ASR leases kept as they are, stored
 * transcript lines, vault folder names, source health and cool-downs (source_runs, plus the B3 cooldown_methods rows for the
 * fetch / discovery methods), and run history. Existing vault notes are adopted in place: a note is linked to its videos row by
 * front-matter video_id; a note whose row was lost becomes a done row (with its lines read back from the note), so nothing is
 * fetched or written again. Not one note file is written, moved or touched.
 *
 * Rules:
 *   - Second Brain is read only: state.sqlite is opened read-only (immutable when no -wal file exists, so not even a -shm file is
 *     made), youtube.toml and the notes are only read. This module has no file-writing call at all; the only writes go through
 *     YoutubeStateStore to the NuzeHub target, which must not be inside the Second Brain data folder, config folder or vault.
 *   - Dry run by default: without apply the target is opened read-only (or not at all when it does not exist) and nothing is written.
 *   - Never overwrites: a row NuzeHub already has is left exactly as it is ("same" when identical, "kept" when NuzeHub's differs),
 *     so a second apply adds 0 rows and changes 0 rows. Everything is one transaction.
 *   - Never writes schedules (Stage B6 schedules stay off until switched on in YTT), never runs brain, no network, no processes.
 *
 * Shadow only (Stage B8): nothing in NuzeHub imports this module; sb-import-cli.ts is the way to run it.
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { SB_SCHEMA_VERSION, STATE_SCHEMA_VERSION, STATUSES, YoutubeStateStore, defaultStatePath, nowIso } from "./state-store.ts";
import { readNoteText } from "./note-format.ts";

export const SB_IMPORT_SCHEMA = "nuzehub-sb-import/1";
export const SB_TOML_SCHEMA = "sb-youtube/1";
export const DEFAULT_NOTES_ROOT = "30 Resources/YouTube";
/** B3 cool-down method names (cooldown.ts YT_METHODS, copied so this module does not import the controller). */
export const COOLDOWN_METHODS = ["rss", "innertube", "player", "timedtext", "yt-dlp", "youtube-transcript-api", "invidious", "piped", "data-api"] as const;
export const IMPORT_TABLES = ["channels", "channel_sources", "playlists", "videos", "segments", "folders", "source_runs", "cooldown_methods", "runs", "settings", "meta"] as const;
export type ImportTable = (typeof IMPORT_TABLES)[number];

export type SbImportErrorCode =
  | "bad-options" | "sb-state-missing" | "sb-state-unreadable" | "sb-schema-newer" | "toml-unreadable" | "toml-invalid" | "toml-schema-newer"
  | "vault-unreadable" | "target-inside-source" | "target-unreadable" | "target-newer";

export class SbImportError extends Error {
  readonly code: SbImportErrorCode;
  constructor(code: SbImportErrorCode, message: string) {
    super(message);
    this.name = "SbImportError";
    this.code = code;
  }
}

export class TomlError extends Error {
  readonly line: number;
  constructor(line: number, message: string) {
    super("line " + line + ": " + message);
    this.name = "TomlError";
    this.line = line;
  }
}

// --- youtube.toml: a port of Second Brain's brainlib/youtube/toml_lite.loads (same subset, same errors) -------------------------
export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export type TomlTable = { [k: string]: TomlValue };
const BARE = /^[A-Za-z0-9_-]+$/;
const isTable = (v: unknown): v is TomlTable => typeof v === "object" && v !== null && !Array.isArray(v);

function splitKey(s: string, no: number): string[] {
  const parts: string[] = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && (s[i] === " " || s[i] === "\t")) i++;
    if (i < n && s[i] === '"') {
      let j = i + 1;
      let buf = "";
      while (j < n && s[j] !== '"') {
        if (s[j] === "\\" && j + 1 < n) {
          try {
            buf += JSON.parse('"' + s.slice(j, j + 2) + '"') as string;
          } catch {
            throw new TomlError(no, "bad escape in key");
          }
          j += 2;
          continue;
        }
        buf += s[j];
        j++;
      }
      if (j >= n) throw new TomlError(no, "unterminated quoted key");
      parts.push(buf);
      i = j + 1;
    } else {
      let j = i;
      while (j < n && s[j] !== "." && s[j] !== " " && s[j] !== "\t") j++;
      const tok = s.slice(i, j);
      if (!BARE.test(tok)) throw new TomlError(no, "bad key " + JSON.stringify(tok));
      parts.push(tok);
      i = j;
    }
    while (i < n && (s[i] === " " || s[i] === "\t")) i++;
    if (i < n) {
      if (s[i] !== ".") throw new TomlError(no, "bad key");
      i++;
    }
  }
  if (!parts.length) throw new TomlError(no, "empty key");
  return parts;
}

function stripComment(line: string): string {
  let out = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && q) {
      out += line.slice(i, i + 2);
      i++;
      continue;
    }
    if (c === '"') q = !q;
    else if (c === "#" && !q) break;
    out += c;
  }
  return out.trim();
}

function tomlValue(raw: string, no: number): TomlValue {
  const s = raw.trim();
  if (s.startsWith('"')) {
    if (!s.endsWith('"') || s.length < 2) throw new TomlError(no, "unterminated string");
    try {
      const v: unknown = JSON.parse(s);
      if (typeof v !== "string") throw new Error("not a string");
      return v;
    } catch {
      throw new TomlError(no, "bad string");
    }
  }
  if (s === "true" || s === "false") return s === "true";
  if (s.startsWith("[")) {
    if (!s.endsWith("]")) throw new TomlError(no, "arrays must be on one line");
    const inner = s.slice(1, -1).trim();
    const items: TomlValue[] = [];
    let buf = "";
    let q = false;
    for (const c of inner) {
      if (c === '"') q = !q;
      if (c === "," && !q) {
        if (buf.trim()) items.push(tomlValue(buf, no));
        buf = "";
        continue;
      }
      buf += c;
    }
    if (buf.trim()) items.push(tomlValue(buf, no));
    return items;
  }
  const u = s.replace(/_/g, "");
  if (/^[+-]?\d+$/.test(u)) return parseInt(u, 10);
  if (/^[+-]?\d+\.\d+$/.test(u)) return parseFloat(u);
  throw new TomlError(no, "unsupported value " + JSON.stringify(s.slice(0, 40)));
}

/** toml_lite.loads: comments, [table], [table."quoted.key"], bare / quoted / dotted keys, strings, ints, floats, bools, one-line arrays. */
export function parseToml(text: string): TomlTable {
  const root: TomlTable = {};
  let cur: TomlTable = root;
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  lines.forEach((rawLine, idx) => {
    const no = idx + 1;
    const line = stripComment(rawLine);
    if (!line) return;
    if (line.startsWith("[[")) throw new TomlError(no, "arrays of tables are not used in youtube.toml");
    if (line.startsWith("[")) {
      if (!line.endsWith("]")) throw new TomlError(no, "bad table header");
      cur = root;
      for (const k of splitKey(line.slice(1, -1), no)) {
        if (!Object.hasOwn(cur, k)) cur[k] = {};
        const nxt = cur[k];
        if (!isTable(nxt)) throw new TomlError(no, k + " is not a table");
        cur = nxt;
      }
      return;
    }
    if (!line.includes("=")) throw new TomlError(no, "expected key = value");
    let q = false;
    let at = -1;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') q = !q;
      else if (c === "=" && !q) {
        at = i;
        break;
      }
    }
    if (at < 0) throw new TomlError(no, "expected key = value");
    const keys = splitKey(line.slice(0, at), no);
    let tgt = cur;
    for (const k of keys.slice(0, -1)) {
      if (!Object.hasOwn(tgt, k)) tgt[k] = {};
      const nxt = tgt[k];
      if (!isTable(nxt)) throw new TomlError(no, k + " is not a table");
      tgt = nxt;
    }
    const last = keys[keys.length - 1];
    if (Object.hasOwn(tgt, last)) throw new TomlError(no, "duplicate key " + last);
    tgt[last] = tomlValue(line.slice(at + 1), no);
  });
  return root;
}

// --- credentials never cross over (settings.py SECRET_WORDS / SECRET_VALUES) --------------------------------------------------------
const SECRET_WORDS = /(token|secret|password|passwd|cookie|api[_-]?key|refresh|bearer|client_secret)/i;
const SECRET_VALUES = /(ya29\.|1\/\/[A-Za-z0-9_-]{10}|GOCSPX-|AIza[0-9A-Za-z_-]{20}|SAPISID|__Secure-)/;
function credentialLike(name: string, value: TomlValue): boolean {
  if (SECRET_WORDS.test(name)) return true;
  const vals = Array.isArray(value) ? value : [value];
  return vals.some((v) => typeof v === "string" && (SECRET_VALUES.test(v) || /[?&]key=/.test(v)));
}

// --- small helpers --------------------------------------------------------------------------------------------------------------------
type Row = Record<string, unknown>;
type Val = string | number | null;
const plain = (r: unknown): Row => ({ ...(r as Row) });
const norm = (v: unknown): Val => {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Uint8Array) return Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("");
  return String(v);
};
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const hash16 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
function cmpCp(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i].codePointAt(0) ?? 0) - (y[i].codePointAt(0) ?? 0);
    if (d) return d;
  }
  return x.length - y.length;
}
const isoMs = (v: unknown): number | null => {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

/** Open a SQLite file without writing anything: read-only, and immutable when there is no -wal file (no -shm is created). */
function openReadOnly(path: string): DatabaseSync {
  const wal = path + "-wal";
  if (existsSync(wal) && statSync(wal).size > 0) return new DatabaseSync(path, { readOnly: true });
  const url = pathToFileURL(path);
  url.searchParams.set("immutable", "1");
  return new DatabaseSync(url, { readOnly: true });
}

function tablesOf(db: DatabaseSync): Set<string> {
  return new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as unknown[]).map((r) => String((r as Row).name)));
}
function columnsOf(db: DatabaseSync, table: string): string[] {
  return (db.prepare("PRAGMA table_info(" + JSON.stringify(table) + ")").all() as unknown[]).map((r) => String((r as Row).name));
}
const userVersion = (db: DatabaseSync): number => Number((db.prepare("PRAGMA user_version").get() as Row).user_version ?? 0);

// --- the Second Brain side (read only) ------------------------------------------------------------------------------------------------
/** Columns of each Second Brain table at schema 3 (state.py MIGRATIONS 1-3); older files miss some and they read as NULL. */
export const SB_COLUMNS: Record<string, readonly string[]> = {
  channels: ["channel_id", "platform", "title", "handle", "url", "removed", "added", "updated", "last_polled", "last_backfill", "last_discovery_method", "last_error"],
  channel_sources: ["channel_id", "source", "first_seen", "last_seen"],
  playlists: ["playlist_id", "platform", "title", "channel_id", "follow", "origin", "added", "updated", "last_polled"],
  videos: ["video_id", "platform", "channel_id", "channel_title", "playlist_id", "title", "published", "duration_s", "kind", "origin", "status", "transcript_source",
    "language", "note_rel", "ulid", "attempts", "last_error", "next_attempt", "discovered_by", "discovered", "updated", "captions_kind", "fetched", "note_hash",
    "asr_opt", "asr_host", "asr_lease", "asr_lease_id", "asr_engine", "asr_model"],
  segments: ["video_id", "idx", "start_ms", "end_ms", "text"],
  source_runs: ["name", "kind", "last_attempt", "last_ok", "last_error_class", "last_count", "failures", "cooldown_until"],
  runs: ["id", "kind", "dry_run", "started", "finished", "channels", "found", "queued", "errors"],
  folders: ["scope", "key", "folder", "created"],
};
const SB_ORDER: Record<string, string> = {
  channels: "channel_id", channel_sources: "channel_id, source", playlists: "playlist_id", videos: "video_id", segments: "video_id, idx", source_runs: "name", runs: "id",
  folders: "scope, key",
};

export type SbSnapshot = {
  schemaVersion: number;
  tablesMissing: string[];
  rows: Record<string, Row[]>;
};

export function readSbState(path: string): SbSnapshot {
  if (!existsSync(path)) throw new SbImportError("sb-state-missing", "no Second Brain state database at " + path);
  let db: DatabaseSync;
  try {
    db = openReadOnly(path);
  } catch (e) {
    throw new SbImportError("sb-state-unreadable", "cannot open the Second Brain state database: " + (e as Error).message);
  }
  try {
    let have: Set<string>;
    let v: number;
    try {
      have = tablesOf(db);
      v = userVersion(db);
    } catch (e) {
      throw new SbImportError("sb-state-unreadable", "the Second Brain state database is not readable SQLite: " + (e as Error).message);
    }
    if (v > SB_SCHEMA_VERSION) throw new SbImportError("sb-schema-newer", "Second Brain state schema " + v + " is newer than this importer understands (" + SB_SCHEMA_VERSION + ")");
    const rows: Record<string, Row[]> = {};
    const missing: string[] = [];
    for (const [t, cols] of Object.entries(SB_COLUMNS)) {
      if (!have.has(t)) {
        missing.push(t);
        rows[t] = [];
        continue;
      }
      const present = new Set(columnsOf(db, t));
      const sel = cols.map((c) => (present.has(c) ? '"' + c + '"' : 'NULL AS "' + c + '"')).join(", ");
      try {
        rows[t] = (db.prepare("SELECT " + sel + ' FROM "' + t + '" ORDER BY ' + SB_ORDER[t]).all() as unknown[]).map(plain);
      } catch (e) {
        throw new SbImportError("sb-state-unreadable", "cannot read Second Brain table " + t + ": " + (e as Error).message);
      }
    }
    return { schemaVersion: v, tablesMissing: missing, rows };
  } finally {
    db.close();
  }
}

export type SbConfig = { status: "loaded" | "missing" | "not-given"; data: TomlTable };
export function readSbConfig(path: string | null | undefined): SbConfig {
  if (!path) return { status: "not-given", data: {} };
  if (!existsSync(path)) return { status: "missing", data: {} };
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new SbImportError("toml-unreadable", "cannot read youtube.toml: " + (e as Error).message);
  }
  let data: TomlTable;
  try {
    data = parseToml(text);
  } catch (e) {
    throw new SbImportError("toml-invalid", "youtube.toml: " + (e as Error).message);
  }
  if (Object.hasOwn(data, "schema") && data.schema !== SB_TOML_SCHEMA) {
    throw new SbImportError("toml-schema-newer", "youtube.toml schema " + JSON.stringify(data.schema) + " is not " + SB_TOML_SCHEMA);
  }
  return { status: "loaded", data };
}

export type SettingRow = { scope: "global" | "channel" | "playlist"; key: string; name: string; value: string };
/** The values David set in youtube.toml (never Second Brain's defaults), as schema-4 settings rows; credential-looking ones are left out. */
export function settingsFromToml(data: TomlTable): { rows: SettingRow[]; skipped: string[]; pausedChannels: Set<string> } {
  const rows: SettingRow[] = [];
  const skipped: string[] = [];
  const pausedChannels = new Set<string>();
  const add = (scope: SettingRow["scope"], key: string, name: string, value: TomlValue) => {
    if (credentialLike(name, value)) skipped.push((scope === "global" ? "" : scope + " " + key + ": ") + name);
    else rows.push({ scope, key, name, value: JSON.stringify(value) });
  };
  const flat = (prefix: string, t: TomlTable, scope: SettingRow["scope"], key: string) => {
    for (const [k, v] of Object.entries(t)) {
      const name = prefix ? prefix + "." + k : k;
      if (isTable(v)) flat(name, v, scope, key);
      else add(scope, key, name, v);
    }
  };
  for (const [k, v] of Object.entries(data)) {
    if (k === "schema") continue;
    if ((k === "channel" || k === "playlist") && isTable(v)) {
      const scope = k;
      for (const [id, over] of Object.entries(v)) {
        if (!isTable(over)) continue;
        for (const [sk, sv] of Object.entries(over)) {
          if (isTable(sv)) flat("retrieval." + sk, sv, scope, id);
          else add(scope, id, "retrieval." + sk, sv);
          if (scope === "channel" && sk === "paused" && sv === true) pausedChannels.add(id);
        }
      }
      continue;
    }
    if (isTable(v)) flat(k, v, "global", "");
    else add("global", "", k, v);
  }
  return { rows, skipped, pausedChannels };
}

// --- vault notes (read only) --------------------------------------------------------------------------------------------------------
export type FoundNote = { rel: string; videoId: string; hash: string; text: string };
export type NoteScan = { status: "scanned" | "missing" | "not-given"; root: string; notes: FoundNote[]; channelNotes: number; other: number; skipped: number };

export function checkNotesRoot(root: string): string {
  const r = root.replace(/^\/+|\/+$/g, "");
  if (!r || r.startsWith("~") || r.split("/").includes("..") || r.includes("\\")) throw new SbImportError("bad-options", "notes root must be a folder inside the vault");
  return r;
}

export function scanVault(vault: string | null | undefined, root: string): NoteScan {
  const out: NoteScan = { status: "not-given", root, notes: [], channelNotes: 0, other: 0, skipped: 0 };
  if (!vault) return out;
  const base = join(vault, root);
  if (!existsSync(vault) || !existsSync(base)) return { ...out, status: "missing" };
  const walk = (dir: string, rel: string) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort(cmpCp);
    } catch (e) {
      throw new SbImportError("vault-unreadable", "cannot list a vault folder: " + (e as Error).message);
    }
    for (const name of names) {
      if (name.startsWith(".")) {
        out.skipped++;
        continue;
      }
      const p = join(dir, name);
      const r = rel ? rel + "/" + name : name;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) {
        out.skipped++;
        continue;
      }
      if (st.isDirectory()) {
        walk(p, r);
        continue;
      }
      if (!st.isFile() || !name.endsWith(".md")) {
        out.skipped++;
        continue;
      }
      let text: string;
      try {
        text = readFileSync(p, "utf8");
      } catch (e) {
        throw new SbImportError("vault-unreadable", "cannot read a vault note: " + (e as Error).message);
      }
      const meta = readNoteText(text).meta;
      const vid = typeof meta.video_id === "string" ? meta.video_id.trim() : "";
      if (vid) out.notes.push({ rel: root + "/" + r, videoId: vid, hash: hash16(text), text });
      else if (Array.isArray(meta.tags) && meta.tags.includes("youtube-channel")) out.channelNotes++;
      else out.other++;
    }
  };
  walk(base, "");
  return { ...out, status: "scanned" };
}

// --- the plan -------------------------------------------------------------------------------------------------------------------
export type Action = "add" | "same" | "kept";
export type Item = { table: ImportTable; key: string; action: Action; row: Row };
export type TableCounts = { source: number; add: number; same: number; kept: number };
export type NoteCounts = {
  scanned: number; linked: number; edited: number; adopted: number; relinked: number; orphansAdopted: number; duplicates: number; missing: number;
  channelNotes: number; other: number;
};

export type SbImportReport = {
  schema: typeof SB_IMPORT_SCHEMA;
  mode: "dry-run" | "apply";
  sb: { schemaVersion: number | null; tablesMissing: string[]; config: SbConfig["status"]; vault: NoteScan["status"]; notesRoot: string };
  target: { existed: boolean; schemaBefore: number | null; schemaAfter: number | null };
  tables: Record<ImportTable, TableCounts>;
  queue: Record<string, number>;
  coolingDown: string[];
  notes: NoteCounts;
  settings: { global: number; channel: number; playlist: number; skippedCredentialLike: string[] };
  schedulesWritten: 0;
  changes: number;
  warnings: string[];
};

/** What the target already holds (NuzeHub's database, read only in a dry run, inside the import transaction on apply). */
type TargetView = { get(sql: string, ...args: Val[]): Row | null; all(sql: string, ...args: Val[]): Row[]; tables: Set<string>; columns: Map<string, Set<string>> };

/** Schema-4 column defaults (state-store.ts MIGRATIONS[4]) so a dry run against an older target compares the way apply will. */
const V4_DEFAULTS: Record<string, Row> = {
  channels: { paused: 0 }, videos: { last_error_class: null, queued_at: null, started_at: null, finished_at: null }, runs: { status: null, error: null, notes_written: 0 },
};

function viewOf(db: DatabaseSync | null): TargetView {
  if (!db) return { get: () => null, all: () => [], tables: new Set(), columns: new Map() };
  const tables = tablesOf(db);
  const columns = new Map<string, Set<string>>();
  for (const t of tables) columns.set(t, new Set(columnsOf(db, t)));
  return {
    tables,
    columns,
    get: (sql, ...args) => {
      const r = db.prepare(sql).get(...args);
      return r ? plain(r) : null;
    },
    all: (sql, ...args) => (db.prepare(sql).all(...args) as unknown[]).map(plain),
  };
}

const KEYS: Record<ImportTable, readonly string[]> = {
  channels: ["channel_id"], channel_sources: ["channel_id", "source"], playlists: ["playlist_id"], videos: ["video_id"], segments: ["video_id", "idx"],
  folders: ["scope", "key"], source_runs: ["name"], cooldown_methods: ["name"], runs: ["kind", "dry_run", "started"], settings: ["scope", "key", "name"], meta: ["key"],
};

function existing(view: TargetView, table: ImportTable, row: Row): Row | null {
  if (!view.tables.has(table)) return null;
  const keys = KEYS[table];
  const r = view.get('SELECT * FROM "' + table + '" WHERE ' + keys.map((k) => '"' + k + '" IS ?').join(" AND ") + " LIMIT 1", ...keys.map((k) => norm(row[k])));
  if (!r) return null;
  const defaults = V4_DEFAULTS[table] ?? {};
  const cols = view.columns.get(table) ?? new Set<string>();
  for (const [c, d] of Object.entries(defaults)) if (!cols.has(c)) r[c] = d;
  return r;
}
function sameRow(a: Row, b: Row): boolean {
  return Object.keys(a).every((k) => k === "id" || norm(a[k]) === norm(b[k]));
}

export type PlanInput = { sb: SbSnapshot | null; config: SbConfig; scan: NoteScan; now: number };
export type Plan = { items: Item[]; notes: NoteCounts; queue: Record<string, number>; coolingDown: string[]; settings: SbImportReport["settings"]; warnings: string[] };

export function buildPlan(input: PlanInput, view: TargetView): Plan {
  const items: Item[] = [];
  const warnings: string[] = [];
  const push = (table: ImportTable, row: Row, action?: Action) => {
    const key = KEYS[table].map((k) => String(norm(row[k]))).join("|");
    if (action) {
      items.push({ table, key, action, row });
      return;
    }
    const ex = existing(view, table, row);
    items.push({ table, key, action: !ex ? "add" : sameRow(row, ex) ? "same" : "kept", row });
  };
  const sbRows = input.sb?.rows ?? {};
  const rowsOf = (t: string): Row[] => sbRows[t] ?? [];
  const settings = settingsFromToml(input.config.data);

  // channels (+ the paused flag David set per channel in youtube.toml) and their sources
  for (const c of rowsOf("channels")) push("channels", { ...c, paused: settings.pausedChannels.has(String(c.channel_id)) ? 1 : 0 });
  for (const s of rowsOf("channel_sources")) push("channel_sources", { ...s });
  for (const p of rowsOf("playlists")) push("playlists", { ...p });

  // vault notes: link by video_id, adopt in place
  const notes: NoteCounts = { scanned: input.scan.notes.length + input.scan.channelNotes + input.scan.other, linked: 0, edited: 0, adopted: 0, relinked: 0, orphansAdopted: 0,
    duplicates: 0, missing: 0, channelNotes: input.scan.channelNotes, other: input.scan.other };
  const byVid = new Map<string, FoundNote[]>();
  for (const n of input.scan.notes) {
    const list = byVid.get(n.videoId) ?? [];
    list.push(n);
    byVid.set(n.videoId, list);
  }
  for (const list of byVid.values()) list.sort((a, b) => cmpCp(a.rel, b.rel));
  const sbVideos = rowsOf("videos");
  const sbVids = new Set(sbVideos.map((v) => String(v.video_id)));
  const segsByVid = new Map<string, Row[]>();
  for (const s of rowsOf("segments")) {
    const k = String(s.video_id);
    const list = segsByVid.get(k) ?? [];
    list.push(s);
    segsByVid.set(k, list);
  }
  const scanned = input.scan.status === "scanned";
  const queue: Record<string, number> = {};
  for (const st of STATUSES) queue[st] = 0;
  const videoRows: Row[] = [];
  for (const v of sbVideos) {
    const row: Row = { ...v };
    const status = String(row.status);
    queue[status] = (queue[status] ?? 0) + 1;
    const cands = byVid.get(String(row.video_id)) ?? [];
    const rel = str(row.note_rel);
    if (scanned) {
      const linked = rel ? cands.find((n) => n.rel === rel) : undefined;
      if (linked) {
        notes.linked++;
        if (row.note_hash && linked.hash !== row.note_hash) notes.edited++;
        notes.duplicates += cands.length - 1;
      } else if (cands.length) {
        const first = cands[0];
        if (rel) notes.relinked++;
        else notes.adopted++;
        row.note_rel = first.rel;
        if (!row.ulid) row.ulid = str(readNoteText(first.text).video.ulid);
        if (!row.note_hash || rel) row.note_hash = first.hash;
        notes.duplicates += cands.length - 1;
      } else if (rel) {
        notes.missing++;
      }
    }
    const queued = ["pending", "retry", "asr-queued"].includes(status);
    row.last_error_class = null;
    row.queued_at = queued ? str(row.discovered) : null;
    row.started_at = null;
    row.finished_at = status === "done" ? str(row.fetched) : null;
    videoRows.push(row);
  }
  // notes whose videos row was lost: a done row rebuilt from the front matter, with its lines read back from the note
  const orphanSegs = new Map<string, Row[]>();
  if (scanned) {
    for (const [vid, cands] of [...byVid.entries()].sort((a, b) => cmpCp(a[0], b[0]))) {
      if (sbVids.has(vid)) continue;
      const first = cands[0];
      const rn = readNoteText(first.text);
      const m = rn.meta;
      const s = (k: string): string | null => (typeof m[k] === "string" && m[k] !== "" ? (m[k] as string) : null);
      const created = s("created") ?? s("fetched") ?? s("updated") ?? "";
      notes.orphansAdopted++;
      notes.duplicates += cands.length - 1;
      videoRows.push({
        video_id: vid, platform: rn.video.platform || "youtube", channel_id: rn.video.channel_id, channel_title: rn.video.channel_title || "", playlist_id: rn.video.playlist_id,
        title: s("title") ?? "", published: rn.video.published, duration_s: rn.video.duration_s, kind: "video", origin: rn.video.origin || "subscribed", status: "done",
        transcript_source: rn.video.transcript_source, language: rn.video.language, note_rel: first.rel, ulid: rn.video.ulid, attempts: 0, last_error: null,
        next_attempt: null, discovered_by: "sb-import-note", discovered: created, updated: s("updated") ?? created, captions_kind: rn.video.captions_kind,
        fetched: rn.video.fetched, note_hash: first.hash, asr_opt: null, asr_host: null, asr_lease: null, asr_lease_id: null, asr_engine: null, asr_model: null,
        last_error_class: null, queued_at: null, started_at: null, finished_at: rn.video.fetched,
      });
      queue.done = (queue.done ?? 0) + 1;
      orphanSegs.set(vid, rn.segments.map((g) => ({ video_id: vid, idx: g.idx, start_ms: g.start_ms, end_ms: g.end_ms, text: g.text })));
    }
  }
  for (const r of videoRows) push("videos", r);

  // stored transcript lines go with their video: only when NuzeHub holds no lines for it yet (never mixed with its own)
  const segCount = (vid: string): number => (view.tables.has("segments") ? Number(view.get("SELECT COUNT(*) AS n FROM segments WHERE video_id = ?", vid)?.n ?? 0) : 0);
  for (const [vid, segs] of [...segsByVid.entries(), ...orphanSegs.entries()]) {
    const own = segCount(vid);
    for (const s of segs) {
      if (own === 0) push("segments", { ...s }, "add");
      else push("segments", { ...s });
    }
  }

  // vault folder names (stable channel / playlist folders); a name NuzeHub already uses for another key is kept as NuzeHub has it
  for (const f of rowsOf("folders")) {
    const ex = existing(view, "folders", f);
    if (ex) {
      push("folders", { ...f });
      continue;
    }
    const clash = view.tables.has("folders") ? view.get("SELECT 1 AS x FROM folders WHERE scope = ? AND lower(folder) = lower(?)", norm(f.scope), norm(f.folder)) : null;
    push("folders", { ...f }, clash ? "kept" : "add");
    if (clash) warnings.push("folder name already used in NuzeHub, kept NuzeHub's: " + String(f.scope) + " " + String(f.key));
  }

  // source health and cool-downs: source_runs as is, plus B3 cooldown_methods rows for the methods the controller knows
  const coolingDown: string[] = [];
  for (const s of rowsOf("source_runs")) {
    push("source_runs", { ...s });
    const until = isoMs(s.cooldown_until);
    if (until !== null && until > input.now) coolingDown.push(String(s.name));
    const kind = String(s.kind);
    if ((kind === "fetcher" || kind === "discovery") && (COOLDOWN_METHODS as readonly string[]).includes(String(s.name))) {
      push("cooldown_methods", {
        name: s.name, failures: Number(s.failures ?? 0), last_error_class: str(s.last_error_class), last_error_detail: null, last_ok_at: isoMs(s.last_ok),
        last_attempt_at: isoMs(s.last_attempt), cooldown_until: until, pace_at: null, pace_gap_ms: 0,
      });
    }
  }

  // run history: matched by (kind, dry_run, started) as a multiset; NuzeHub numbers the rows itself
  const seen = new Map<string, number>();
  for (const r of rowsOf("runs")) {
    const row: Row = {
      kind: r.kind, dry_run: r.dry_run, started: r.started, finished: r.finished, channels: r.channels ?? 0, found: r.found ?? 0, queued: r.queued ?? 0, errors: r.errors ?? 0,
      status: r.finished ? (Number(r.errors ?? 0) > 0 ? "errors" : "ok") : "interrupted", error: null, notes_written: 0,
    };
    const k = [r.kind, r.dry_run, r.started].map((x) => String(norm(x))).join("|");
    const nth = (seen.get(k) ?? 0) + 1;
    seen.set(k, nth);
    const have = view.tables.has("runs") ? Number(view.get("SELECT COUNT(*) AS n FROM runs WHERE kind IS ? AND dry_run IS ? AND started IS ?", norm(r.kind), norm(r.dry_run), norm(r.started))?.n ?? 0) : 0;
    push("runs", row, have >= nth ? "same" : "add");
  }

  // settings from youtube.toml
  const counts = { global: 0, channel: 0, playlist: 0 };
  for (const s of settings.rows) {
    counts[s.scope]++;
    const ex = existing(view, "settings", s);
    push("settings", { ...s, updated: nowIso(new Date(input.now)) }, !ex ? "add" : norm(ex.value) === s.value ? "same" : "kept");
  }
  if (input.config.status === "missing") warnings.push("youtube.toml not found: no settings imported (NuzeHub keeps its defaults)");
  if (input.scan.status === "missing") warnings.push("vault notes folder not found: no notes adopted");
  if (input.sb?.tablesMissing.length) warnings.push("Second Brain tables missing (read as empty): " + input.sb.tablesMissing.join(", "));
  if (settings.skipped.length) warnings.push("credential-looking settings left out: " + settings.skipped.join(", "));

  // provenance, once
  if (input.sb) push("meta", { key: "sb_import", value: JSON.stringify({ schema: SB_IMPORT_SCHEMA, sb_schema: input.sb.schemaVersion }) }, existing(view, "meta", { key: "sb_import" }) ? "same" : "add");

  return { items, notes, queue, coolingDown: coolingDown.sort(cmpCp), settings: { ...counts, skippedCredentialLike: settings.skipped }, warnings };
}

// --- options, target and the run ---------------------------------------------------------------------------------------------------
export type SbImportOptions = {
  /** Second Brain state.sqlite (read only). Optional: without it only settings and notes are imported. */
  sbState?: string | null;
  /** youtube.toml (read only, optional). */
  sbConfig?: string | null;
  /** Vault root (read only, optional). */
  vault?: string | null;
  /** Notes folder inside the vault; default notes.root from youtube.toml, else "30 Resources/YouTube". */
  notesRoot?: string | null;
  /** NuzeHub state database; default <dataDir>/youtube/state.sqlite. */
  target?: string | null;
  dataDir?: string;
  /** Write to the target. Default false: a dry run that writes nothing anywhere. */
  apply?: boolean;
  now?: () => number;
};

function realish(p: string): string {
  let cur = resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const up = dirname(cur);
    if (up === cur) break;
    tail.unshift(basename(cur));
    cur = up;
  }
  let real = cur;
  try {
    real = realpathSync(cur);
  } catch {
    /* keep the resolved path */
  }
  return tail.length ? join(real, ...tail) : real;
}
const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

export function runSbImport(opts: SbImportOptions): SbImportReport {
  const clock = opts.now ?? Date.now;
  const target = opts.target || defaultStatePath(opts.dataDir ?? "data");
  if (!opts.sbState && !opts.sbConfig && !opts.vault) throw new SbImportError("bad-options", "nothing to import: give the Second Brain state, youtube.toml and/or the vault");
  const t = realish(target);
  const sources: string[] = [];
  if (opts.sbState) sources.push(realish(dirname(opts.sbState)));
  if (opts.sbConfig) sources.push(realish(dirname(opts.sbConfig)));
  if (opts.vault) sources.push(realish(opts.vault));
  if (sources.some((s) => inside(t, s))) throw new SbImportError("target-inside-source", "the NuzeHub database must not be inside a Second Brain folder or the vault");

  const sb = opts.sbState ? readSbState(opts.sbState) : null;
  const config = readSbConfig(opts.sbConfig);
  const tomlRoot = isTable(config.data.notes) && typeof config.data.notes.root === "string" ? config.data.notes.root : null;
  const notesRoot = checkNotesRoot(opts.notesRoot || tomlRoot || DEFAULT_NOTES_ROOT);
  const scan = scanVault(opts.vault, notesRoot);
  const input: PlanInput = { sb, config, scan, now: clock() };
  const existed = existsSync(target);

  const report = (plan: Plan, mode: SbImportReport["mode"], before: number | null, after: number | null, changes: number): SbImportReport => {
    const tables = {} as Record<ImportTable, TableCounts>;
    for (const tb of IMPORT_TABLES) tables[tb] = { source: 0, add: 0, same: 0, kept: 0 };
    for (const it of plan.items) {
      tables[it.table].source++;
      tables[it.table][it.action]++;
    }
    return {
      schema: SB_IMPORT_SCHEMA, mode,
      sb: { schemaVersion: sb ? sb.schemaVersion : null, tablesMissing: sb ? sb.tablesMissing : [], config: config.status, vault: scan.status, notesRoot },
      target: { existed, schemaBefore: before, schemaAfter: after }, tables, queue: plan.queue, coolingDown: plan.coolingDown, notes: plan.notes, settings: plan.settings,
      schedulesWritten: 0, changes, warnings: plan.warnings,
    };
  };

  if (!opts.apply) {
    let db: DatabaseSync | null = null;
    try {
      if (existed) {
        try {
          db = openReadOnly(target);
          tablesOf(db);
        } catch (e) {
          throw new SbImportError("target-unreadable", "cannot read the NuzeHub state database: " + (e as Error).message);
        }
      }
      const before = db ? userVersion(db) : null;
      if (before !== null && before > STATE_SCHEMA_VERSION) throw new SbImportError("target-newer", "the NuzeHub state database has schema " + before + ", newer than " + STATE_SCHEMA_VERSION);
      const plan = buildPlan(input, viewOf(db));
      return report(plan, "dry-run", before, before, plan.items.filter((i) => i.action === "add").length);
    } finally {
      db?.close();
    }
  }

  let before: number | null = null;
  if (existed) {
    try {
      const peek = openReadOnly(target);
      try {
        before = userVersion(peek);
      } finally {
        peek.close();
      }
    } catch (e) {
      throw new SbImportError("target-unreadable", "cannot read the NuzeHub state database: " + (e as Error).message);
    }
    if (before > STATE_SCHEMA_VERSION) throw new SbImportError("target-newer", "the NuzeHub state database has schema " + before + ", newer than " + STATE_SCHEMA_VERSION);
  }
  const store = new YoutubeStateStore({ path: target, now: clock });
  try {
    let changes = 0;
    const plan = store.tx(() => {
      const p = buildPlan(input, viewOf(store.db));
      for (const it of p.items) {
        if (it.action !== "add") continue;
        const cols = Object.keys(it.row).filter((c) => !(it.table === "runs" && c === "id"));
        const sql = 'INSERT INTO "' + it.table + '" (' + cols.map((c) => '"' + c + '"').join(", ") + ") VALUES (" + cols.map(() => "?").join(", ") + ")";
        const conflict = it.table === "runs" ? "" : " ON CONFLICT DO NOTHING";
        changes += Number(store.db.prepare(sql + conflict).run(...cols.map((c) => norm(it.row[c]))).changes);
      }
      return p;
    });
    return report(plan, "apply", before, store.version(), changes);
  } finally {
    store.close();
  }
}

// --- text summary ---------------------------------------------------------------------------------------------------------------
export function formatReport(r: SbImportReport): string {
  const L: string[] = [];
  const dry = r.mode === "dry-run";
  L.push("NuzeHub: Second Brain YouTube import, " + (dry ? "DRY RUN (nothing written; add --apply to import)" : "APPLIED"));
  L.push("Second Brain: state schema " + (r.sb.schemaVersion ?? "not given") + ", youtube.toml " + r.sb.config + ", vault notes " + r.sb.vault + " (" + r.sb.notesRoot + ")");
  L.push("NuzeHub database: " + (r.target.existed ? "existing, schema " + r.target.schemaBefore : "new") + (dry ? "" : " -> schema " + r.target.schemaAfter));
  L.push("");
  L.push("table              in SB/vault   " + (dry ? "would add" : "added") + "   same   kept (NuzeHub's own, untouched)");
  for (const [t, c] of Object.entries(r.tables)) {
    L.push(t.padEnd(18) + " " + String(c.source).padStart(11) + "   " + String(c.add).padStart(9) + "   " + String(c.same).padStart(4) + "   " + String(c.kept).padStart(4));
  }
  L.push("");
  L.push("queue (kept as it is, nothing re-queued or refetched): " + Object.entries(r.queue).filter(([, n]) => n > 0).map(([s, n]) => s + " " + n).join(", "));
  L.push("cooling down (kept): " + (r.coolingDown.length ? r.coolingDown.join(", ") : "none"));
  const n = r.notes;
  L.push("vault notes (read only, adopted in place): " + n.scanned + " scanned, " + n.linked + " linked (" + n.edited + " edited by you, kept), " + n.adopted + " adopted, " + n.relinked +
    " relinked, " + n.orphansAdopted + " adopted without a state row, " + n.duplicates + " duplicates left alone, " + n.missing + " missing (rewritten later from stored lines), " +
    n.channelNotes + " channel notes, " + n.other + " other files");
  L.push("settings: " + r.settings.global + " global, " + r.settings.channel + " per channel, " + r.settings.playlist + " per playlist; schedules written: 0 (every YTT schedule stays off)");
  for (const w of r.warnings) L.push("note: " + w);
  L.push((dry ? "would write " : "wrote ") + r.changes + " rows" + (dry ? "" : "; Second Brain and the vault were only read"));
  return L.join("\n");
}
