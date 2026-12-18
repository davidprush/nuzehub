/**
 * Modular Plan Stage B5: pure port of the Second Brain 1.6.8 note format (brainlib/frontmatter.py, vault.safe_filename,
 * brainlib/youtube/notes.py naming + render + check_note, captions.fmt_ts / fmt_duration, platforms.YT URLs) plus a reader
 * that turns a written note back into the row + lines that render it again byte for byte.
 *
 * No node:* imports and no I/O: the file side (paths, collisions, atomic writes) is note-writer.ts. Python's text rules are
 * followed where they differ from JavaScript's: str.strip()/re \s whitespace (Unicode), \d = any Unicode decimal digit,
 * \b = Unicode word boundary, slicing by code point, json.dumps(list) item separator ", ", sorted() by code point.
 *
 * Stage B9: renderNote can also keep the "## " sections David added (keepSections, see customSectionsOf); without them the
 * note is Second Brain's byte for byte. Used by the native engine (NUZEHUB_YT_ENGINE=native). MIT, David P. Rush <davidprush@gmail.com>
 */

// --- Python text helpers ----------------------------------------------------------------------------------------------------
/** The characters Python's str.isspace() (and re's \s on str) treat as whitespace. */
const PY_WS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const WS_RUN = new RegExp("[" + PY_WS + "]+", "g");
const WS_LEAD = new RegExp("^[" + PY_WS + "]+");
const WS_TRAIL = new RegExp("[" + PY_WS + "]+$");

export function pyStrip(s: string, chars?: string): string {
  if (chars === undefined) return s.replace(WS_LEAD, "").replace(WS_TRAIL, "");
  return pyRstrip(pyLstrip(s, chars), chars);
}
export function pyLstrip(s: string, chars?: string): string {
  if (chars === undefined) return s.replace(WS_LEAD, "");
  const set = new Set(Array.from(chars));
  const cps = Array.from(s);
  let i = 0;
  while (i < cps.length && set.has(cps[i])) i++;
  return cps.slice(i).join("");
}
export function pyRstrip(s: string, chars?: string): string {
  if (chars === undefined) return s.replace(WS_TRAIL, "");
  const set = new Set(Array.from(chars));
  const cps = Array.from(s);
  let j = cps.length;
  while (j > 0 && set.has(cps[j - 1])) j--;
  return cps.slice(0, j).join("");
}
function cpSlice(s: string, start: number, end?: number): string {
  return Array.from(s).slice(start, end).join("");
}
export function cmpCodePoints(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i].codePointAt(0) ?? 0) - (y[i].codePointAt(0) ?? 0);
    if (d) return d;
  }
  return x.length - y.length;
}
/** Python json.dumps(x, ensure_ascii=False) for a str. */
function pyJsonStr(s: string): string {
  return JSON.stringify(s);
}
/** Python str() of a value that came out of json.loads. */
function pyStr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (Array.isArray(v)) return "[" + v.map(pyRepr).join(", ") + "]";
  return String(v);
}
function pyRepr(v: unknown): string {
  if (typeof v === "string") {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    return q + v.replace(/\\/g, "\\\\").replace(new RegExp(q, "g"), "\\" + q).replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t") + q;
  }
  return pyStr(v);
}

// --- frontmatter.py -------------------------------------------------------------------------------------------------------------
export type MetaValue = string | string[];
export type Meta = Record<string, MetaValue>;
export const FM_ORDER = ["id", "title", "aliases", "created", "updated", "para", "tags", "privacy", "source", "source_kind", "source_tag", "device", "url", "summary",
  "takeaway", "actions", "status", "attachment", "attachment_id", "attachment_mime"];
const FM_SAFE = /^[A-Za-z0-9_][A-Za-z0-9_ ./@+-]*\n?$/; // Python's $ also matches before one trailing newline
const FM_RESERVED = new Set(["true", "false", "yes", "no", "null", "on", "off", "~"]);
const FM_KEY = new RegExp("^([A-Za-z0-9_-]+)[" + PY_WS + "]*:[" + PY_WS + "]?([^\\n]*)$");

export function newMeta(): Meta {
  return Object.create(null) as Meta;
}

/** frontmatter.split: (meta, body). Text without front matter gives ({}, text). */
export function splitFrontMatter(text: string): { meta: Meta; body: string } {
  if (!text.startsWith("---")) return { meta: newMeta(), body: text };
  const lines = text.split("\n");
  if (pyStrip(lines[0]) !== "---") return { meta: newMeta(), body: text };
  for (let i = 1; i < lines.length; i++) {
    const s = pyStrip(lines[i]);
    if (s === "---" || s === "...") {
      const meta = parseFrontMatter(lines.slice(1, i).join("\n"));
      const body = lines.slice(i + 1).join("\n").replace(/^\n+/, "");
      return { meta, body };
    }
  }
  return { meta: newMeta(), body: text };
}

