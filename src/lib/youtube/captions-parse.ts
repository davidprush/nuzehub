/**
 * Modular Plan Stage B4: YouTube caption parsing, cleaning and track choice. Pure TypeScript, SHADOW MODE ONLY.
 *
 * A line-for-line port of Second Brain 1.6.8 brainlib/youtube/captions.py (parse, detect, clean_text, dedupe_rolling,
 * pick, fmt_ts) plus transcript_dict's segment shape (transcripts.py) and notes.py anchor():
 *   - formats: WebVTT, SRT, JSON3, timedtext XML (format 1 <text start dur>, srv3 <p t d>, TTML <p begin end>);
 *   - clean_text: strip tags, then decode HTML entities, drop zero-width spaces, NBSP -> space, collapse whitespace;
 *   - XML bodies are decoded once by the XML reader and once more by clean_text (YouTube double-escapes, as ET + html.unescape);
 *   - dedupe_rolling: the rolling repeat lines of auto-captions are kept once, at the time they first appeared (last 3 lines);
 *     overlapping cues end where the next line starts;
 *   - an empty, unknown or text-less body is a CaptionError (a failure of that method, never "no captions");
 *   - pick: manual track in a preferred language, then auto in a preferred language, then any manual, then any auto.
 *
 * No node:* imports, no I/O, no module state. Nothing in NuzeHub calls this yet.
 * MIT, David P. Rush <davidprush@gmail.com>
 */

export class CaptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptionError";
  }
}

/** captions.py Segment: end_ms is null when the source gave no duration and no later line closed it. */
export type Segment = { start_ms: number; end_ms: number | null; text: string };
export type CaptionFormat = "vtt" | "srt" | "json3" | "xml" | "ttml" | "srv3" | "srv1" | "";

const TAG_RE = /<[^>]*>/g;
const TS_RE = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
const SPACE_RE = /\s+/g;

function tsMs(s: string): number {
  const m = TS_RE.exec(s);
  if (!m) throw new CaptionError("bad timestamp " + JSON.stringify(s.slice(0, 20)));
  const h = m[1] ? parseInt(m[1], 10) : 0;
  return ((h * 60 + parseInt(m[2], 10)) * 60 + parseInt(m[3], 10)) * 1000 + parseInt(m[4].padEnd(3, "0").slice(0, 3), 10);
}

// --- entities (html.unescape for the names captions actually carry, plus every numeric form) ----------------------------
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", laquo: "\u00ab", raquo: "\u00bb", bull: "\u2022",
  middot: "\u00b7", copy: "\u00a9", reg: "\u00ae", trade: "\u2122", deg: "\u00b0", euro: "\u20ac", pound: "\u00a3",
  yen: "\u00a5", cent: "\u00a2", sect: "\u00a7", para: "\u00b6", times: "\u00d7", divide: "\u00f7", plusmn: "\u00b1",
  frac12: "\u00bd", frac14: "\u00bc", frac34: "\u00be", iexcl: "\u00a1", iquest: "\u00bf", shy: "\u00ad", zwj: "\u200d",
  zwnj: "\u200c", lrm: "\u200e", rlm: "\u200f", thinsp: "\u2009", ensp: "\u2002", emsp: "\u2003", sharp: "\u266f", sung: "\u266a",
  aacute: "\u00e1", eacute: "\u00e9", iacute: "\u00ed", oacute: "\u00f3", uacute: "\u00fa", agrave: "\u00e0", egrave: "\u00e8",
  ccedil: "\u00e7", ntilde: "\u00f1", uuml: "\u00fc", ouml: "\u00f6", auml: "\u00e4", szlig: "\u00df", Eacute: "\u00c9",
  Aacute: "\u00c1", Ntilde: "\u00d1", Uuml: "\u00dc", Ouml: "\u00d6", Auml: "\u00c4", ecirc: "\u00ea", acirc: "\u00e2", ocirc: "\u00f4",
};
// Python html.unescape maps these C1 code points the way browsers do (HTML5 "numeric character reference" table).
const C1: Record<number, number> = { 0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178 };

