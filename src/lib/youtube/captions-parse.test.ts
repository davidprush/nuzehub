// Stage B4: caption parser, cleaning and track choice vs Second Brain 1.6.8 captions.py. MIT, David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  CaptionError, anchorFor, cleanText, decodeEntities, dedupeRolling, detectFormat, fmtTs, parseCaptions, parseXml, pickTrack, toTranscriptSegments, watchUrl,
  type Segment,
} from "./captions-parse.ts";

const FX = new URL("../../../fixtures/youtube-captions/", import.meta.url);
const fx = (name: string) => readFileSync(new URL(name, FX), "utf8");
const sb = (name: string) => JSON.parse(fx("expected/" + name));
const asRows = (segs: Segment[]) => segs.map((s) => [s.start_ms, s.end_ms, s.text]);
const SB_PARSE = sb("parse.sb.json") as { fixtures: Record<string, { format: string; segments: Array<[number, number | null, string]> }>; corrupt: { bodies: Record<string, string>; results: Record<string, { ok: boolean; segments?: unknown[] }> } };

// --- every fixture body parses exactly as Second Brain's own parser parses it --------------------------------------------------
for (const name of Object.keys(SB_PARSE.fixtures).filter((n) => n !== "auto-rolling.vtt")) {
  test("same segments as Second Brain 1.6.8 captions.parse: " + name, () => {
    const body = fx(name);
    assert.equal(detectFormat(body), SB_PARSE.fixtures[name].format);
    assert.deepEqual(asRows(parseCaptions(body)), SB_PARSE.fixtures[name].segments);
  });
}

test("deliberate difference on YouTube auto-caption VTT: the first spoken line keeps its real start (captions.py splits cues at the ' ' line and only sees it in the next snapshot cue)", () => {
  const want = SB_PARSE.fixtures["auto-rolling.vtt"].segments;
  const got = asRows(parseCaptions(fx("auto-rolling.vtt")));
  assert.deepEqual(got.map((r) => r[2]), want.map((r) => r[2]), "same lines, same order");
  assert.deepEqual(got.slice(1), want.slice(1), "every later line identical");
  assert.deepEqual(want[0].slice(0, 1), [2869]);
  assert.deepEqual(got[0], [160, 2869, "so today we're looking at"]);
});

test("loosely separated SRT (whitespace-only separator lines) still splits into cues", () => {
  const srt = "1\n00:00:01,000 --> 00:00:02,000\nfirst\n \n2\n00:00:02,000 --> 00:00:03,000\nsecond\n";
  assert.deepEqual(asRows(parseCaptions(srt)), [[1000, 2000, "first"], [2000, 3000, "second"]]);
});

test("corrupt / empty / unknown bodies: same accept-or-reject answer as Second Brain, always a CaptionError (never 'no captions')", () => {
  const { bodies, results } = SB_PARSE.corrupt;
  assert.ok(Object.keys(bodies).length >= 12);
  for (const [k, body] of Object.entries(bodies)) {
    if (results[k].ok) assert.deepEqual(asRows(parseCaptions(body)), results[k].segments, k);
    else assert.throws(() => parseCaptions(body), (e: unknown) => e instanceof CaptionError, k);
  }
  assert.throws(() => parseCaptions(null), CaptionError);
  assert.throws(() => parseCaptions(new Uint8Array()), CaptionError);
});

test("bytes are decoded as UTF-8 like str bodies", () => {
  const body = fx("manual.vtt");
  assert.deepEqual(parseCaptions(new TextEncoder().encode(body)), parseCaptions(body));
});

test("explicit format wins over detection (yt-dlp hands the file extension)", () => {
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhello\n";
  assert.deepEqual(asRows(parseCaptions("\ufeff" + vtt, "vtt")), [[1000, 2000, "hello"]]);
  assert.throws(() => parseCaptions(vtt, "json3"), CaptionError);
  assert.throws(() => parseCaptions(vtt, "weird"), CaptionError);
});

// --- cleaning rules ---------------------------------------------------------------------------------------------------------------------
test("json3: segments joined, entities decoded, tags stripped, NBSP / zero-width / runs of spaces cleaned, empty events dropped", () => {
  const segs = parseCaptions(fx("manual.json3"));
  const texts = segs.map((s) => s.text);
  assert.equal(texts[0], "Welcome back to the channel & thanks for watching.");
  assert.equal(texts[1], "Today we look at three things:");
  assert.equal(texts[2], "markets, maps and weather");
  assert.equal(texts[3], "Caf\u00e9 owners said \"it's busy\" \u2014 really busy.");
  assert.equal(texts[4], "[Music]");
  assert.equal(segs.length, 5);
  assert.equal(segs[4].end_ms, null);
});

