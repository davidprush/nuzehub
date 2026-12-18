/**
 * Modular Plan Stage B2: native YouTube RSS discovery, pure TypeScript, SHADOW MODE ONLY.
 *
 * Reads a channel's or playlist's public Atom feed (https://www.youtube.com/feeds/videos.xml?channel_id=... or
 * ?playlist_id=...), parses it, and returns plain values. It matches Second Brain 1.6.8
 * (brainlib/youtube/discovery.py parse_rss + RssMethod, platforms.py rss_url, net.py classify):
 *   - same two feed URLs, same id shapes (UC + 22 chars, 11-char video ids, PL/UU/LL/FL/OL/RD playlist ids);
 *   - entries whose <yt:videoId> is not an 11-char id are skipped; feed order is kept; the optional limit is applied
 *     before de-duplication (first occurrence of a video id wins);
 *   - title / channel title / ids are trimmed; "published" is the date part (YYYY-MM-DD) of <published>;
 *   - kind is "short" when the alternate link is under /shorts/, else "video";
 *   - failures are typed like Second Brain's NetError kinds (rate-limited, auth, not-found, bad-payload, unreachable,
 *     offline) plus "timeout", "invalid-ref", "too-large", "http".
 *
 * Read-only by construction: no filesystem, no child processes, no env, no module state. The only I/O is one HTTP GET per
 * feed through fetch (injectable). Nothing here is wired into the YTT page, youtube.server.ts or the port yet.
 * Zero dependencies: it uses its own small XML reader (entities, CDATA, namespaces, well-formedness) instead of a library.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */

export const YT_FEED_BASE = "https://www.youtube.com";
/** Same user agent family as Second Brain; carries no personal data. */
export const RSS_USER_AGENT = "nuzehub-youtube-rss/1 (+personal, local-only)";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_BYTES = 2_000_000;

export const CHANNEL_ID_RE = /^UC[0-9A-Za-z_-]{22}$/;
export const VIDEO_ID_RE = /^[0-9A-Za-z_-]{11}$/;
export const PLAYLIST_ID_RE = /^(PL|UU|LL|FL|OL|RD)[0-9A-Za-z_-]{10,64}$/;

const NS_ATOM = "http://www.w3.org/2005/Atom";
const NS_YT = "http://www.youtube.com/xml/schemas/2015";
const NS_MEDIA = "http://search.yahoo.com/mrss/";
const LOOPBACK = ["127.0.0.1", "localhost", "::1", "[::1]"];

// --- types -------------------------------------------------------------------------------------------------------
export type FeedSource = { kind: "channel" | "playlist"; id: string };

export type FeedVideo = {
  videoId: string;
  title: string;
  /** The alternate link of the entry (watch or shorts URL); the watch URL when the entry has no link. */
  url: string;
  channelId: string;
  channelTitle: string;
  /** <published> exactly as the feed gives it (ISO 8601 with offset). */
  publishedAt: string;
  /** <updated> exactly as the feed gives it. */
  updatedAt: string;
  /** media:group / media:description ("" when absent). */
  description: string;
  /** media:group / media:thumbnail @url ("" when absent). */
  thumbnailUrl: string;
  /** Second Brain's "published": the first 10 characters of <published> (YYYY-MM-DD, "" when unknown). */
  published: string;
  kind: "video" | "short";
  /** The playlist id for entries read from a playlist feed, else null. */
  playlistId: string | null;
};

export type FeedErrorKind =
  | "invalid-ref"
  | "offline"
  | "timeout"
  | "unreachable"
  | "rate-limited"
  | "auth"
  | "not-found"
  | "http"
  | "bad-payload"
  | "too-large";

export type FeedError = { kind: FeedErrorKind; message: string; /** HTTP status, 0 when there was none. */ status: number };

export type FeedMeta = { title: string; id: string; channelId: string; playlistId: string; updatedAt: string; publishedAt: string };

