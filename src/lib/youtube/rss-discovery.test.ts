// Stage B2: native YouTube RSS discovery (parser, fetch, errors). MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import {
  buildFeedUrl,
  classifyHttp,
  decodeXmlEntities,
  dedupeVideos,
  discoverSources,
  fetchFeed,
  FeedParseError,
  FeedRefError,
  parseAtomFeed,
  scrubMessage,
  RSS_USER_AGENT,
  type FeedSource,
  type FeedResult,
} from "./rss-discovery.ts";

const fx = (name: string) => readFileSync(new URL("../../../fixtures/youtube-rss/" + name, import.meta.url), "utf8");
const brainJson = (name: string) => JSON.parse(fx(name)) as Array<Record<string, unknown>>;
const CH_A = "UCfixtureAlpha0000000000";
const CH_B = "UCfixtureBravo0000000000";
const PL = "PLfixturePlaylist00001";
const cid = (tag: string) => "UC" + tag.padEnd(22, "0");
const chan = (id: string): FeedSource => ({ kind: "channel", id });
const playlist = (id: string): FeedSource => ({ kind: "playlist", id });
const HEAD = '<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">';
const entryXml = (vid: string, title = "T " + vid, extra = "") =>
  "<entry><yt:videoId>" + vid + "</yt:videoId><yt:channelId>" + CH_A + "</yt:channelId><title>" + title + '</title><link rel="alternate" href="https://www.youtube.com/watch?v=' + vid + '"/><author><name>Fixture Alpha</name></author><published>2026-11-20T12:00:00+00:00</published>' + extra + "</entry>";
const feedXml = (...entries: string[]) => HEAD + "<title>Fixture</title>" + entries.join("") + "</feed>";

// --- loopback server ---------------------------------------------------------------------------------------------
type Route = { status?: number; type?: string; body?: string; delayMs?: number; stallBody?: boolean };
async function serve(routes: Record<string, Route>) {
  const hits: Array<{ method: string; url: string; ua: string }> = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    hits.push({ method: req.method || "", url: req.url || "", ua: String(req.headers["user-agent"] || "") });
    const r = routes[req.url || ""] ?? { status: 404, body: "<html><body>Not Found</body></html>", type: "text/html" };
    const send = () => {
      res.writeHead(r.status ?? 200, { "content-type": r.type ?? "application/atom+xml; charset=UTF-8" });
      if (r.stallBody) {
        res.write((r.body ?? "").slice(0, 20));
        return; // never ends: the client must time out
      }
      res.end(r.body ?? "");
    };
    if (r.delayMs) {
      const t = setTimeout(() => {
        timers.delete(t);
        send();
      }, r.delayMs);
      timers.add(t);
      res.on("close", () => {
        clearTimeout(t);
        timers.delete(t);
      });
    } else send();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const close = async () => {
    for (const t of timers) clearTimeout(t);
    server.closeAllConnections();
    await new Promise<void>((ok) => server.close(() => ok()));
  };
  return { base, hits, close };
}
const chanPath = (id: string) => "/feeds/videos.xml?channel_id=" + id;
const plPath = (id: string) => "/feeds/videos.xml?playlist_id=" + id;
const timeouts = () => (process.getActiveResourcesInfo ? process.getActiveResourcesInfo().filter((n) => n === "Timeout").length : 0);

// --- URLs ---------------------------------------------------------------------------------------------------------
test("feed URLs are Second Brain's two videos.xml URLs", () => {
  assert.equal(buildFeedUrl(chan(CH_A)), "https://www.youtube.com/feeds/videos.xml?channel_id=" + CH_A);
  assert.equal(buildFeedUrl(playlist(PL)), "https://www.youtube.com/feeds/videos.xml?playlist_id=" + PL);
  assert.equal(buildFeedUrl(chan(CH_A), "http://127.0.0.1:9/"), "http://127.0.0.1:9/feeds/videos.xml?channel_id=" + CH_A);
  for (const bad of [chan(""), chan("UCshort"), chan("PL" + "x".repeat(20)), playlist("UC" + "a".repeat(22)), playlist("PLx"), chan(CH_A + "&x=1"), { kind: "video", id: "abcdefghijk" } as unknown as FeedSource]) {
    assert.throws(() => buildFeedUrl(bad), FeedRefError);
  }
  for (const pre of ["PL", "UU", "LL", "FL", "OL", "RD"]) assert.doesNotThrow(() => buildFeedUrl(playlist(pre + "abcdefghij1234")));
});