function codePoint(n: number): string {
  if (Object.hasOwn(C1, n)) return String.fromCodePoint(C1[n]);
  if (!Number.isFinite(n) || n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return "\ufffd";
  return String.fromCodePoint(n);
}

/** html.unescape for numeric references (with or without ';') and the named set above (';' required, as for most HTML5 names). */
export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[A-Za-z][A-Za-z0-9]{1,31};)/g, (all, ref: string) => {
    if (ref[0] === "#") {
      const body = ref.endsWith(";") ? ref.slice(1, -1) : ref.slice(1);
      const n = body[0] === "x" || body[0] === "X" ? parseInt(body.slice(1), 16) : parseInt(body, 10);
      return codePoint(n);
    }
    const name = ref.slice(0, -1);
    return Object.hasOwn(NAMED, name) ? NAMED[name] : all;
  });
}

/** captions.py clean_text: tags out, entities decoded, zero-width spaces dropped, NBSP -> space, whitespace collapsed. */
export function cleanText(s: string): string {
  let t = String(s).replace(TAG_RE, "");
  t = decodeEntities(t).replace(/\u200b/g, "").replace(/\u00a0/g, " ");
  return t.replace(SPACE_RE, " ").trim();
}

/**
 * Cues of a WebVTT / SRT body. Deliberate difference from captions.py: a cue ends at a truly EMPTY line (the WebVTT rule), not
 * at a line holding only spaces. YouTube's auto-caption VTT puts a " " line right under the first cue's timing line; splitting
 * there (as captions.py does) drops the first spoken line of every auto-caption transcript. A timing line inside a block still
 * starts a new cue (and a bare SRT number or blank line just before it is not text), so loosely separated SRT keeps working.
 */
function cuesVttSrt(text: string): Segment[] {
  const out: Segment[] = [];
  const blocks = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split(/\n\n+/);
  for (const b of blocks) {
    const lines = b.split("\n");
    const arrows: number[] = [];
    lines.forEach((ln, i) => {
      if (ln.includes("-->")) arrows.push(i);
    });
    for (let k = 0; k < arrows.length; k++) {
      const idx = arrows[k];
      let stop = k + 1 < arrows.length ? arrows[k + 1] : lines.length;
      if (k + 1 < arrows.length) while (stop > idx + 1 && (!lines[stop - 1].trim() || /^\s*\d+\s*$/.test(lines[stop - 1]))) stop--;
      const cut = lines[idx].indexOf("-->");
      const start = tsMs(lines[idx].slice(0, cut));
      const end = tsMs(lines[idx].slice(cut + 3).trim().split(" ")[0]);
      const body = lines.slice(idx + 1, stop).filter((ln) => ln.trim()).map(cleanText).filter((ln) => ln);
      if (body.length) out.push({ start_ms: start, end_ms: end, text: body.join("\n") });
    }
  }
  return out;
}

function toInt(v: unknown, what: string): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new CaptionError("bad " + what);
  return Math.trunc(n);
}

function cuesJson3(data: unknown): Segment[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new CaptionError("caption JSON is not an object");
  const out: Segment[] = [];
  const events = (data as { events?: unknown }).events;
  if (!Array.isArray(events)) return out;
  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    const segs = (ev as { segs?: unknown }).segs;
    if (!Array.isArray(segs) || segs.length === 0) continue;
    const t = cleanText(segs.map((s) => (s && typeof s === "object" && (s as { utf8?: unknown }).utf8 != null ? String((s as { utf8: unknown }).utf8) : "")).join(""));
    if (!t) continue;
    const e = ev as { tStartMs?: unknown; dDurationMs?: unknown };
    const start = e.tStartMs === undefined ? 0 : toInt(e.tStartMs, "tStartMs");
    const dur = e.dDurationMs;
    out.push({ start_ms: start, end_ms: dur !== undefined && dur !== null ? start + toInt(dur, "dDurationMs") : null, text: t });
  }
  return out;
}