export type ParsedFeed = {
  meta: FeedMeta;
  /** Valid entries in feed order (not de-duplicated). */
  videos: FeedVideo[];
  /** Entries dropped because <yt:videoId> was missing or not an 11-char id. */
  skipped: number;
};

export type FeedResult =
  | { ok: true; source: FeedSource; url: string; status: number; meta: FeedMeta; videos: FeedVideo[]; skipped: number; duplicates: number; elapsedMs: number }
  | { ok: false; source: FeedSource; url: string; error: FeedError; elapsedMs: number };

export type FetchLike = (url: string, init: { method: "GET"; headers: Record<string, string>; signal: AbortSignal; redirect: "follow" }) => Promise<Response>;

export type FetchFeedOptions = {
  /** Feed host; defaults to https://www.youtube.com. Tests point it at a loopback server. */
  baseUrl?: string;
  timeoutMs?: number;
  maxBytes?: number;
  /** Keep only the newest N entries (before de-duplication), like Second Brain's limit. 0 or absent = all. */
  limit?: number;
  /** Like Second Brain's SB_YT_OFFLINE=1: refuse every non-loopback host. */
  offline?: boolean;
  fetchImpl?: FetchLike;
  userAgent?: string;
  /** Caller cancellation; reported as kind "unreachable" with message "aborted". */
  signal?: AbortSignal;
};

export type DiscoverOptions = FetchFeedOptions & {
  /** Pause between feeds, ms (polite pacing like Second Brain's throttle). Default 1000; never before the first feed. */
  gapMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

// --- URLs and refs -----------------------------------------------------------------------------------------------
export class FeedRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedRefError";
  }
}

export function isValidSource(source: FeedSource): boolean {
  if (!source || typeof source.id !== "string") return false;
  if (source.kind === "channel") return CHANNEL_ID_RE.test(source.id);
  if (source.kind === "playlist") return PLAYLIST_ID_RE.test(source.id);
  return false;
}

/** The feed URL for a channel or playlist (Second Brain's rss_url). Throws FeedRefError for a bad id. */
export function buildFeedUrl(source: FeedSource, baseUrl: string = YT_FEED_BASE): string {
  if (!isValidSource(source)) throw new FeedRefError("not a channel or playlist id: " + String(source && source.id).slice(0, 40));
  const key = source.kind === "channel" ? "channel_id" : "playlist_id";
  return baseUrl.replace(/\/+$/, "") + "/feeds/videos.xml?" + key + "=" + encodeURIComponent(source.id);
}

/** A stable key for a source ("channel:UC..." / "playlist:PL..."). */
export function sourceKey(source: FeedSource): string {
  return source.kind + ":" + source.id;
}

// --- small XML reader --------------------------------------------------------------------------------------------
export class FeedParseError extends Error {
  readonly kind: FeedErrorKind = "bad-payload";
  constructor(message: string) {
    super(message);
    this.name = "FeedParseError";
  }
}

type XNode = { q: string; local: string; ns: string; attrs: Record<string, string>; children: XNode[]; text: string };

const MAX_DEPTH = 64;
const NAME_RE = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
const ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z_][\w.-]*));/g;
const PREDEFINED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function isXmlChar(cp: number): boolean {
  return cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff);
}

/** Decode the five predefined entities and numeric references; anything else with an ampersand is malformed. */
export function decodeXmlEntities(raw: string): string {
  if (raw.indexOf("&") === -1) return raw;
  if (raw.replace(ENTITY_RE, "").indexOf("&") !== -1) throw new FeedParseError("rss: not XML (bad entity)");
  return raw.replace(ENTITY_RE, (_m, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name !== undefined) {
      const v = PREDEFINED[name];
      if (v === undefined) throw new FeedParseError("rss: not XML (undefined entity)");
      return v;
    }
    const cp = hex !== undefined ? parseInt(hex, 16) : parseInt(dec as string, 10);
    if (!Number.isFinite(cp) || !isXmlChar(cp)) throw new FeedParseError("rss: not XML (bad character reference)");
    return String.fromCodePoint(cp);
  });
}