// --- parsing --------------------------------------------------------------------------------------------------------
test("channel feed: every field, feed order, shorts, trimming, entities, CDATA, unicode", () => {
  const p = parseAtomFeed(fx("channel-alpha.xml"));
  assert.equal(p.skipped, 0);
  assert.deepEqual(p.videos.map((v) => v.videoId), ["vidAlpha004", "vidAlpha003", "vidAlpha002", "vidAlpha001"]);
  assert.equal(p.meta.title, "Fixture Alpha");
  assert.equal(p.meta.channelId, CH_A.slice(2));
  assert.equal(p.meta.playlistId, "");
  const v = p.videos[0];
  assert.equal(v.title, 'Q&A: Tom & Jerry\'s "big" day <live>');
  assert.equal(v.url, "https://www.youtube.com/watch?v=vidAlpha004");
  assert.equal(v.channelId, CH_A);
  assert.equal(v.channelTitle, "Fixture Alpha");
  assert.equal(v.publishedAt, "2026-12-01T18:30:00+00:00");
  assert.equal(v.updatedAt, "2026-12-02T09:00:00+00:00");
  assert.equal(v.published, "2026-12-01");
  assert.equal(v.description, "Line one\nLine two & more https://example.com/?a=1&b=2");
  assert.equal(v.thumbnailUrl, "https://i1.ytimg.com/vi/vidAlpha004/hqdefault.jpg");
  assert.equal(v.kind, "video");
  assert.equal(v.playlistId, null);
  assert.equal(p.videos[1].title, "Alpha three — café ☕ 日本語");
  assert.equal(p.videos[1].description, "Unicode title and CDATA text & more");
  assert.equal(p.videos[2].kind, "short");
  assert.equal(p.videos[2].url, "https://www.youtube.com/shorts/vidAlpha002");
  assert.equal(p.videos[3].title, "Alpha one"); // trimmed
  assert.equal(p.videos[3].published, "2026-10-01"); // date part as written, like Second Brain
});

test("playlist feed: entries of several channels, playlist id attached when asked", () => {
  const p = parseAtomFeed(fx("playlist-mixed.xml"), PL);
  assert.equal(p.meta.playlistId, PL);
  assert.equal(p.meta.title, "Fixture Mixed Playlist");
  assert.deepEqual(p.videos.map((v) => [v.videoId, v.channelId, v.channelTitle]), [
    ["vidBravo002", CH_B, "Fixture Bravo"],
    ["vidAlpha003", CH_A, "Fixture Alpha"],
    ["vidBravo001", CH_B, "Fixture Bravo"],
  ]);
  assert.ok(p.videos.every((v) => v.playlistId === PL));
});

test("empty feed: valid Atom with no entries gives no videos and no error", () => {
  const p = parseAtomFeed(fx("empty-channel.xml"));
  assert.deepEqual(p.videos, []);
  assert.equal(p.skipped, 0);
  assert.equal(p.meta.title, "Fixture Bravo");
  assert.deepEqual(parseAtomFeed(feedXml()).videos, []);
});

test("entries with a missing or invalid <yt:videoId> are skipped and counted (Second Brain's VIDEO_ID_RE)", () => {
  const noId = "<entry><title>no id</title></entry>";
  const emptyId = "<entry><yt:videoId>  </yt:videoId><title>empty</title></entry>";
  const shortId = entryXml("tooShort");
  const longId = entryXml("waytoolongid1");
  const badChar = entryXml("bad id 1234");
  const p = parseAtomFeed(feedXml(noId, emptyId, shortId, longId, badChar, entryXml("goodVideo01"), entryXml("-_aZ09_-AZ_")));
  assert.deepEqual(p.videos.map((v) => v.videoId), ["goodVideo01", "-_aZ09_-AZ_"]);
  assert.equal(p.skipped, 5);
});