function secondsMs(v: string): number {
  const s = v.trim();
  if (s.includes(":")) return tsMs(s.includes(".") || s.includes(",") ? s : s + ".000");
  if (s.endsWith("ms")) return Math.trunc(Number(s.slice(0, -2)));
  const n = Number(s.endsWith("s") ? s.slice(0, -1) : s);
  if (!Number.isFinite(n) || s === "") throw new CaptionError("bad time " + JSON.stringify(s.slice(0, 20)));
  return pyRound(n * 1000);
}
/** Python round(): halves go to the even neighbour. */
function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// --- a small, strict XML reader (well-formedness like xml.etree: matched tags, quoted attributes, the 5 XML entities) -----
type XNode = { tag: string; attrs: Record<string, string>; children: Array<XNode | string> };

function xmlDecode(s: string, where: string): string {
  return s.replace(/&(#[0-9]+|#x[0-9a-fA-F]+|[A-Za-z][\w.-]*);|&/g, (all, ref: string | undefined) => {
    if (ref === undefined) throw new CaptionError("caption XML does not parse: bare & in " + where);
    if (ref[0] === "#") {
      const n = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(n) || n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new CaptionError("caption XML does not parse: bad character reference");
      return String.fromCodePoint(n);
    }
    const x: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (Object.hasOwn(x, ref)) return x[ref];
    throw new CaptionError("caption XML does not parse: undefined entity &" + ref.slice(0, 20) + ";");
  });
}

const NAME = "[A-Za-z_][\\w.:-]*";
const ATTR_RE = new RegExp("\\s+(" + NAME + ")\\s*=\\s*(\"[^\"<]*\"|'[^'<]*')", "y");

export function parseXml(text: string): XNode {
  let i = 0;
  const n = text.length;
  const fail = (why: string): never => {
    throw new CaptionError("caption XML does not parse: " + why);
  };
  const stack: XNode[] = [];
  let root: XNode | null = null;
  const pushText = (s: string) => {
    if (!s) return;
    if (!stack.length) {
      if (s.trim()) fail("text outside the root element");
      return;
    }
    stack[stack.length - 1].children.push(s);
  };
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt < 0) {
      pushText(xmlDecode(text.slice(i), "text"));
      break;
    }
    if (lt > i) pushText(xmlDecode(text.slice(i, lt), "text"));
    if (text.startsWith("<?", lt)) {
      const e = text.indexOf("?>", lt + 2);
      if (e < 0) fail("unclosed processing instruction");
      i = e + 2;
    } else if (text.startsWith("<!--", lt)) {
      const e = text.indexOf("-->", lt + 4);
      if (e < 0) fail("unclosed comment");
      i = e + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      const e = text.indexOf("]]>", lt + 9);
      if (e < 0) fail("unclosed CDATA");
      if (!stack.length) fail("CDATA outside the root element");
      stack[stack.length - 1].children.push(text.slice(lt + 9, e));
      i = e + 3;
    } else if (text.startsWith("<!DOCTYPE", lt) || text.startsWith("<!doctype", lt)) {
      if (root || stack.length) fail("misplaced DOCTYPE");
      const e = text.indexOf(">", lt);
      if (e < 0) fail("unclosed DOCTYPE");
      if (text.slice(lt, e).includes("[")) fail("DOCTYPE with an internal subset is not accepted");
      i = e + 1;
    } else if (text.startsWith("</", lt)) {
      const m = new RegExp("</(" + NAME + ")\\s*>", "y");
      m.lastIndex = lt;
      const mm = m.exec(text);
      if (!mm) fail("bad closing tag");
      const top = stack.pop();
      if (!top || top.tag !== mm![1]) fail("mismatched tag </" + mm![1] + ">");
      i = lt + mm![0].length;
    } else {
      const m = new RegExp("<(" + NAME + ")", "y");
      m.lastIndex = lt;
      const mm = m.exec(text);
      if (!mm) fail("not well-formed");
      const node: XNode = { tag: mm![1], attrs: {}, children: [] };
      let j = lt + mm![0].length;
      for (;;) {
        ATTR_RE.lastIndex = j;
        const a = ATTR_RE.exec(text);
        if (!a) break;
        if (Object.hasOwn(node.attrs, a[1])) fail("duplicate attribute " + a[1]);
        node.attrs[a[1]] = xmlDecode(a[2].slice(1, -1), "attribute").replace(/[\t\n\r]/g, " ");
        j = ATTR_RE.lastIndex;
      }
      while (j < n && /\s/.test(text[j])) j++;
      let selfClose = false;
      if (text.startsWith("/>", j)) {
        selfClose = true;
        j += 2;
      } else if (text[j] === ">") j += 1;
      else fail("not well-formed (bad attribute or unclosed tag <" + node.tag + ">)");
      if (stack.length) stack[stack.length - 1].children.push(node);
      else if (root) fail("junk after the document element");
      else root = node;
      if (!selfClose) stack.push(node);
      i = j;
    }
  }
  if (stack.length) fail("unclosed <" + stack[stack.length - 1].tag + ">");
  if (!root) fail("no element found");
  return root as XNode;
}

