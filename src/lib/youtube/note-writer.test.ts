/** Stage B5: note-writer.ts — Second Brain 1.6.8 notes.py Writer parity on 13 vault scenarios, layout, round trip, atomic writes.
 * Every test writes only into a private temp folder that it removes. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { YoutubeStateStore } from "./state-store.ts";
import { NoteWriter, NotesLayoutError, SB_NOTES_DEFAULTS, newUlid, resolveNotesLayout, type NotesPrefs } from "./note-writer.ts";
import { checkNote, customSectionsOf, readNoteText, type NoteVideo } from "./note-format.ts";
import { runChild } from "../../../fixtures/youtube-store/kill-kit.ts";

const FX = new URL("../../../fixtures/youtube-store/", import.meta.url);
const json = (p: string): any => JSON.parse(readFileSync(new URL(p, FX), "utf8"));
const SC = json("notes-scenarios.json");
const SB = json("expected/notes.sb.json");

const scratch = (tag: string): string => mkdtempSync(join(tmpdir(), "b5-" + tag + "-"));
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p).split("\\").join("/")] = readFileSync(p, "utf8");
    }
  };
  if (existsSync(dir)) walk(dir);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
const sortKeys = (o: Record<string, string>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

type Step = Record<string, any>;
function runScenario(sc: any): any {
  const tmp = scratch("nz-notes");
  try {
    const vault = join(tmp, "vault");
    mkdirSync(vault);
    const st = new YoutubeStateStore({ path: ":memory:" });
    const prefs: NotesPrefs = { ...SB_NOTES_DEFAULTS, ...(sc.prefs ?? {}) };
    for (const pl of sc.playlists ?? []) st.upsertPlaylist(pl.playlist_id, { title: pl.title, origin: "one-off" });
    let n = 0;
    let clock = "";
    const w = new NoteWriter({ layout: { mode: "vault", base: vault, prefs }, store: st, now: () => clock, newId: () => SC.ids_prefix + String(++n).padStart(17, "0"), keepCustomSections: false }); // Second Brain's exact rule (B9 keeps added sections by default)
    const results: any[] = [];
    for (const step of sc.steps as Step[]) {
      const d = step.do;
      if (d === "write") {
        clock = step.clock;
        const v = step.video;
        const vid = v.video_id;
        if (!st.hasVideo(vid)) st.addVideo(v, { origin: step.origin, discoveredBy: "b5-test" });
        const cols: Record<string, unknown> = {};
        for (const k of ["transcript_source", "language", "captions_kind"]) if (v[k] !== null && v[k] !== undefined) cols[k] = v[k];
        st.updateVideo(vid, cols);
        st.saveSegments(vid, step.segments.map(([a, b, t]: [number, number, string]) => ({ start_ms: a, end_ms: b, text: t })));
        const row = st.video(vid) as unknown as NoteVideo;
        try {
          const out = w.write(row, { fetched: step.fetched || "" });
          st.updateVideo(vid, { note_rel: out.rel, ulid: out.ulid, note_hash: out.hash });
          results.push(out);
        } catch (e) {
          results.push({ error: (e as Error).name === "Error" ? "ValueError" : (e as Error).name });
        }
      } else if (d === "edit" || d === "crlf" || d === "delete") {
        const p = join(vault, String(st.video(step.video_id)!.note_rel));
        if (d === "delete") {
          rmSync(p);
          results.push({ deleted: true });
          continue;
        }
        const text = readFileSync(p, "utf8");
        if (d === "crlf") {
          writeFileSync(p, text.split("\n").join("\r\n"));
          results.push({ crlf: true });
          continue;
        }
        if (step.replace) {
          const [a, b] = step.replace;
          if (text.includes(a)) {
            writeFileSync(p, text.replace(a, () => b));
            results.push({ edit: "ok" });
          } else results.push({ edit: "miss" });
        } else {
          writeFileSync(p, text + step.append);
          results.push({ edit: "ok" });
        }
      } else if (d === "put") {
        const p = join(vault, step.rel);
        mkdirSync(join(p, ".."), { recursive: true });
        writeFileSync(p, step.content);
        results.push({ put: true });
      } else if (d === "update") {
        st.updateVideo(step.video_id, step.cols);
        results.push({ update: true });
      }
    }
    const t = tree(vault);
    const folders = (st.db.prepare("SELECT scope, key, folder FROM folders ORDER BY scope, key").all() as any[]).map((r) => [r.scope, r.key, r.folder]);
    const checks: Record<string, string[]> = {};
    for (const [rel, txt] of Object.entries(t)) if (txt.replace(/\r\n/g, "\n").includes("\nvideo_id: ")) checks[rel] = checkNote(txt.replace(/\r\n/g, "\n"));
    st.close();
    return { name: sc.name, results, tree: t, folders, check_note: checks };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

let filesCompared = 0;
for (const [i, sc] of (SC.scenarios as any[]).entries()) {
  test("Second Brain parity (vault layout): " + sc.name + " — same paths, bytes, changed flags, ULIDs, hashes and folder names", () => {
    const got = runScenario(sc);
    const want = SB.scenarios[i];
    assert.equal(got.name, want.name);
    assert.deepEqual(got.results, want.results, "results");
    assert.deepEqual(Object.keys(got.tree).sort(), Object.keys(want.tree).sort(), "files");
    for (const rel of Object.keys(want.tree)) {
      assert.equal(got.tree[rel], want.tree[rel], rel);
      filesCompared++;
    }
    assert.deepEqual(got.folders, want.folders, "folders");
    assert.deepEqual(sortKeys(got.check_note as any), sortKeys(want.check_note), "check_note");
  });
}
test("Second Brain parity: all 13 scenarios ran and every Second Brain file was compared byte for byte", () => {
  assert.equal(SC.scenarios.length, 13);
  assert.equal(filesCompared, (SB.scenarios as any[]).reduce((a, s) => a + Object.keys(s.tree).length, 0));
});

// --- layout --------------------------------------------------------------------------------------------------------------------
test("layout: NUZEHUB_VAULT set = Second Brain's vault layout; unset = <dataDir>/youtube/transcripts (default data/youtube/transcripts)", () => {
  const v = resolveNotesLayout({ env: { NUZEHUB_VAULT: "/tmp/b5-vault-scratch" } });
  assert.deepEqual(v, { mode: "vault", base: "/tmp/b5-vault-scratch", prefs: SB_NOTES_DEFAULTS });
  const d = resolveNotesLayout({ env: {} });
  assert.equal(d.mode, "data");
  assert.equal(d.base, join("data", "youtube", "transcripts"));
  assert.equal(d.prefs.root, "");
  assert.equal(resolveNotesLayout({ env: { NUZEHUB_VAULT: "  " }, dataDir: "/x/d" }).base, join("/x/d", "youtube", "transcripts"));
  assert.throws(() => resolveNotesLayout({ env: { NUZEHUB_VAULT: "relative/vault" } }), NotesLayoutError);
  assert.throws(() => resolveNotesLayout({ env: { NUZEHUB_VAULT: "/v" }, prefs: { root: "../escape" } }), NotesLayoutError);
  assert.throws(() => resolveNotesLayout({ env: { NUZEHUB_VAULT: "/v" }, prefs: { root: "Elsewhere/YouTube" } }), NotesLayoutError);
  assert.throws(() => resolveNotesLayout({ env: {}, prefs: { one_off_folder: "/abs" } }), NotesLayoutError);
});

const vrow = (st: YoutubeStateStore, vid: string): NoteVideo => st.video(vid) as unknown as NoteVideo;
function seed(st: YoutubeStateStore, vid: string, origin = "subscribed", extra: Record<string, unknown> = {}): void {
  st.addVideo({ video_id: vid, title: "Data Mode " + vid, channel_id: "UCdatamode00000000000001", channel_title: "Data Chan", published: "2026-12-01", duration_s: 125, ...extra }, { origin, discoveredBy: "b5-test" });
  st.updateVideo(vid, { transcript_source: "innertube", language: "en", captions_kind: "auto" });
  st.saveSegments(vid, [{ start_ms: 0, end_ms: 900, text: "first" }, { start_ms: 61250, end_ms: 64000, text: "second *line*" }]);
}

test("layout: data mode writes <dataDir>/youtube/transcripts/<Channel>/<Title>.md (+ channel note), one-off under One-Off/, nothing else", () => {
  const tmp = scratch("nz-data");
  try {
    const dataDir = join(tmp, "data");
    const st = new YoutubeStateStore({ dataDir });
    assert.equal(st.path, join(dataDir, "youtube", "state.sqlite"));
    seed(st, "dataaaaaaa1");
    seed(st, "databbbbbb2", "one-off");
    const w = new NoteWriter({ layout: resolveNotesLayout({ env: {}, dataDir }), store: st });
    const a = w.write(vrow(st, "dataaaaaaa1"));
    const b = w.write(vrow(st, "databbbbbb2"));
    assert.equal(a.rel, "Data Chan/Data Mode dataaaaaaa1.md");
    assert.equal(b.rel, "One-Off/Data Chan/Data Mode databbbbbb2.md");
    const t = tree(join(dataDir, "youtube", "transcripts"));
    assert.deepEqual(Object.keys(t), ["Data Chan/Data Chan.md", "Data Chan/Data Mode dataaaaaaa1.md", "One-Off/Data Chan/Data Chan.md", "One-Off/Data Chan/Data Mode databbbbbb2.md"]);
    assert.ok(t["Data Chan/Data Chan.md"].includes('FROM "Data Chan"'));
    assert.deepEqual(checkNote(t["Data Chan/Data Mode dataaaaaaa1.md"]), []);
    assert.match(a.ulid, /^[0-9A-HJKMNP-TV-Z]{26}$/);
    st.close();
    assert.deepEqual(readdirSync(tmp), ["data"]);
    assert.deepEqual(readdirSync(join(dataDir, "youtube")).filter((f) => !f.startsWith("state.sqlite")), ["transcripts"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("layout: with NUZEHUB_VAULT (a scratch vault) notes land under 30 Resources/YouTube exactly as Second Brain writes them", () => {
  const tmp = scratch("nz-vault");
  try {
    const st = new YoutubeStateStore({ path: join(tmp, "data", "youtube", "state.sqlite") });
    seed(st, "vaultaaaaa1");
    const w = new NoteWriter({ layout: resolveNotesLayout({ env: { NUZEHUB_VAULT: join(tmp, "vault") } }), store: st });
    assert.equal(w.write(vrow(st, "vaultaaaaa1")).rel, "30 Resources/YouTube/Data Chan/Data Mode vaultaaaaa1.md");
    assert.deepEqual(Object.keys(tree(join(tmp, "vault"))), ["30 Resources/YouTube/Data Chan/Data Chan.md", "30 Resources/YouTube/Data Chan/Data Mode vaultaaaaa1.md"]);
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// --- idempotency + round trip --------------------------------------------------------------------------------------------------
test("round trip: write -> read -> rewrite from the note alone (fresh store, fresh copy) = zero byte diff, file untouched", () => {
  const tmp = scratch("nz-rt");
  try {
    const st = new YoutubeStateStore({ path: ":memory:" });
    seed(st, "roundtrip01", "one-off", { playlist_id: "PLroundtrip0000000000001", title: "Round: trip *one*" });
    st.upsertPlaylist("PLroundtrip0000000000001", { title: "RT List" });
    const base = join(tmp, "a");
    const w = new NoteWriter({ layout: { mode: "vault", base, prefs: SB_NOTES_DEFAULTS }, store: st });
    const first = w.write(vrow(st, "roundtrip01"));
    const p = join(base, first.rel);
    const bytes = readFileSync(p);
    const mtime = statSync(p).mtimeMs;
    // same store: an identical rewrite changes nothing (not even updated)
    const again = w.write({ ...vrow(st, "roundtrip01"), note_rel: first.rel, ulid: first.ulid });
    assert.deepEqual([again.changed, again.rel, again.hash], [false, first.rel, first.hash]);
    assert.ok(readFileSync(p).equals(bytes));
    assert.equal(statSync(p).mtimeMs, mtime);
    // from the note alone: read it, then rewrite into a copy of the folder with a brand-new store
    const r = readNoteText(readFileSync(p, "utf8"));
    const st2 = new YoutubeStateStore({ path: ":memory:" });
    st2.upsertPlaylist(String(r.video.playlist_id), { title: String(r.meta.playlist) });
    const base2 = join(tmp, "b");
    mkdirSync(join(base2, first.rel, ".."), { recursive: true });
    for (const [rel, txt] of Object.entries(tree(base))) {
      mkdirSync(join(base2, rel, ".."), { recursive: true });
      writeFileSync(join(base2, rel), txt);
    }
    const w2 = new NoteWriter({ layout: { mode: "vault", base: base2, prefs: SB_NOTES_DEFAULTS }, store: st2 });
    const re = w2.write(r.video, { segments: r.segments });
    assert.deepEqual([re.changed, re.rel, re.ulid, re.hash], [false, first.rel, first.ulid, first.hash]);
    assert.ok(readFileSync(join(base2, first.rel)).equals(bytes), "zero byte diff");
    st.close();
    st2.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Obsidian edits: extra front matter, extra tags, privacy and ## Summary survive a transcript update; id and created never change", () => {
  const tmp = scratch("nz-edit");
  try {
    const st = new YoutubeStateStore({ path: ":memory:" });
    seed(st, "obsidian001");
    let clock = "2026-12-01T09:00:00-05:00";
    const w = new NoteWriter({ layout: { mode: "vault", base: tmp, prefs: SB_NOTES_DEFAULTS }, store: st, now: () => clock });
    const a = w.write(vrow(st, "obsidian001"));
    st.updateVideo("obsidian001", { note_rel: a.rel, ulid: a.ulid });
    const p = join(tmp, a.rel);
    let text = readFileSync(p, "utf8");
    text = text.replace("privacy: local\n", "privacy: secret\nrating: 4\nmy_list: [\"x\", \"y z\"]\n").replace('tags: ["youtube", "transcript"]', 'tags: ["youtube", "transcript", "Physics"]')
      .replace("## Transcript\n", "## Summary\n\nWhat I took away.\n\n## Transcript\n");
    writeFileSync(p, text);
    clock = "2026-12-09T09:00:00-05:00";
    st.saveSegments("obsidian001", [{ start_ms: 0, end_ms: 900, text: "first (fixed)" }, { start_ms: 61250, end_ms: 64000, text: "second *line*" }]);
    const b = w.write(vrow(st, "obsidian001"));
    assert.equal(b.changed, true);
    const r = readNoteText(readFileSync(p, "utf8"));
    assert.deepEqual([r.meta.privacy, r.meta.rating, r.meta.my_list, r.meta.tags], ["secret", "4", ["x", "y z"], ["youtube", "transcript", "physics"]]);
    assert.deepEqual([r.meta.id, r.meta.created, r.meta.updated], [a.ulid, "2026-12-01T09:00:00-05:00", "2026-12-09T09:00:00-05:00"]);
    assert.equal(r.summary, "What I took away.");
    assert.equal(r.segments[0].text, "first (fixed)");
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Stage B9: every '## ' section David adds outside '## Transcript' survives a transcript update verbatim and in place; rewriting the same content is a no-op", () => {
  const tmp = scratch("nz-sections");
  try {
    const st = new YoutubeStateStore({ path: ":memory:" });
    seed(st, "sections001");
    let clock = "2026-12-01T09:00:00-05:00";
    const w = new NoteWriter({ layout: { mode: "vault", base: tmp, prefs: SB_NOTES_DEFAULTS }, store: st, now: () => clock });
    const a = w.write(vrow(st, "sections001"));
    st.updateVideo("sections001", { note_rel: a.rel, ulid: a.ulid });
    const p = join(tmp, a.rel);
    const mine = "## My notes\n\n- point one [[Linked Note]]\n- point two\n\n### Sub heading\nmore text";
    const quotes = "## Quotes\n\n> a quote ^q1";
    const after = "## Follow-up\n\n- [ ] watch part 2\n\n## Related\n\n[[Other Video]]";
    let text = readFileSync(p, "utf8");
    text = text.replace("privacy: local\n", "privacy: secret\nrating: 5\n")
      .replace("## Transcript\n", "## Summary\n\nKeep this.\n\n" + mine + "\n\n" + quotes + "\n\n## Transcript\n");
    text = text.replace(/\n*$/, "\n\n" + after + "\n");
    writeFileSync(p, text);
    clock = "2026-12-09T09:00:00-05:00";
    st.saveSegments("sections001", [{ start_ms: 0, end_ms: 900, text: "first (fixed)" }, { start_ms: 61250, end_ms: 64000, text: "second line" }, { start_ms: 70000, end_ms: 71000, text: "a new third line" }]);
    const b = w.write(vrow(st, "sections001"));
    assert.equal(b.changed, true);
    const out = readFileSync(p, "utf8");
    const r = readNoteText(out);
    assert.equal(r.summary, "Keep this.");
    assert.deepEqual([r.meta.privacy, r.meta.rating], ["secret", "5"]);
    assert.deepEqual(r.segments.map((s) => [s.text, s.anchor]), [["first (fixed)", "s0000"], ["second line", "s0001"], ["a new third line", "s0002"]]);
    assert.ok(out.includes("## Summary\n\nKeep this.\n\n" + mine + "\n\n" + quotes + "\n\n## Transcript\n"), "sections before the transcript kept verbatim, in order");
    assert.ok(out.endsWith("^s0002\n\n" + after + "\n"), "sections after the transcript kept verbatim, in order");
    assert.equal(out.split("## My notes").length, 2, "no section is duplicated");
    assert.equal(w.keepCustomSections, true, "keeping added sections is the default");
    const c = w.write(vrow(st, "sections001"));
    assert.equal(c.changed, false, "same content: the file is not touched");
    assert.equal(readFileSync(p, "utf8"), out);
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Stage B9: a note without added sections is still Second Brain's note byte for byte (customSectionsOf finds nothing)", () => {
  const tmp = scratch("nz-sections-none");
  try {
    const st = new YoutubeStateStore({ path: ":memory:" });
    seed(st, "sections002");
    const clock = "2026-12-01T09:00:00-05:00";
    const w = new NoteWriter({ layout: { mode: "vault", base: tmp, prefs: SB_NOTES_DEFAULTS }, store: st, now: () => clock });
    const a = w.write(vrow(st, "sections002"));
    const text = readFileSync(join(tmp, a.rel), "utf8");
    assert.deepEqual(customSectionsOf(readNoteText(text).body), { before: [], after: [] });
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("collisions: a note David wrote himself is never overwritten; another video's title gets -<published>, then -<video_id>", () => {
  const tmp = scratch("nz-coll");
  try {
    const st = new YoutubeStateStore({ path: ":memory:" });
    const w = new NoteWriter({ layout: { mode: "vault", base: tmp, prefs: SB_NOTES_DEFAULTS }, store: st });
    const mine = join(tmp, "30 Resources/YouTube/Data Chan/Same.md");
    mkdirSync(join(mine, ".."), { recursive: true });
    writeFileSync(mine, "my own note\n");
    const rels = ["collide0001", "collide0002", "collide0003"].map((vid) => {
      seed(st, vid, "subscribed", { title: "Same" });
      const out = w.write(vrow(st, vid));
      st.updateVideo(vid, { note_rel: out.rel, ulid: out.ulid });
      return out.rel;
    });
    assert.deepEqual(rels, ["30 Resources/YouTube/Data Chan/Same-2026-12-01.md", "30 Resources/YouTube/Data Chan/Same-collide0002.md", "30 Resources/YouTube/Data Chan/Same-collide0003.md"]);
    assert.equal(readFileSync(mine, "utf8"), "my own note\n");
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// --- atomic writes -------------------------------------------------------------------------------------------------------------
test("atomic: no temp file is left behind, and a failure before the rename keeps the old note and removes the temp", () => {
  const tmp = scratch("nz-atomic");
  try {
    const st = new YoutubeStateStore({ path: ":memory:" });
    seed(st, "atomic00001");
    let fail = false;
    const w = new NoteWriter({ layout: { mode: "vault", base: tmp, prefs: SB_NOTES_DEFAULTS }, store: st, beforeRename: () => { if (fail) throw new Error("disk full (simulated)"); } });
    const a = w.write(vrow(st, "atomic00001"));
    const p = join(tmp, a.rel);
    const old = readFileSync(p, "utf8");
    st.saveSegments("atomic00001", [{ start_ms: 0, end_ms: 1, text: "changed" }]);
    fail = true;
    assert.throws(() => w.write({ ...vrow(st, "atomic00001"), note_rel: a.rel }), /disk full/);
    assert.equal(readFileSync(p, "utf8"), old);
    assert.deepEqual(Object.keys(tree(tmp)).filter((f) => f.includes(".nz-tmp")), []);
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("crash: a writer process killed with SIGKILL between temp write and rename leaves the old note intact; the next write cleans up", async () => {
  const tmp = scratch("nz-kill");
  try {
    const r = await runChild(["note", tmp], "TMP-WRITTEN");
    assert.equal(r.signal, "SIGKILL");
    const rel = (/FIRST (.*)/.exec(r.out) ?? [])[1];
    const base = join(tmp, "youtube", "transcripts");
    const note = join(base, rel);
    const after = readFileSync(note, "utf8");
    assert.ok(after.includes(" old line ^s0000") && !after.includes("new line"), "the old note, whole");
    assert.deepEqual(checkNote(after), []);
    const tmps = Object.keys(tree(base)).filter((f) => f.endsWith(".nz-tmp"));
    assert.equal(tmps.length, 1, "the killed write's temp file is the only trace");
    // the next write of that note removes the stale temp and lands the new text
    const st = new YoutubeStateStore({ path: ":memory:" });
    st.addVideo({ video_id: "crashnote01", title: "Crash Note", channel_id: "UCcrash00000000000000001", channel_title: "Crash Chan" }, { origin: "subscribed", discoveredBy: "b5-test" });
    st.saveSegments("crashnote01", [{ start_ms: 0, end_ms: 1, text: "new line" }]);
    const w = new NoteWriter({ layout: resolveNotesLayout({ env: {}, dataDir: tmp }), store: st });
    const out = w.write({ ...vrow(st, "crashnote01"), note_rel: rel });
    assert.equal(out.changed, true);
    assert.ok(readFileSync(note, "utf8").includes("new line ^s0000"));
    assert.deepEqual(Object.keys(tree(base)).filter((f) => f.endsWith(".nz-tmp")), []);
    st.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("ULID: 26 Crockford base32 characters, time-ordered like vault.new_id()", () => {
  const a = newUlid(1_700_000_000_000);
  const b = newUlid(1_700_000_000_001);
  assert.match(a, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(a.slice(0, 10) < b.slice(0, 10));
  const C = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  assert.equal(Array.from(a.slice(0, 10)).reduce((acc, ch) => acc * 32 + C.indexOf(ch), 0), 1_700_000_000_000, "first 10 characters = the millisecond time");
});