test("entry without a link falls back to the watch URL; missing optional parts are empty strings", () => {
  const p = parseAtomFeed(feedXml("<entry><yt:videoId>noLinkVid01</yt:videoId></entry>"));
  const v = p.videos[0];
  assert.equal(v.url, "https://www.youtube.com/watch?v=noLinkVid01");
  assert.deepEqual([v.title, v.channelId, v.channelTitle, v.publishedAt, v.updatedAt, v.description, v.thumbnailUrl, v.published], ["", "", "", "", "", "", "", ""]);
  assert.equal(v.kind, "video");
});

test("only the alternate link counts (a related link before it is ignored)", () => {
  const e = '<entry><yt:videoId>altLinkVid1</yt:videoId><link rel="related" href="https://example.invalid/x"/><link rel="alternate" href="https://www.youtube.com/shorts/altLinkVid1"/></entry>';
  const v = parseAtomFeed(feedXml(e)).videos[0];
  assert.equal(v.url, "https://www.youtube.com/shorts/altLinkVid1");
  assert.equal(v.kind, "short");
});

test("duplicates: first occurrence wins and feed order is kept", () => {
  const dup = parseAtomFeed(feedXml(entryXml("dupVideo001", "first"), entryXml("otherVideo1"), entryXml("dupVideo001", "second")));
  assert.equal(dup.videos.length, 3);
  const d = dedupeVideos(dup.videos);
  assert.deepEqual(d.map((v) => [v.videoId, v.title]), [["dupVideo001", "first"], ["otherVideo1", "T otherVideo1"]]);
});

test("XML entities: predefined, decimal and hex references, in text and attributes", () => {
  assert.equal(decodeXmlEntities("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos; &#39;f&#39; &#x27;g&#x27; &#65;&#x42;&#x1F600;"), "a & b <c> \"d\" 'e' 'f' 'g' AB😀");
  assert.equal(decodeXmlEntities("&amp;lt;"), "&lt;"); // no double decoding
  assert.equal(decodeXmlEntities("plain"), "plain");
  for (const bad of ["&nbsp;", "&copy;", "AT&T", "a & b", "&#0;", "&#xD800;", "&#x110000;", "&amp", "&#;"]) assert.throws(() => decodeXmlEntities(bad), FeedParseError, bad);
  const p = parseAtomFeed(feedXml('<entry><yt:videoId>entityVid01</yt:videoId><title>&#x48;i &#33; &amp;amp; &lt;b&gt;</title><link rel="alternate" href="https://www.youtube.com/watch?v=entityVid01&amp;t=5s"/></entry>'));
  assert.equal(p.videos[0].title, "Hi ! &amp; <b>");
  assert.equal(p.videos[0].url, "https://www.youtube.com/watch?v=entityVid01&t=5s");
});

test("CDATA sections in titles and descriptions are taken literally; comments and processing instructions are ignored", () => {
  const e = "<entry><yt:videoId>cdataVid001</yt:videoId><title><![CDATA[1 < 2 && 3 > 2 &amp; <b>x</b>]]></title><!-- note --><?pi ignored?><media:group><media:description>a<![CDATA[ & b ]]>c</media:description></media:group></entry>";
  const v = parseAtomFeed(feedXml(e)).videos[0];
  assert.equal(v.title, "1 < 2 && 3 > 2 &amp; <b>x</b>");
  assert.equal(v.description, "a & b c");
});