function parseXml(input: string): XNode {
  const s = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const n = s.length;
  let i = 0;
  let root: XNode | null = null;
  const stack: XNode[] = [];
  const scopes: Array<Record<string, string>> = [{ xml: "http://www.w3.org/XML/1998/namespace" }];
  const bad = (why: string): never => {
    throw new FeedParseError("rss: not XML (" + why + ")");
  };
  const isWs = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r";
  const skipWs = () => {
    while (i < n && isWs(s[i])) i++;
  };

  // XML declaration, only at the very start.
  if (s.startsWith("<?xml") && (isWs(s[5] || "") || s[5] === "?")) {
    const end = s.indexOf("?>", 5);
    if (end === -1) bad("unterminated declaration");
    i = end + 2;
  }

  while (i < n) {
    if (s[i] !== "<") {
      const j = s.indexOf("<", i);
      const end = j === -1 ? n : j;
      const raw = s.slice(i, end);
      if (stack.length === 0) {
        if (raw.trim() !== "") bad(root ? "content after the root element" : "text before the root element");
      } else {
        const top = stack[stack.length - 1];
        const text = decodeXmlEntities(raw);
        if (top.children.length === 0) top.text += text;
      }
      i = end;
      continue;
    }
    if (s.startsWith("<!--", i)) {
      const end = s.indexOf("-->", i + 4);
      if (end === -1) bad("unterminated comment");
      i = end + 3;
      continue;
    }
    if (s.startsWith("<![CDATA[", i)) {
      if (stack.length === 0) bad("CDATA outside the root element");
      const end = s.indexOf("]]>", i + 9);
      if (end === -1) bad("unterminated CDATA");
      const top = stack[stack.length - 1];
      if (top.children.length === 0) top.text += s.slice(i + 9, end);
      i = end + 3;
      continue;
    }
    if (s.startsWith("<?", i)) {
      const end = s.indexOf("?>", i + 2);
      if (end === -1) bad("unterminated processing instruction");
      i = end + 2;
      continue;
    }
    if (s.startsWith("<!DOCTYPE", i)) {
      if (root || stack.length) bad("misplaced DOCTYPE");
      // Skip the declaration; custom entities are never expanded (no entity expansion attacks).
      let depth = 0;
      let j = i + 9;
      for (; j < n; j++) {
        const c = s[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      if (j >= n) bad("unterminated DOCTYPE");
      if (/<!ENTITY/i.test(s.slice(i, j))) bad("entity declarations are not supported");
      i = j + 1;
      continue;
    }
    if (s.startsWith("</", i)) {
      const end = s.indexOf(">", i + 2);
      if (end === -1) bad("truncated closing tag");
      const name = s.slice(i + 2, end).trim();
      const top = stack[stack.length - 1];
      if (!top) return bad("closing tag with no open element");
      if (name !== top.q) bad("mismatched closing tag");
      stack.pop();
      scopes.pop();
      i = end + 1;
      continue;
    }
    if (s.startsWith("<!", i)) bad("unsupported markup declaration");
    // start tag
    let j = i + 1;
    while (j < n && !isWs(s[j]) && s[j] !== ">" && s[j] !== "/") j++;
    const qname = s.slice(i + 1, j);
    if (!NAME_RE.test(qname)) bad("bad element name");
    const attrs: Record<string, string> = {};
    const nsDecl: Record<string, string> = {};
    let selfClose = false;
    for (;;) {
      while (j < n && isWs(s[j])) j++;
      if (j >= n) bad("truncated tag");
      if (s[j] === ">") {
        j++;
        break;
      }
      if (s[j] === "/") {
        if (s[j + 1] !== ">") bad("stray slash in tag");
        selfClose = true;
        j += 2;
        break;
      }
      const a0 = j;
      while (j < n && !isWs(s[j]) && s[j] !== "=" && s[j] !== ">" && s[j] !== "/") j++;
      const aname = s.slice(a0, j);
      if (!NAME_RE.test(aname)) bad("bad attribute name");
      while (j < n && isWs(s[j])) j++;
      if (s[j] !== "=") bad("attribute without a value");
      j++;
      while (j < n && isWs(s[j])) j++;
      const q = s[j];
      if (q !== '"' && q !== "'") bad("unquoted attribute value");
      const vEnd = s.indexOf(q, j + 1);
      if (vEnd === -1) bad("unterminated attribute value");
      const rawVal = s.slice(j + 1, vEnd);
      if (rawVal.indexOf("<") !== -1) bad("'<' in attribute value");
      const val = decodeXmlEntities(rawVal);
      j = vEnd + 1;
      if (aname === "xmlns") nsDecl[""] = val;
      else if (aname.startsWith("xmlns:")) nsDecl[aname.slice(6)] = val;
      else {
        if (Object.prototype.hasOwnProperty.call(attrs, aname)) bad("duplicate attribute");
        attrs[aname] = val;
      }
      if (j < n && !isWs(s[j]) && s[j] !== ">" && s[j] !== "/") bad("no space between attributes");
    }
    if (stack.length === 0 && root) bad("more than one root element");
    if (stack.length >= MAX_DEPTH) bad("nested too deep");
    const scope = Object.assign({}, scopes[scopes.length - 1], nsDecl);
    const colon = qname.indexOf(":");
    const prefix = colon === -1 ? "" : qname.slice(0, colon);
    const local = colon === -1 ? qname : qname.slice(colon + 1);
    let ns = "";
    if (prefix === "") ns = scope[""] || "";
    else if (Object.prototype.hasOwnProperty.call(scope, prefix)) ns = scope[prefix];
    else bad("unbound namespace prefix");
    const node: XNode = { q: qname, local, ns, attrs, children: [], text: "" };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else root = node;
    i = j;
    if (!selfClose) {
      stack.push(node);
      scopes.push(scope);
    }
  }
  if (stack.length) bad("truncated document");
  if (!root) bad("no root element");
  return root as XNode;
}

const kids = (n: XNode, ns: string, local: string): XNode[] => n.children.filter((c) => c.ns === ns && c.local === local);
const kid = (n: XNode | undefined, ns: string, local: string): XNode | undefined => (n ? kids(n, ns, local)[0] : undefined);
const textOf = (n: XNode | undefined): string => (n ? n.text : "");

/** Second Brain's _date: the first 10 characters (YYYY-MM-DD); "" when unknown. */
export function dateOnly(s: string): string {
  return s ? s.slice(0, 10) : "";
}

/** Parse one YouTube Atom feed body. Throws FeedParseError (kind "bad-payload") for an empty, malformed or non-Atom body. */
export function parseAtomFeed(body: string | Uint8Array, playlistId: string | null = null): ParsedFeed {
  const text = typeof body === "string" ? body : new TextDecoder("utf-8").decode(body);
  if (!text.trim()) throw new FeedParseError("rss: empty body");
  const root = parseXml(text);
  if (root.ns !== NS_ATOM || root.local !== "feed") throw new FeedParseError("rss: not an Atom feed");
  const meta: FeedMeta = {
    title: textOf(kid(root, NS_ATOM, "title")).trim(),
    id: textOf(kid(root, NS_ATOM, "id")).trim(),
    channelId: textOf(kid(root, NS_YT, "channelId")).trim(),
    playlistId: textOf(kid(root, NS_YT, "playlistId")).trim(),
    updatedAt: textOf(kid(root, NS_ATOM, "updated")).trim(),
    publishedAt: textOf(kid(root, NS_ATOM, "published")).trim(),
  };
  const videos: FeedVideo[] = [];
  let skipped = 0;
  for (const e of kids(root, NS_ATOM, "entry")) {
    const videoId = textOf(kid(e, NS_YT, "videoId")).trim();
    if (!VIDEO_ID_RE.test(videoId)) {
      skipped++;
      continue;
    }
    const link = kids(e, NS_ATOM, "link").find((l) => l.attrs.rel === "alternate");
    const href = link ? link.attrs.href || "" : "";
    const group = kid(e, NS_MEDIA, "group");
    const published = textOf(kid(e, NS_ATOM, "published")).trim();
    videos.push({
      videoId,
      title: textOf(kid(e, NS_ATOM, "title")).trim(),
      url: href || "https://www.youtube.com/watch?v=" + videoId,
      channelId: textOf(kid(e, NS_YT, "channelId")).trim(),
      channelTitle: textOf(kid(kid(e, NS_ATOM, "author"), NS_ATOM, "name")).trim(),
      publishedAt: published,
      updatedAt: textOf(kid(e, NS_ATOM, "updated")).trim(),
      description: textOf(kid(group, NS_MEDIA, "description")).trim(),
      thumbnailUrl: (kid(group, NS_MEDIA, "thumbnail")?.attrs.url || "").trim(),
      published: dateOnly(published),
      kind: href.indexOf("/shorts/") !== -1 ? "short" : "video",
      playlistId,
    });
  }
  return { meta, videos, skipped };
}

/** Keep the first occurrence of each video id, in feed order (Second Brain's _filter de-duplication). */
export function dedupeVideos(videos: FeedVideo[]): FeedVideo[] {
  const seen = new Set<string>();
  const out: FeedVideo[] = [];
  for (const v of videos) {
    if (seen.has(v.videoId)) continue;
    seen.add(v.videoId);
    out.push(v);
  }
  return out;
}

// --- errors ------------------------------------------------------------------------------------------------------
const SCRUB: Array<[RegExp, string]> = [
  [/([?&](?:key|access_token|refresh_token|code|client_secret|token)=)[^&\s"']+/gi, "$1[REDACTED]"],
  [/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]"],
  [/\bya29\.[A-Za-z0-9._-]+/g, "[REDACTED]"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]"],
];

/** Remove token / key values from a message before it is shown or stored. */
export function scrubMessage(text: string): string {
  let out = text;
  for (const [re, rep] of SCRUB) out = out.replace(re, rep);
  return out;
}

/** Second Brain's net.classify: HTTP status (+ the first 400 bytes of the body) to a typed error. */
export function classifyHttp(status: number, bodyHead: string, where: string): FeedError {
  const t = bodyHead.slice(0, 400).toLowerCase();
  if (status === 429 || t.includes("unusual traffic") || (t.includes("confirm you") && t.includes("bot"))) {
    return { kind: "rate-limited", message: where + ": HTTP " + status + " (rate limited or bot check)", status };
  }
  if (status === 401 || status === 403) {
    if (t.includes("quota")) return { kind: "rate-limited", message: where + ": HTTP " + status + " quota exceeded", status };
    return { kind: "auth", message: where + ": HTTP " + status, status };
  }
  if (status === 404) return { kind: "not-found", message: where + ": HTTP 404", status };
  return { kind: "http", message: where + ": HTTP " + status, status };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function failed(source: FeedSource, url: string, started: number, kind: FeedErrorKind, message: string, status = 0): FeedResult {
  return { ok: false, source, url, error: { kind, message: scrubMessage(message), status }, elapsedMs: Math.round(performance.now() - started) };
}

type Body = { kind: "ok"; bytes: Uint8Array } | { kind: "too-large" };

async function readBody(res: Response, maxBytes: number): Promise<Body> {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length > maxBytes ? { kind: "too-large" } : { kind: "ok", bytes: buf };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { kind: "too-large" };
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return { kind: "ok", bytes: out };
}

/**
 * Fetch and parse one feed. Never throws: every failure comes back as { ok: false, error } with a typed kind.
 * One GET, one AbortController covering connect, headers and body; the timer is always cleared.
 */
export async function fetchFeed(source: FeedSource, options: FetchFeedOptions = {}): Promise<FeedResult> {
  const started = performance.now();
  const base = options.baseUrl || YT_FEED_BASE;
  let url: string;
  try {
    url = buildFeedUrl(source, base);
  } catch (e) {
    return failed(source, "", started, "invalid-ref", e instanceof Error ? e.message : "bad source");
  }
  const host = hostOf(url);
  if (options.offline && !LOOPBACK.includes(host)) return failed(source, url, started, "offline", "offline mode: refused " + host);

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const doFetch: FetchLike = options.fetchImpl ?? ((u, init) => fetch(u, init));
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  const outer = options.signal;
  const onOuter = () => ctl.abort();
  if (outer) {
    if (outer.aborted) ctl.abort();
    else outer.addEventListener("abort", onOuter, { once: true });
  }
  const why = (e: unknown): FeedResult => {
    if (timedOut) return failed(source, url, started, "timeout", host + ": no answer within " + timeoutMs + " ms");
    if (outer && outer.aborted) return failed(source, url, started, "unreachable", host + ": aborted");
    const cause = e instanceof Error ? (e as Error & { cause?: { code?: string; message?: string } }).cause : undefined;
    const detail = (cause && (cause.code || cause.message)) || (e instanceof Error ? e.message : String(e));
    return failed(source, url, started, "unreachable", host + ": " + detail);
  };
  try {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "GET",
        headers: { "User-Agent": options.userAgent || RSS_USER_AGENT, Accept: "application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5" },
        signal: ctl.signal,
        redirect: "follow",
      });
    } catch (e) {
      return why(e);
    }
    if (res.status >= 400) {
      let head = "";
      try {
        const b = await readBody(res, 400);
        head = b.kind === "ok" ? new TextDecoder("utf-8").decode(b.bytes) : "";
      } catch (e) {
        if (timedOut) return why(e);
      }
      const err = classifyHttp(res.status, head, host);
      return failed(source, url, started, err.kind, err.message, err.status);
    }
    let body: Body;
    try {
      body = await readBody(res, maxBytes);
    } catch (e) {
      return why(e);
    }
    if (body.kind === "too-large") return failed(source, url, started, "too-large", host + ": feed larger than " + maxBytes + " bytes", res.status);
    let parsed: ParsedFeed;
    try {
      parsed = parseAtomFeed(body.bytes, source.kind === "playlist" ? source.id : null);
    } catch (e) {
      if (e instanceof FeedParseError) return failed(source, url, started, "bad-payload", e.message, res.status);
      throw e;
    }
    const limited = options.limit && options.limit > 0 ? parsed.videos.slice(0, options.limit) : parsed.videos;
    const videos = dedupeVideos(limited);
    return {
      ok: true,
      source,
      url,
      status: res.status,
      meta: parsed.meta,
      videos,
      skipped: parsed.skipped,
      duplicates: limited.length - videos.length,
      elapsedMs: Math.round(performance.now() - started),
    };
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener("abort", onOuter);
  }
}

/** Fetch several feeds one after another (polite pacing), in the order given; repeated sources are fetched once. */
export async function discoverSources(sources: FeedSource[], options: DiscoverOptions = {}): Promise<FeedResult[]> {
  const gapMs = options.gapMs ?? 1000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const seen = new Set<string>();
  const out: FeedResult[] = [];
  for (const source of sources) {
    const key = sourceKey(source);
    if (seen.has(key)) continue;
    seen.add(key);
    if (out.length > 0 && gapMs > 0) await sleep(gapMs);
    out.push(await fetchFeed(source, options));
  }
  return out;
}
