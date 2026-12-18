/** Stage B5: note-format.ts against Second Brain 1.6.8's own answers (fixtures/youtube-store/expected/*.sb.json). MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  anchor, checkNote, composeNote, dumpFrontMatter, fmtDuration, fmtTs, mdEscape, mdUnescape, noDateStart, readNoteText, renderNote, safeFilename, safeName,
  splitFrontMatter, summaryOf, type Meta,
} from "./note-format.ts";

const FX = new URL("../../../fixtures/youtube-store/", import.meta.url);
const json = (p: string): any => JSON.parse(readFileSync(new URL(p, FX), "utf8"));
const names = json("names.json");
const sbNames = json("expected/names.sb.json");
const fm = json("frontmatter.json");
const sbFm = json("expected/frontmatter.sb.json");
const sbNotes = json("expected/notes.sb.json");

test("names: safe_filename / safe / no_date_start / esc identical to Second Brain on all " + names.names.length + " titles", () => {
  let same = 0;
  names.names.forEach((n: string, i: number) => {
    const want = sbNames.names[i];
    assert.equal(safeFilename(n), want.safe_filename, "safe_filename " + JSON.stringify(n));
    assert.equal(safeName(n, names.fallback), want.safe, "safe " + JSON.stringify(n));
    assert.equal(noDateStart(n, names.fallback), want.no_date_start, "no_date_start " + JSON.stringify(n));
    assert.equal(mdEscape(n), want.esc, "esc " + JSON.stringify(n));
    same++;
  });
  assert.equal(same, 46);
});

test("names: Python text rules (code-point slicing, Unicode whitespace and digits, word boundary) are the ones used", () => {
  assert.equal(Array.from(safeFilename("\u{1F600}".repeat(121))).length, 120);
  assert.equal(safeFilename("\u3000a\u2028b\u0085"), "a b");
  assert.equal(noDateStart("\u0661\u0662\u0663\u0664-\u0660\u0661-\u0660\u0665 x", "f"), "x-\u0661\u0662\u0663\u0664-\u0660\u0661-\u0660\u0665");
  assert.equal(noDateStart("2024-01-05\u00e9t\u00e9", "f"), "2024-01-05\u00e9t\u00e9", "no word boundary after the date: unchanged");
  assert.equal(safeName("???", "vid"), "vid");
  assert.equal(mdUnescape(mdEscape("a*b_c[d]e|f^g#h\u0060i\\j<k>")), "a*b_c[d]e|f^g#h\u0060i\\j<k>");
});

test("fmt_ts / fmt_duration / anchor identical to Second Brain", () => {
  assert.deepEqual([0, 999, 1000, 59999, 60000, 3599999, 3600000, 360000000, -5].map(fmtTs), sbNames.fmt_ts);
  assert.deepEqual([null, 0, 1, 59, 60, 754, 3599, 3600, 86399, 360000].map(fmtDuration), sbNames.fmt_duration);
  assert.deepEqual([0, 7, 42, 999, 9999, 10000].map(anchor), sbNames.anchor);
});

test("front matter: split + parse identical to frontmatter.py on all " + fm.texts.length + " texts (comments, lists, quotes, CRLF, no fence)", () => {
  fm.texts.forEach((t: string, i: number) => {
    const got = splitFrontMatter(t);
    assert.deepEqual({ meta: { ...got.meta }, body: got.body }, sbFm.split[i], "text " + i);
  });
});

test("front matter: dump + compose identical to frontmatter.py on all " + fm.metas.length + " metas (order, quoting, reserved words, lists)", () => {
  fm.metas.forEach((m: Meta, i: number) => {
    assert.equal(dumpFrontMatter(m), sbFm.dump[i].dump, "dump " + i);
    assert.equal(composeNote(m, "body\n\n  "), sbFm.dump[i].compose, "compose " + i);
  });
});

const allNotes = (): Array<[string, string, string]> => {
  const out: Array<[string, string, string]> = [];
  for (const sc of sbNotes.scenarios) for (const [rel, text] of Object.entries(sc.tree as Record<string, string>)) out.push([sc.name, rel, text]);
  return out;
};

test("check_note gives Second Brain's verdict on every note Second Brain wrote", () => {
  let n = 0;
  for (const sc of sbNotes.scenarios) {
    for (const [rel, want] of Object.entries(sc.check_note as Record<string, string[]>)) {
      assert.deepEqual(checkNote((sc.tree[rel] as string).replace(/\r\n/g, "\n")), want, sc.name + " " + rel);
      n++;
    }
  }
  assert.ok(n >= 30, "notes checked: " + n);
});

test("reader: every transcript note Second Brain wrote reads back and renders again byte for byte (front matter, summary, ^sNNNN lines)", () => {
  let n = 0;
  for (const [name, rel, text] of allNotes()) {
    if (!text.includes("\nvideo_id: ")) continue;
    const r = readNoteText(text);
    const meta = r.meta;
    const chanLink = (/\[\[([^\]|]+)\|/.exec(r.body) ?? [])[1] ?? "";
    const again = renderNote(r.video, r.segments, {
      ulid: String(meta.id), created: String(meta.created), updated: String(meta.updated), fetched: String(meta.fetched), chanLink, keepMeta: meta,
      keepSummary: r.summary, playlistTitle: typeof meta.playlist === "string" ? meta.playlist : "",
    });
    assert.equal(again, text.replace(/\r\n/g, "\n"), name + " " + rel);
    assert.deepEqual(r.segments.map((s) => s.anchor), r.segments.map((s) => anchor(s.idx)));
    n++;
  }
  assert.ok(n >= 25, "notes round-tripped: " + n);
});

test("reader: lines come back in the B4 TranscriptSegment shape (idx, anchor, start_ms, end_ms, t, url, text) with markdown unescaped", () => {
  const sc = sbNotes.scenarios.find((s: any) => s.name === "subscribed-basic");
  const text = Object.entries(sc.tree as Record<string, string>).find(([rel]) => rel.endsWith("Hello World bold x.md"))![1];
  const r = readNoteText(text);
  assert.equal(r.segments.length, 4);
  assert.deepEqual(r.segments[1], { idx: 1, anchor: "s0001", start_ms: 2000, end_ms: 3725000, t: 2, url: "https://www.youtube.com/watch?v=aaaaaaaaaa1&t=2s", text: "We talk about *markdown* and [links] | pipes" });
  assert.equal(r.segments[2].text, "past one hour ^caret #hash");
  assert.equal(r.video.title, "Hello: World *bold* [x]");
  assert.equal(r.video.duration_s, 754);
  assert.deepEqual(r.problems, []);
});

test("summary: only a '## Summary' section is picked up, up to the next '## ' heading", () => {
  assert.equal(summaryOf("# T\n\n## Summary\n\n  mine  \n\n## Transcript\n- x"), "mine");
  assert.equal(summaryOf("## Summary\nlast\n"), "last");
  assert.equal(summaryOf("## Summaryx\nno"), "", "the heading must end the line");
  assert.equal(summaryOf("no summary"), "");
});

test("note-format.ts is pure: no node: imports, no I/O, no process access", () => {
  const src = readFileSync(new URL("./note-format.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/from\s+["']node:|require\(|process\.|readFile|writeFile|fetch\(/.test(src));
});