test("namespaces are matched by URI, not by prefix; default namespace and custom prefixes both work", () => {
  const x =
    '<a:feed xmlns:a="http://www.w3.org/2005/Atom" xmlns:y="http://www.youtube.com/xml/schemas/2015" xmlns:m="http://search.yahoo.com/mrss/"><a:title>Prefixed</a:title><a:entry><y:videoId>prefixVid01</y:videoId><y:channelId>' +
    CH_A +
    '</y:channelId><a:title>Hello</a:title><a:author><a:name>Auth</a:name></a:author><m:group><m:thumbnail url="https://i.ytimg.com/vi/prefixVid01/hq.jpg"/></m:group></a:entry></a:feed>';
  const p = parseAtomFeed(x);
  assert.equal(p.meta.title, "Prefixed");
  assert.deepEqual([p.videos[0].videoId, p.videos[0].title, p.videos[0].channelTitle, p.videos[0].thumbnailUrl], ["prefixVid01", "Hello", "Auth", "https://i.ytimg.com/vi/prefixVid01/hq.jpg"]);
  // same local names in the wrong namespace are not entries
  assert.deepEqual(parseAtomFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry xmlns="urn:other"><videoId>wrongNsVid01</videoId></entry></feed>').videos, []);
});

test("bytes: UTF-8 multi-byte text and a BOM decode correctly", () => {
  const bytes = new TextEncoder().encode("\ufeff" + feedXml(entryXml("bytesVid001", "Zażółć gęślą jaźń — 😀")));
  assert.equal(parseAtomFeed(bytes).videos[0].title, "Zażółć gęślą jaźń — 😀");
});

test("malformed, truncated and non-feed bodies throw FeedParseError (kind bad-payload)", () => {
  const good = feedXml(entryXml("truncVid001"));
  const cases: Record<string, string> = {
    empty: "",
    whitespace: "  \n\t ",
    "not xml": "this is not xml",
    "truncated mid-tag": good.slice(0, good.indexOf("<author")),
    "truncated mid-entry": good.slice(0, good.indexOf("</entry>")),
    "truncated mid-attribute": good.slice(0, good.indexOf("href=") + 8),
    "mismatched close": HEAD + "<title>x</wrong></feed>",
    "unclosed root": HEAD + "<title>x</title>",
    "two roots": "<feed xmlns='http://www.w3.org/2005/Atom'/><feed xmlns='http://www.w3.org/2005/Atom'/>",
    "text after root": good + "trailing",
    "text before root": "junk" + good,
    "html page": "<!DOCTYPE html><html><head><title>404 Not Found</title></head><body><p>The requested URL was not found.<br></body></html>",
    "html consent page": "<html><body><form action='https://consent.youtube.com/s'><input type=hidden name=x value=1></form></body></html>",
    "bad entity": HEAD + "<title>AT&T</title></feed>",
    "undefined entity": HEAD + "<title>&nbsp;</title></feed>",
    "entity declaration": '<!DOCTYPE feed [<!ENTITY x "boom">]>' + good,
    "duplicate attribute": '<feed xmlns="http://www.w3.org/2005/Atom" a="1" a="2"/>',
    "unquoted attribute": '<feed xmlns="http://www.w3.org/2005/Atom" a=1/>',
    "unbound prefix": '<feed xmlns="http://www.w3.org/2005/Atom"><q:x/></feed>',
    "lt in attribute": '<feed xmlns="http://www.w3.org/2005/Atom" a="<"/>',
    "unterminated comment": HEAD + "<!-- never ends</feed>",
    "unterminated cdata": HEAD + "<title><![CDATA[never ends</title></feed>",
    "closing tag first": "</feed>",
  };
  for (const [name, body] of Object.entries(cases)) {
    assert.throws(() => parseAtomFeed(body), (e: unknown) => e instanceof FeedParseError && e.kind === "bad-payload", name);
  }
});

test("well-formed XML that is not an Atom feed is a bad payload, not an empty feed", () => {
  for (const body of ["<html xmlns='http://www.w3.org/1999/xhtml'><body>blocked</body></html>", "<feed><entry/></feed>", "<rss version='2.0'><channel/></rss>"]) {
    assert.throws(() => parseAtomFeed(body), /not an Atom feed/);
  }
});

test("deeply nested input is refused instead of blowing the stack", () => {
  assert.throws(() => parseAtomFeed(HEAD + "<a>".repeat(500) + "</a>".repeat(500) + "</feed>"), FeedParseError);
});

test("messages never carry key / token values", () => {
  assert.equal(scrubMessage("GET https://x.invalid/a?key=SECRET123&b=1 failed"), "GET https://x.invalid/a?key=[REDACTED]&b=1 failed");
  assert.equal(scrubMessage("Authorization: Bearer abc.DEF-123"), "Authorization: Bearer [REDACTED]");
});

// --- HTTP status classification (Second Brain's net.classify) ----------------------------------------------------
test("classifyHttp matches Second Brain: 429/bot check, 401/403, 404, others", () => {
  assert.equal(classifyHttp(429, "", "h").kind, "rate-limited");
  assert.equal(classifyHttp(200, "Our systems have detected unusual traffic", "h").kind, "rate-limited");
  assert.equal(classifyHttp(503, "Please confirm you are not a bot", "h").kind, "rate-limited");
  assert.equal(classifyHttp(403, "", "h").kind, "auth");
  assert.equal(classifyHttp(401, "", "h").kind, "auth");
  assert.equal(classifyHttp(403, "quota exceeded", "h").kind, "rate-limited");
  assert.equal(classifyHttp(404, "", "h").kind, "not-found");
  for (const s of [500, 502, 503]) assert.equal(classifyHttp(s, "oops", "h").kind, "http");
  assert.equal(classifyHttp(500, "", "h").status, 500);
});

// --- fetch against a real loopback server ---------------------------------------------------------------------
test("fetchFeed: a channel and a playlist feed over real HTTP; GET only, right URL, our user agent", async () => {
  const srv = await serve({ [chanPath(CH_A)]: { body: fx("channel-alpha.xml") }, [plPath(PL)]: { body: fx("playlist-mixed.xml") } });
  try {
    const a = await fetchFeed(chan(CH_A), { baseUrl: srv.base });
    assert.ok(a.ok);
    if (a.ok) {
      assert.equal(a.status, 200);
      assert.equal(a.videos.length, 4);
      assert.equal(a.url, srv.base + chanPath(CH_A));
      assert.equal(a.duplicates, 0);
      assert.ok(a.elapsedMs >= 0);
    }
    const p = await fetchFeed(playlist(PL), { baseUrl: srv.base });
    assert.ok(p.ok);
    if (p.ok) assert.ok(p.videos.every((v) => v.playlistId === PL));
    assert.deepEqual(srv.hits.map((h) => [h.method, h.url]), [["GET", chanPath(CH_A)], ["GET", plPath(PL)]]);
    assert.ok(srv.hits.every((h) => h.ua === RSS_USER_AGENT));
  } finally {
    await srv.close();
  }
});

test("fetchFeed: limit keeps the newest N before de-duplication", async () => {
  const body = feedXml(entryXml("dupVideo001", "a"), entryXml("dupVideo001", "b"), entryXml("otherVideo1"), entryXml("lastVideo01"));
  const srv = await serve({ [chanPath(CH_A)]: { body } });
  try {
    const r = await fetchFeed(chan(CH_A), { baseUrl: srv.base, limit: 2 });
    assert.ok(r.ok);
    if (r.ok) {
      assert.deepEqual(r.videos.map((v) => v.videoId), ["dupVideo001"]);
      assert.equal(r.duplicates, 1);
    }
    const all = await fetchFeed(chan(CH_A), { baseUrl: srv.base });
    if (all.ok) assert.deepEqual(all.videos.map((v) => v.videoId), ["dupVideo001", "otherVideo1", "lastVideo01"]);
  } finally {
    await srv.close();
  }
});

test("fetchFeed: empty feed over HTTP is ok with zero videos; empty body and HTML pages are bad payloads", async () => {
  const srv = await serve({
    [chanPath(CH_A)]: { body: fx("empty-channel.xml") },
    [chanPath(CH_B)]: { body: "" },
    [chanPath(cid("fixtureCharlie"))]: { body: "<!DOCTYPE html><html><body>consent<br></body></html>", type: "text/html" },
    [plPath(PL)]: { body: feedXml(entryXml("truncVid001")).slice(0, 200) },
  });
  try {
    const e = await fetchFeed(chan(CH_A), { baseUrl: srv.base });
    assert.ok(e.ok && e.videos.length === 0);
    for (const s of [chan(CH_B), chan(cid("fixtureCharlie")), playlist(PL)]) {
      const r = await fetchFeed(s, { baseUrl: srv.base });
      assert.ok(!r.ok);
      if (!r.ok) {
        assert.equal(r.error.kind, "bad-payload");
        assert.equal(r.error.status, 200);
      }
    }
  } finally {
    await srv.close();
  }
});

test("fetchFeed: HTTP errors 404 / 429 / 500 / 503 (and 403) come back typed, with the status", async () => {
  const ids = ["s404", "s429", "s500", "s503", "s403"].map((t) => cid("fixtureStatus" + t));
  const statuses = [404, 429, 500, 503, 403];
  const kinds = ["not-found", "rate-limited", "http", "http", "auth"];
  const routes: Record<string, Route> = {};
  ids.forEach((id, i) => (routes[chanPath(id)] = { status: statuses[i], body: "<html>nope</html>", type: "text/html" }));
  const srv = await serve(routes);
  try {
    for (let i = 0; i < ids.length; i++) {
      const r = await fetchFeed(chan(ids[i]), { baseUrl: srv.base });
      assert.ok(!r.ok, "status " + statuses[i]);
      if (!r.ok) {
        assert.equal(r.error.kind, kinds[i]);
        assert.equal(r.error.status, statuses[i]);
        assert.match(r.error.message, new RegExp("HTTP " + statuses[i]));
      }
    }
    const unknownPath = await fetchFeed(chan(cid("fixtureUnknown")), { baseUrl: srv.base });
    assert.ok(!unknownPath.ok && unknownPath.error.kind === "not-found");
  } finally {
    await srv.close();
  }
});

test("fetchFeed: a bot-check page on a 200 is not mistaken for a feed", async () => {
  const srv = await serve({ [chanPath(CH_A)]: { status: 200, body: "<html><body>unusual traffic from your computer network</body></html>", type: "text/html" } });
  try {
    const r = await fetchFeed(chan(CH_A), { baseUrl: srv.base });
    assert.ok(!r.ok && r.error.kind === "bad-payload");
  } finally {
    await srv.close();
  }
});

test("fetchFeed: a refused connection is unreachable, not a throw", async () => {
  const srv = await serve({});
  const base = srv.base;
  await srv.close(); // the port is now closed
  const r = await fetchFeed(chan(CH_A), { baseUrl: base, timeoutMs: 3000 });
  assert.ok(!r.ok);
  if (!r.ok) {
    assert.equal(r.error.kind, "unreachable");
    assert.equal(r.error.status, 0);
  }
});

test("fetchFeed: an injected fetch that throws is unreachable; one that never answers is aborted by the timeout", async () => {
  const boom = await fetchFeed(chan(CH_A), { fetchImpl: () => Promise.reject(new TypeError("fetch failed")) });
  assert.ok(!boom.ok && boom.error.kind === "unreachable");
  let sawSignal: AbortSignal | undefined;
  const hang = await fetchFeed(chan(CH_A), {
    timeoutMs: 50,
    fetchImpl: (_u, init) =>
      new Promise((_ok, fail) => {
        sawSignal = init.signal;
        init.signal.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError")));
      }),
  });
  assert.ok(!hang.ok && hang.error.kind === "timeout");
  assert.equal(sawSignal?.aborted, true);
});

test("fetchFeed: a slow reply over real HTTP times out cleanly (AbortController), fast, with no timers left behind", async () => {
  const before = timeouts();
  const srv = await serve({ [chanPath(CH_A)]: { body: fx("channel-alpha.xml"), delayMs: 3000 } });
  try {
    const t0 = Date.now();
    const r = await fetchFeed(chan(CH_A), { baseUrl: srv.base, timeoutMs: 150 });
    const took = Date.now() - t0;
    assert.ok(!r.ok);
    if (!r.ok) {
      assert.equal(r.error.kind, "timeout");
      assert.equal(r.error.status, 0);
      assert.match(r.error.message, /150 ms/);
    }
    assert.ok(took >= 140 && took < 2000, "returned after the timeout, not after the server: " + took + " ms");
  } finally {
    await srv.close();
  }
  assert.equal(timeouts(), before, "no timer handle left behind");
});

test("fetchFeed: headers arrive but the body stalls: the timeout still aborts the read", async () => {
  const srv = await serve({ [chanPath(CH_A)]: { body: fx("channel-alpha.xml"), stallBody: true } });
  try {
    const r = await fetchFeed(chan(CH_A), { baseUrl: srv.base, timeoutMs: 200 });
    assert.ok(!r.ok && r.error.kind === "timeout");
  } finally {
    await srv.close();
  }
});

test("fetchFeed: a feed over maxBytes is refused; the caller's own abort is reported, not hung", async () => {
  const srv = await serve({ [chanPath(CH_A)]: { body: fx("channel-alpha.xml") }, [chanPath(CH_B)]: { body: fx("empty-channel.xml"), delayMs: 3000 } });
  try {
    const big = await fetchFeed(chan(CH_A), { baseUrl: srv.base, maxBytes: 500 });
    assert.ok(!big.ok && big.error.kind === "too-large");
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 100);
    const r = await fetchFeed(chan(CH_B), { baseUrl: srv.base, timeoutMs: 5000, signal: ctl.signal });
    assert.ok(!r.ok && r.error.kind === "unreachable" && /aborted/.test(r.error.message));
    const pre = new AbortController();
    pre.abort();
    const r2 = await fetchFeed(chan(CH_B), { baseUrl: srv.base, signal: pre.signal });
    assert.ok(!r2.ok && /aborted/.test(r2.error.message));
  } finally {
    await srv.close();
  }
});