test("WebVTT auto-captions: inline <c> word timings removed, rolling repeat lines kept once at first appearance, snapshot cues dropped", () => {
  const segs = parseCaptions(fx("auto-rolling.vtt"));
  assert.deepEqual(segs.map((s) => s.text), ["so today we're looking at", "the weather across Europe", "and the markets & news"]);
  assert.deepEqual(segs.map((s) => s.start_ms), [160, 2879, 5440]);
  // an overlapping line ends where the next one starts
  assert.equal(segs[0].end_ms, 2869);
  assert.ok(segs.every((s, i) => i === segs.length - 1 || (s.end_ms as number) <= segs[i + 1].start_ms));
});

test("WebVTT manual: cue ids, NOTE blocks and settings ignored; voice / bold tags stripped; multi-line cues become separate lines; Unicode kept", () => {
  const segs = parseCaptions(fx("manual.vtt"));
  const texts = segs.map((s) => s.text);
  assert.equal(texts[0], "Welcome to the evening brief.");
  assert.equal(texts[1], "Two lines here,");
  assert.equal(texts[2], "and the second one & more.");
  assert.equal(segs[1].start_ms, segs[2].start_ms);
  assert.equal(texts[3], "\u00dcn\u00efc\u00f8d\u00e9 \u2014 na\u00efve caf\u00e9, \u65e5\u672c\u8a9e, emoji \ud83c\udf0d");
  assert.equal(texts[4], "<not a tag> spacedout");
  assert.equal(segs[5].start_ms, 3723004);
  assert.equal(segs[5].end_ms, 3725600);
});

test("timedtext format 1: double-escaped entities decoded twice (XML, then HTML), newlines folded, empty lines dropped, decoded '<b>' text kept", () => {
  const segs = parseCaptions(fx("timedtext.xml"));
  assert.deepEqual(segs.map((s) => s.text), ["Hello & welcome", "it's a \"test\" of line breaks", "caf\u00e9 <b> tags > stay", "no duration at the end"]);
  assert.deepEqual(segs.map((s) => s.start_ms), [420, 2520, 7005, 9500]);
  assert.equal(segs[3].end_ms, null);
});

test("srv3 <p t d>: <s> spans joined, <br/> as a space, rolling repeat dropped, decoded markup stripped like clean_text", () => {
  const segs = parseCaptions(fx("srv3.xml"));
  assert.deepEqual(segs.map((s) => s.text), ["Good morning everyone", "let's begin with the news", "quietly ending"]);
});

test("TTML <p begin end>: clock, seconds, milliseconds and comma times; namespaces ignored", () => {
  const segs = parseCaptions(fx("ttml.xml"));
  assert.deepEqual(asRows(segs), [[1000, 3500, "First line second part"], [3500, 6000, "Seconds with an s"], [6000, 8250, "Milliseconds & commas"], [9000, 11000, "No fraction"]]);
});

test("cleanText / decodeEntities: numeric (decimal, hex, no semicolon), C1 remap, named, unknown names kept", () => {
  assert.equal(decodeEntities("&#39;&#x27;&#39 &amp;&lt;&gt;&quot;&apos;"), "'''" + " &<>\"'");
  assert.equal(decodeEntities("&#150;&#x92;"), "\u2013\u2019");
  assert.equal(decodeEntities("&hellip;&mdash;&nbsp;"), "\u2026\u2014\u00a0");
  assert.equal(decodeEntities("&notarealentity; & alone"), "&notarealentity; & alone");
  assert.equal(cleanText("  <font color=\"#fff\">a</font>\u200b \u00a0 b\n\tc  "), "a b c");
  assert.equal(cleanText("&lt;i&gt;x&lt;/i&gt;"), "<i>x</i>");
});

test("dedupeRolling: only the last three lines count as repeats; end of a line = start of the next when cues overlap", () => {
  const cues: Segment[] = [
    { start_ms: 0, end_ms: 5000, text: "a\nb" },
    { start_ms: 1000, end_ms: 6000, text: "b\nc" },
    { start_ms: 2000, end_ms: null, text: "d" },
    { start_ms: 3000, end_ms: 3500, text: "e" },
    { start_ms: 4000, end_ms: 4500, text: "a" },
  ];
  const out = dedupeRolling(cues);
  assert.deepEqual(out.map((s) => s.text), ["a", "b", "c", "d", "e", "a"]);
  assert.deepEqual(out.map((s) => s.end_ms), [0, 1000, 2000, 3000, 3500, 4500]);
  assert.equal(cues[0].end_ms, 5000, "input not mutated");
});

test("the XML reader is strict like xml.etree and refuses DOCTYPE internal subsets (no entity expansion)", () => {
  assert.throws(() => parseXml("<a><b></a>"), CaptionError);
  assert.throws(() => parseXml("<a x=1></a>"), CaptionError);
  assert.throws(() => parseXml("<a x=\"1\" x=\"2\"></a>"), CaptionError);
  assert.throws(() => parseXml("<a>&bogus;</a>"), CaptionError);
  assert.throws(() => parseXml("<a>R&D</a>"), CaptionError);
  assert.throws(() => parseXml("<!DOCTYPE a [<!ENTITY x \"boom\">]><a>&x;</a>"), CaptionError);
  assert.throws(() => parseXml(""), CaptionError);
  const root = parseXml("<?xml version=\"1.0\"?><!-- c --><a k='v &amp; w'><![CDATA[<raw>]]><b/>t</a>");
  assert.equal(root.tag, "a");
  assert.equal(root.attrs.k, "v & w");
  assert.deepEqual(root.children.map((c) => (typeof c === "string" ? c : c.tag)), ["<raw>", "b", "t"]);
});