function scalar(raw: string): MetaValue {
  let v = pyStrip(raw);
  if (v === "") return "";
  if (v[0] === '"') {
    try {
      const out: unknown = JSON.parse(v);
      return typeof out === "string" ? out : pyStr(out);
    } catch {
      return pyStrip(v, '"');
    }
  }
  if (v[0] === "'" && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
  if (v[0] === "[" && v.endsWith("]")) {
    try {
      const val: unknown = JSON.parse(v);
      if (Array.isArray(val)) return val.map((x) => (typeof x === "string" ? x : pyStr(x)));
    } catch {
      /* fall through to the loose list reader */
    }
    const inner = v.slice(1, -1);
    const items = inner.match(/"(?:[^"\\\n]|\\[^\n])*"|'[^']*'|[^,]+/g) ?? [];
    return items.filter((x) => pyStrip(x) !== "").map((x) => {
      const s = scalar(x);
      return typeof s === "string" ? s : pyStr(s);
    });
  }
  if (v.includes(" #")) v = pyRstrip(v.split(" #")[0]);
  return v;
}

/** frontmatter.parse (the subset Obsidian and NuzeHub use). */
export function parseFrontMatter(src: string): Meta {
  const meta = newMeta();
  let key: string | null = null;
  for (const raw of src.split("\n")) {
    if (!pyStrip(raw) || pyLstrip(raw).startsWith("#")) continue;
    if ((raw.startsWith(" ") || raw.startsWith("\t") || raw.startsWith("-")) && key !== null) {
      let item = pyStrip(raw);
      if (item.startsWith("- ")) item = item.slice(2);
      else if (item === "-") item = "";
      else continue;
      if (!Array.isArray(meta[key])) meta[key] = [];
      const s = scalar(item);
      (meta[key] as string[]).push(typeof s === "string" ? s : pyStr(s));
      continue;
    }
    const m = FM_KEY.exec(raw);
    if (!m) continue;
    key = m[1];
    meta[key] = pyStrip(m[2]) ? scalar(m[2]) : "";
  }
  return meta;
}

function fmtValue(v: MetaValue | null | undefined): string {
  if (Array.isArray(v)) return "[" + v.map((x) => pyJsonStr(String(x))).join(", ") + "]";
  const s = v === null || v === undefined ? "" : String(v);
  if (s === "") return '""';
  if (FM_SAFE.test(s) && !FM_RESERVED.has(s.toLowerCase()) && !s.endsWith(" ") && !s.includes(": ")) return s;
  return pyJsonStr(s);
}

/** frontmatter.dump: ORDER keys first, the rest sorted; empty values dropped (title kept, tags: [] kept). */
export function dumpFrontMatter(meta: Meta): string {
  const keys = [...FM_ORDER.filter((k) => k in meta), ...Object.keys(meta).filter((k) => !FM_ORDER.includes(k)).sort(cmpCodePoints)];
  const lines = ["---"];
  for (const k of keys) {
    const v = meta[k] as MetaValue | null | undefined;
    if (v === null || v === undefined || (v === "" && k !== "title")) continue;
    if (Array.isArray(v) && v.length === 0) {
      if (k === "tags") lines.push("tags: []");
      continue;
    }
    lines.push(k + ": " + fmtValue(v));
  }
  lines.push("---");
  return lines.join("\n") + "\n";
}

export function composeNote(meta: Meta, body: string): string {
  return dumpFrontMatter(meta) + "\n" + pyRstrip(body) + "\n";
}