const local = (tag: string) => {
  const k = tag.lastIndexOf(":");
  return k >= 0 ? tag.slice(k + 1) : tag;
};

/** captions.py _text_of: element text with <br/> as a space. */
function textOf(el: XNode): string {
  let s = "";
  for (const c of el.children) s += typeof c === "string" ? c : local(c.tag) === "br" ? " " : textOf(c);
  return s;
}

function* iterXml(el: XNode): Generator<XNode> {
  yield el;
  for (const c of el.children) if (typeof c !== "string") yield* iterXml(c);
}

function cuesXml(text: string): Segment[] {
  const root = parseXml(text);
  const out: Segment[] = [];
  for (const el of iterXml(root)) {
    const tag = local(el.tag);
    const a = el.attrs;
    let start: number;
    let end: number | null;
    if (tag === "text" && Object.hasOwn(a, "start")) {
      start = secondsMs(a.start);
      end = Object.hasOwn(a, "dur") ? start + secondsMs(a.dur) : null;
    } else if (tag === "p" && Object.hasOwn(a, "t")) {
      start = toInt(a.t, "t");
      end = Object.hasOwn(a, "d") ? start + toInt(a.d, "d") : null;
    } else if (tag === "p" && Object.hasOwn(a, "begin")) {
      start = secondsMs(a.begin);
      end = Object.hasOwn(a, "end") ? secondsMs(a.end) : null;
    } else continue;
    const t = cleanText(textOf(el).replace(/\n/g, " "));
    if (t) out.push({ start_ms: start, end_ms: end, text: t });
  }
  return out;
}

/** captions.py detect. */
export function detectFormat(body: string): CaptionFormat {
  const s = body.replace(/^[\ufeff \t\r\n]+/, "");
  if (s.startsWith("WEBVTT")) return "vtt";
  if (s.startsWith("{")) return "json3";
  if (s.startsWith("<")) return "xml";
  if (/^\d+\s*\n\s*\d/.test(s) && s.includes("-->")) return "srt";
  return "";
}

/** captions.py dedupe_rolling (mutates nothing it was given). */
export function dedupeRolling(cues: readonly Segment[]): Segment[] {
  const out: Segment[] = [];
  const recent: string[] = [];
  for (const c of cues) {
    for (const raw of c.text.split("\n")) {
      const line = raw.trim();
      if (!line || recent.slice(-3).includes(line)) continue;
      out.push({ start_ms: c.start_ms, end_ms: c.end_ms, text: line });
      recent.push(line);
    }
  }
  for (let i = 0; i < out.length - 1; i++) {
    const nxt = out[i + 1].start_ms;
    const end = out[i].end_ms;
    if (end === null || end > nxt) out[i].end_ms = Math.max(out[i].start_ms, nxt);
  }
  return out;
}