test("fetchFeed: offline mode refuses non-loopback hosts without touching fetch; a bad id never reaches fetch", async () => {
  let calls = 0;
  const spy = () => {
    calls++;
    return Promise.reject(new Error("must not be called"));
  };
  const off = await fetchFeed(chan(CH_A), { offline: true, fetchImpl: spy });
  assert.ok(!off.ok && off.error.kind === "offline");
  const bad = await fetchFeed(chan("nope"), { fetchImpl: spy });
  assert.ok(!bad.ok && bad.error.kind === "invalid-ref");
  assert.equal(calls, 0);
  const srv = await serve({ [chanPath(CH_A)]: { body: fx("channel-alpha.xml") } });
  try {
    const ok = await fetchFeed(chan(CH_A), { baseUrl: srv.base, offline: true });
    assert.ok(ok.ok, "loopback is allowed in offline mode");
  } finally {
    await srv.close();
  }
});

test("discoverSources: feed order kept, repeats fetched once, one failure does not stop the rest, pacing between feeds only", async () => {
  const srv = await serve({ [chanPath(CH_A)]: { body: fx("channel-alpha.xml") }, [plPath(PL)]: { body: fx("playlist-mixed.xml") } });
  const sleeps: number[] = [];
  try {
    const rs: FeedResult[] = await discoverSources([chan(CH_A), chan(CH_B), playlist(PL), chan(CH_A)], { baseUrl: srv.base, gapMs: 250, sleep: async (ms) => void sleeps.push(ms) });
    assert.deepEqual(rs.map((r) => r.source.id), [CH_A, CH_B, PL]);
    assert.deepEqual(rs.map((r) => r.ok), [true, false, true]); // CH_B has no route: 404
    assert.deepEqual(sleeps, [250, 250]);
    assert.equal(srv.hits.length, 3);
  } finally {
    await srv.close();
  }
});