// --- track choice --------------------------------------------------------------------------------------------------------------------------
const PICK = sb("pick.sb.json") as Array<{ tracks: Array<[string, boolean]>; langs: string[]; sb: [string, boolean] | null }>;
test("track choice: same pick as Second Brain captions.pick on " + PICK.length + " cases (manual > auto in a preferred language > any manual > any auto; no machine translation first)", () => {
  for (const c of PICK) {
    const got = pickTrack(c.tracks.map(([lang, auto]) => ({ lang, auto })), c.langs);
    assert.deepEqual(got ? [got.lang, got.auto] : null, c.sb, JSON.stringify(c.tracks) + " " + c.langs.join(","));
  }
});

test("preferManual=false (a NuzeHub setting) prefers the auto track within the preferred language, still before other languages", () => {
  const tracks = [{ lang: "en", auto: false }, { lang: "en", auto: true }, { lang: "de", auto: true }];
  assert.deepEqual(pickTrack(tracks, ["en"], true), { lang: "en", auto: false });
  assert.deepEqual(pickTrack(tracks, ["en"], false), { lang: "en", auto: true });
  assert.deepEqual(pickTrack([{ lang: "de", auto: false }, { lang: "fr", auto: true }], ["en"], false), { lang: "fr", auto: true });
});

// --- the TranscriptSegment shape (types.ts) = Second Brain transcript_dict + notes.py anchors ---------------------------------------------
test("toTranscriptSegments: idx from 0, anchor sNNNN, t = whole seconds, watch URL at t, end_ms filled for the last line", () => {
  const segs = toTranscriptSegments("abcdefghijk", parseCaptions(fx("timedtext.xml")));
  assert.deepEqual(segs[0], { idx: 0, anchor: "s0000", start_ms: 420, end_ms: 2520, t: 0, url: "https://www.youtube.com/watch?v=abcdefghijk&t=0s", text: "Hello & welcome" });
  assert.equal(segs[3].anchor, "s0003");
  assert.equal(segs[3].t, 9);
  assert.equal(segs[3].end_ms, 9500);
  const keys = ["idx", "anchor", "start_ms", "end_ms", "t", "url", "text"];
  for (const s of segs) assert.deepEqual(Object.keys(s), keys);
});

test("each segment renders as a valid Second Brain note line (notes.py check_note pattern) with the ^sNNNN block id", () => {
  const PAT = /^- \[\d{2}:\d{2}:\d{2}\]\(https:\/\/www\.youtube\.com\/watch\?v=[0-9A-Za-z_-]{11}&t=\d+s\) .* \^s\d{4}$/;
  const segs = toTranscriptSegments("abcdefghijk", parseCaptions(fx("manual.vtt")));
  for (const s of segs) assert.match("- [" + fmtTs(s.start_ms) + "](" + s.url + ") " + s.text + " ^" + s.anchor, PAT);
  assert.equal(anchorFor(42), "s0042");
  assert.equal(anchorFor(12345), "s12345");
  assert.equal(fmtTs(3723004), "01:02:03");
  assert.equal(fmtTs(-5), "00:00:00");
  assert.equal(watchUrl("abcdefghijk"), "https://www.youtube.com/watch?v=abcdefghijk");
});

// --- hygiene ---------------------------------------------------------------------------------------------------------------------------------
const here = new URL(".", import.meta.url).pathname;
test("the pure modules (parse, chain, shadow) import no node:* module and only their siblings", () => {
  for (const f of ["captions-parse.ts", "captions-chain.ts", "captions-shadow.ts"]) {
    const src = readFileSync(here + f, "utf8");
    const imports = [...src.matchAll(/^\s*import[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
    assert.ok(imports.every((i) => /^\.\/captions-(parse|chain)\.ts$/.test(i)), f + ": " + imports.join(", "));
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const banned of [/["']node:/, /\brequire\(/, /\bprocess\./, /\bBuffer\b/, /child_process/, /writeFile|appendFile|mkdir|unlink|rmSync/, /localStorage/]) assert.ok(!banned.test(code), f + " must not contain " + banned);
  }
  const yt = readFileSync(here + "captions-ytdlp.ts", "utf8");
  const ytImports = [...yt.matchAll(/^\s*import[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  assert.deepEqual(ytImports.filter((i) => !i.startsWith("./")).sort(), ["node:child_process", "node:fs", "node:os", "node:path"]);
});