/** captions.py parse: raw caption body -> cleaned segments. Throws CaptionError on an empty, unknown or text-less body. */
export function parseCaptions(body: string | Uint8Array | null | undefined, fmt: CaptionFormat | string = ""): Segment[] {
  const text = body instanceof Uint8Array ? new TextDecoder("utf-8").decode(body) : body;
  if (typeof text !== "string" || !text.trim()) throw new CaptionError("empty caption body");
  const kind = fmt || detectFormat(text);
  let cues: Segment[];
  if (kind === "vtt" || kind === "srt") cues = cuesVttSrt(text);
  else if (kind === "json3") {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new CaptionError("caption JSON does not parse");
    }
    cues = cuesJson3(data);
  } else if (kind === "xml" || kind === "ttml" || kind === "srv3" || kind === "srv1") cues = cuesXml(text);
  else throw new CaptionError("unknown caption format");
  const segs = dedupeRolling(cues);
  if (!segs.length) throw new CaptionError("caption body has no text");
  return segs;
}

// --- track choice --------------------------------------------------------------------------------------------------------
export type Track<R = unknown> = { lang: string; auto: boolean; ref?: R; name?: string };

function langRank(lang: string, prefs: readonly string[]): number | null {
  const lo = lang.toLowerCase();
  for (let i = 0; i < prefs.length; i++) if (lo === prefs[i].toLowerCase()) return i * 2;
  for (let i = 0; i < prefs.length; i++) if (lo.split("-")[0] === prefs[i].toLowerCase().split("-")[0]) return i * 2 + 1;
  return null;
}
function cmpKey(a: [number, number, number, string], b: [number, number, number, string]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0;
}

/** captions.py pick. preferManual=false (a NuzeHub setting, default true = Second Brain) swaps the manual / auto groups. */
export function pickTrack<R>(tracks: Iterable<Track<R>>, prefs: readonly string[], preferManual = true): Track<R> | null {
  let best: Track<R> | null = null;
  let bestKey: [number, number, number, string] | null = null;
  const first = (prefs[0] ?? "en").toLowerCase();
  for (const t of tracks) {
    const r = langRank(t.lang, prefs);
    const translated = t.lang.includes("-") && t.auto && t.lang.toLowerCase().endsWith("-" + first);
    const manualFirst = preferManual ? !t.auto : t.auto;
    const group = r !== null ? (manualFirst ? 0 : 1) : manualFirst ? 2 : 3;
    const key: [number, number, number, string] = [group, r !== null ? r : 999, translated ? 1 : 0, t.lang];
    if (bestKey === null || cmpKey(key, bestKey) < 0) {
      best = t;
      bestKey = key;
    }
  }
  return best;
}

// --- NuzeHub's TranscriptSegment (types.ts) = Second Brain transcript_dict's segment rows ------------------------------------
export type CaptionSegment = { idx: number; anchor: string; start_ms: number; end_ms: number; t: number; url: string; text: string };

/** notes.py anchor(): "s0042" (the note line carries it as the Obsidian block id "^s0042"). */
export function anchorFor(idx: number): string {
  return "s" + String(Math.trunc(idx)).padStart(4, "0");
}
/** platforms.py YT.watch_url(video_id, t). */
export function watchUrl(videoId: string, t?: number): string {
  const base = "https://www.youtube.com/watch?v=" + videoId;
  return t === undefined ? base : base + "&t=" + Math.trunc(t) + "s";
}
/** notes.py line form: "- [HH:MM:SS](watch url&t=Ns) text ^s0042" uses this clock. */
export function fmtTs(ms: number): string {
  const s = Math.floor(Math.max(0, Math.trunc(ms)) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
}

/**
 * Segments -> TranscriptSegment rows exactly as transcript_dict builds them (idx from 0 in order, anchor sNNNN, t = whole
 * seconds of start, url = watch URL at t). end_ms: types.ts wants a number, so a line Second Brain stores with end None
 * (the very last line of a body without durations) gets end_ms = start_ms.
 */
export function toTranscriptSegments(videoId: string, segs: readonly Segment[]): CaptionSegment[] {
  return segs.map((s, idx) => {
    const t = Math.floor(s.start_ms / 1000);
    return { idx, anchor: anchorFor(idx), start_ms: s.start_ms, end_ms: s.end_ms ?? s.start_ms, t, url: watchUrl(videoId, t), text: s.text };
  });
}