// --- vault.safe_filename + notes.py names -------------------------------------------------------------------------------------
const BAD_CHARS = /[\\/:*?"<>|#^\[\]\x00-\x1f]/g;
const DATE_START = new RegExp("^(\\p{Nd}{4})[-_. ]?(\\p{Nd}{2})[-_. ]?(\\p{Nd}{2})(?![\\p{L}\\p{N}_])[" + PY_WS + "_.-]*", "u");
const MD_ESCAPE = /([\\\x60*_\[\]<>|^#])/g;

export function safeFilename(title: string, limit = 120): string {
  let name = pyStrip(pyStrip(title.replace(BAD_CHARS, " ")), ".");
  name = pyStrip(cpSlice(name.replace(WS_RUN, " "), 0, limit));
  return name || "Untitled";
}

/** No file or folder name starts with a date: a leading date moves to the end. */
export function noDateStart(name: string, fallback: string): string {
  const m = DATE_START.exec(name);
  if (!m) return name;
  const rest = pyStrip(name.slice(m[0].length), " -_.");
  const date = m[1] + "-" + m[2] + "-" + m[3];
  return rest ? rest + "-" + date : fallback + "-" + date;
}

export function safeName(name: string, fallback: string, limit = 120): string {
  let n = safeFilename(name || fallback, limit);
  n = noDateStart(n, fallback);
  return n && n !== "Untitled" ? n : fallback;
}

export function mdEscape(text: string): string {
  return text.replace(/\n/g, " ").replace(MD_ESCAPE, "\\$1");
}
export function mdUnescape(text: string): string {
  return text.replace(/\\([\\\x60*_\[\]<>|^#])/g, "$1");
}

export function anchor(idx: number): string {
  return "s" + String(Math.trunc(idx)).padStart(4, "0");
}

const p2 = (n: number): string => String(n).padStart(2, "0");
export function fmtTs(ms: number): string {
  const s = Math.floor(Math.max(0, Math.trunc(ms)) / 1000);
  return p2(Math.floor(s / 3600)) + ":" + p2(Math.floor((s % 3600) / 60)) + ":" + p2(s % 60);
}
export function fmtDuration(seconds: number | null | undefined): string {
  if (!seconds) return "";
  const t = Math.trunc(seconds);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h ? p2(h) + ":" + p2(m) + ":" + p2(s) : p2(m) + ":" + p2(s);
}
export function parseDurationText(text: string): number | null {
  if (!text) return null;
  const parts = text.split(":").map(Number);
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0) || null;
}
export function watchUrl(videoId: string, t?: number | null): string {
  const base = "https://www.youtube.com/watch?v=" + videoId;
  return t === undefined || t === null ? base : base + "&t=" + Math.trunc(t) + "s";
}
export function channelUrl(channelId: string): string {
  return "https://www.youtube.com/channel/" + channelId;
}

// --- notes.py render -----------------------------------------------------------------------------------------------------------
export const MANAGED = ["id", "title", "aliases", "created", "updated", "para", "tags", "privacy", "source", "url", "platform", "item_id", "channel", "channel_id",
  "channel_url", "video_id", "watch_url", "published", "duration", "transcript_source", "language", "captions", "fetched", "segments", "origin", "playlist", "playlist_id"];
export const BASE_TAGS = ["youtube", "transcript"];

/** The columns of a state.sqlite videos row that a note uses. */
export type NoteVideo = {
  video_id: string;
  title?: string | null;
  channel_id?: string | null;
  channel_title?: string | null;
  playlist_id?: string | null;
  published?: string | null;
  duration_s?: number | null;
  origin?: string | null;
  platform?: string | null;
  transcript_source?: string | null;
  language?: string | null;
  captions_kind?: string | null;
  fetched?: string | null;
  note_rel?: string | null;
  ulid?: string | null;
};
/** One stored line: B4 TranscriptSegment and state.sqlite segments rows both fit. */
export type NoteSegment = { idx: number; start_ms: number; text: string };

export type RenderArgs = {
  ulid: string;
  created: string;
  updated: string;
  fetched: string;
  chanLink: string;
  keepMeta: Meta;
  keepSummary: string;
  /** playlists.title for v.playlist_id ("" when unknown). */
  playlistTitle: string;
  /** Stage B9 (David's choice): the "## " sections David added himself, kept verbatim on a transcript update (customSectionsOf).
   * Absent / empty = Second Brain's exact note. */
  keepSections?: CustomSections;
};

/** Stage B9: user-added body sections, split by where they sat relative to "## Transcript". Each entry is the whole section
 * text (its "## " heading line and everything up to the next "## " heading), trailing whitespace removed. */
export type CustomSections = { before: string[]; after: string[] };

const isTranscriptHeading = (line: string): boolean => pyRstrip(line) === "## Transcript";
const isSummaryHeading = (line: string): boolean => pyRstrip(line) === "## Summary";

/** Stage B9: every "## " section of a note body except the ones NuzeHub writes ("## Summary", kept on its own, and
 * "## Transcript", regenerated), in order. Sections before "## Transcript" come back before it, the others after it. */
export function customSectionsOf(body: string): CustomSections {
  const out: CustomSections = { before: [], after: [] };
  const lines = universalNewlines(body).split("\n");
  let seenTranscript = false;
  let cur: string[] | null = null;
  let curIsOwn = false;
  const flush = (): void => {
    if (cur && !curIsOwn) {
      const text = pyRstrip(cur.join("\n"));
      if (text) (seenTranscript ? out.after : out.before).push(text);
    }
    cur = null;
  };
  for (const line of lines) {
    if (line.startsWith("## ")) {
      flush();
      if (isTranscriptHeading(line)) {
        seenTranscript = true;
        cur = [line];
        curIsOwn = true;
        continue;
      }
      cur = [line];
      curIsOwn = isSummaryHeading(line);
      continue;
    }
    if (cur) cur.push(line);
  }
  flush();
  return out;
}

export const isOneOff = (v: NoteVideo): boolean => ["one-off", "playlist"].includes(v.origin || "subscribed");

export function renderNote(v: NoteVideo, segs: readonly NoteSegment[], a: RenderArgs): string {
  const vid = v.video_id;
  const title = v.title || vid;
  const watch = watchUrl(vid);
  const oneOff = isOneOff(v);
  const tags = [...BASE_TAGS, ...(oneOff ? ["one-off"] : [])];
  const kept = a.keepMeta.tags;
  const keptList = Array.isArray(kept) ? kept : typeof kept === "string" ? Array.from(kept) : []; // Python iterates a str by character
  for (const t of keptList) {
    const low = String(t).toLowerCase();
    if (!tags.includes(low)) tags.push(low);
  }
  const meta = newMeta();
  for (const k of Object.keys(a.keepMeta)) if (!MANAGED.includes(k)) meta[k] = a.keepMeta[k];
  const safeTitle = safeName(title, vid);
  const privacy = a.keepMeta.privacy;
  Object.assign(meta, {
    id: a.ulid, title, aliases: safeTitle !== title ? [title] : [],
    created: a.created, updated: a.updated, para: "resources", tags,
    privacy: privacy && privacy.length ? privacy : "local", source: "youtube-transcripts",
    url: watch, platform: v.platform || "youtube", item_id: "youtube:" + vid,
    channel: v.channel_title || "", channel_id: v.channel_id || "",
    channel_url: v.channel_id ? channelUrl(v.channel_id) : "",
    video_id: vid, watch_url: watch, published: v.published || "",
    duration: fmtDuration(v.duration_s), transcript_source: v.transcript_source || "",
    language: v.language || "", captions: v.captions_kind || "", fetched: a.fetched,
    segments: String(segs.length), origin: v.origin || "subscribed",
  });
  if (v.playlist_id && oneOff) {
    meta.playlist_id = v.playlist_id;
    if (a.playlistTitle) meta.playlist = a.playlistTitle;
  }
  const head = ["# " + mdEscape(title), ""];
  const bits = ["**[\u25b6 Watch on YouTube](" + watch + ")**"];
  if (v.channel_title || v.channel_id) {
    const name = mdEscape(v.channel_title || String(v.channel_id));
    bits.push(a.chanLink ? "[[" + a.chanLink + "|" + name + "]]" : name);
  }
  if (meta.duration) bits.push(String(meta.duration));
  if (meta.published) bits.push("published " + String(meta.published));
  head.push(bits.join(" \u00b7 "), "");
  if (a.keepSummary) head.push("## Summary", "", pyStrip(a.keepSummary), "");
  for (const sec of a.keepSections?.before ?? []) head.push(...sec.split("\n"), "");
  const lines = ["## Transcript", ""];
  for (const s of segs) {
    const t = Math.floor(Math.trunc(s.start_ms) / 1000);
    lines.push("- [" + fmtTs(s.start_ms) + "](" + watchUrl(vid, t) + ") " + mdEscape(s.text) + " ^" + anchor(s.idx));
  }
  for (const sec of a.keepSections?.after ?? []) lines.push("", ...sec.split("\n"));
  return composeNote(meta, [...head, ...lines].join("\n"));
}

const SUMMARY_RE = new RegExp("^## Summary[" + PY_WS + "]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))", "m");
/** notes.py Writer._summary: the text of a "## Summary" section David wrote (kept on rewrite). */
export function summaryOf(body: string): string {
  const m = SUMMARY_RE.exec(body);
  return m ? pyStrip(m[1]) : "";
}

export function channelNoteText(v: NoteVideo, chanRel: string, name: string, ulid: string, t: string): string {
  const cid = v.channel_id || "";
  const meta = newMeta();
  Object.assign(meta, {
    id: ulid, title: v.channel_title || name, created: t, updated: t, para: "resources", tags: ["youtube", "youtube-channel"], privacy: "local",
    source: "youtube-transcripts", url: cid ? channelUrl(cid) : "", platform: "youtube", channel: v.channel_title || "", channel_id: cid,
  });
  const body = "# " + mdEscape(v.channel_title || name) + "\n\n" + (cid ? "[Channel on YouTube](" + channelUrl(cid) + ")\n\n" : "") +
    "\x60\x60\x60dataview\nTABLE published, duration, transcript_source\n" + 'FROM "' + chanRel + '"\nWHERE video_id\nSORT published DESC\n\x60\x60\x60\n';
  return composeNote(meta, body);
}

/** notes.py check_note: Obsidian / Dataview sanity check of a written note. */
export function checkNote(text: string): string[] {
  const problems: string[] = [];
  const { meta, body } = splitFrontMatter(text);
  if (!Object.keys(meta).length) problems.push("no front matter");
  for (const k of ["id", "title", "created", "updated", "para", "tags", "privacy", "source", "url", "channel_id", "video_id", "watch_url", "transcript_source", "language", "fetched"]) {
    const v = meta[k];
    if (v === undefined || v === "") problems.push("missing " + k);
  }
  if (!["local", "cloud-ok", "secret"].includes(String(meta.privacy ?? ""))) problems.push("bad privacy");
  const tags = meta.tags ?? [];
  if (!(tags.includes("youtube") && tags.includes("transcript"))) problems.push("tags must include youtube and transcript");
  if (!body.includes("## Transcript")) problems.push("no ## Transcript section");
  const lines = body.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/).filter((ln) => ln.startsWith("- ["));
  const pat = /^- \[\p{Nd}{2}:\p{Nd}{2}:\p{Nd}{2}\]\(https:\/\/www\.youtube\.com\/watch\?v=[0-9A-Za-z_-]{11}&t=\p{Nd}+s\) .* \^s\p{Nd}{4}$/u;
  const bad = lines.filter((ln) => !pat.test(ln));
  if (!lines.length) problems.push("no timestamp lines");
  if (bad.length) problems.push(bad.length + " malformed timestamp lines");
  if (/^WEBVTT|-->|"events"/m.test(body)) problems.push("raw caption markup in the note");
  return problems;
}

// --- reader -------------------------------------------------------------------------------------------------------------------
const LINE_RE = /^- \[(\d{2,}):(\d{2}):(\d{2})\]\((https:\/\/www\.youtube\.com\/watch\?v=([^&\s)]+)&t=(\d+)s)\) (.*) \^(s(\d{4,}))$/;

export type ReadSegment = { idx: number; anchor: string; start_ms: number; end_ms: number; t: number; url: string; text: string };
export type ReadNote = {
  meta: Meta;
  body: string;
  summary: string;
  /** The lines in B4 TranscriptSegment shape (start_ms at the note's 1 s resolution; end_ms = the next line's start). */
  segments: ReadSegment[];
  /** A videos row rebuilt from the front matter (enough to render the same note again). */
  video: NoteVideo;
  problems: string[];
};

/** Python's read_text (universal newlines): \r\n and \r become \n. */
export function universalNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function readNoteText(raw: string): ReadNote {
  const text = universalNewlines(raw);
  const { meta, body } = splitFrontMatter(text);
  const str = (k: string): string => {
    const v = meta[k];
    return typeof v === "string" ? v : "";
  };
  const segments: ReadSegment[] = [];
  for (const ln of body.split("\n")) {
    const m = LINE_RE.exec(ln);
    if (!m) continue;
    const t = Number(m[6]);
    segments.push({ idx: Number(m[9]), anchor: m[8], start_ms: t * 1000, end_ms: t * 1000, t, url: m[4], text: mdUnescape(m[7]) });
  }
  for (let i = 0; i < segments.length - 1; i++) segments[i].end_ms = Math.max(segments[i].start_ms, segments[i + 1].start_ms);
  const vid = str("video_id");
  const video: NoteVideo = {
    video_id: vid,
    title: str("title") || vid,
    channel_id: str("channel_id") || null,
    channel_title: str("channel"),
    playlist_id: str("playlist_id") || null,
    published: str("published") || null,
    duration_s: parseDurationText(str("duration")),
    origin: str("origin") || "subscribed",
    platform: str("platform") || "youtube",
    transcript_source: str("transcript_source") || null,
    language: str("language") || null,
    captions_kind: str("captions") || null,
    fetched: str("fetched") || null,
    ulid: str("id") || null,
  };
  return { meta, body, summary: summaryOf(body), segments, video, problems: checkNote(text) };
}
