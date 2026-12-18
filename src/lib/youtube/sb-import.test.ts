/** Stage B8: the Second Brain YouTube importer (sb-import.ts + sb-import-cli.ts). Every test works on a private copy of
 * fixtures/youtube-sb-import in a temp folder that it removes; Second Brain fixtures are hashed before and after.
 * MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { YoutubeStateStore } from "./state-store.ts";
import { SbImportError, TomlError, formatReport, parseToml, readSbState, runSbImport, settingsFromToml, type SbImportReport } from "./sb-import.ts";
import { parseArgs } from "./sb-import-cli.ts";

const FX = new URL("../../../fixtures/youtube-sb-import/", import.meta.url).pathname;
const CLI = new URL("./sb-import-cli.ts", import.meta.url).pathname;
const C1 = "UCfixtureChannelAlpha001";
const C3 = "UCfixtureChannelCharl003";
const sha = (p: string): string => createHash("sha256").update(readFileSync(p)).digest("hex");

type Box = { dir: string; sbState: string; sbConfig: string; vault: string; target: string; done: () => void };
function box(tag: string): Box {
  const dir = mkdtempSync(join(tmpdir(), "b8-" + tag + "-"));
  cpSync(FX, join(dir, "sb"), { recursive: true });
  const b: Box = {
    dir, sbState: join(dir, "sb", "sb-data", "youtube", "state.sqlite"), sbConfig: join(dir, "sb", "config", "youtube.toml"), vault: join(dir, "sb", "vault"),
    target: join(dir, "nuzehub", "data", "youtube", "state.sqlite"),
    done: () => {
      spawnSync("/bin/chmod", ["-R", "u+w", dir]);
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return b;
}
const opts = (b: Box, extra: Record<string, unknown> = {}) => ({ sbState: b.sbState, sbConfig: b.sbConfig, vault: b.vault, target: b.target, ...extra });
function treeHashes(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const r = rel ? rel + "/" + n : n;
      if (statSync(p).isDirectory()) walk(p, r);
      else out[r] = sha(p);
    }
  };
  walk(root, "");
  return out;
}
function dump(path: string): Record<string, unknown[]> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const out: Record<string, unknown[]> = {};
    for (const t of (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name)) {
      out[t] = (db.prepare('SELECT * FROM "' + t + '" ORDER BY rowid').all() as unknown[]).map((r) => ({ ...(r as object) }));
    }
    out.__user_version = [db.prepare("PRAGMA user_version").get()];
    return out;
  } finally {
    db.close();
  }
}
const q = (path: string, sql: string, ...args: Array<string | number | null>): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return (db.prepare(sql).all(...args) as unknown[]).map((r) => ({ ...(r as object) }));
  } finally {
    db.close();
  }
};
const adds = (r: SbImportReport) => Object.fromEntries(Object.entries(r.tables).map(([t, c]) => [t, c.add]));
const EXPECTED_ADDS = { channels: 4, channel_sources: 5, playlists: 2, videos: 14, segments: 18, folders: 5, source_runs: 6, cooldown_methods: 4, runs: 3, settings: 17, meta: 1 };

test("youtube.toml: the toml_lite subset parses exactly like Second Brain (tables, quoted keys, arrays, numbers, comments) and errors are typed", () => {
  const data = parseToml(readFileSync(join(FX, "config", "youtube.toml"), "utf8"));
  assert.deepEqual(data, {
    schema: "sb-youtube/1",
    retrieval: { backfill: "since", since: "2026-01-01", poll_interval_h: 4, languages: ["en", "en-GB"], whisper: true, max_retries: 6, backfill_at: "03:15" },
    rate: { min_interval_s: 3.5, max_per_hour: 200 },
    sources: { ytsubs: { enabled: false, browser: "brave" } },
    notes: { root: "30 Resources/YouTube" },
    asr: { model: "small.en", max_swap_mb: 0 },
    channel: { [C1]: { last_n: 25, include_shorts: false }, [C3]: { paused: true } },
  });
  assert.deepEqual(parseToml('a = "x # not a comment" # comment\n[t."dotted.key"]\nb = [1, "2,3", true]\nc = 1_000\nd = -2.5\n'), { a: "x # not a comment", t: { "dotted.key": { b: [1, "2,3", true], c: 1000, d: -2.5 } } });
  for (const [bad, line] of [["[retrieval\n", 1], ["a = 1\na = 2\n", 2], ['a = "open\n', 1], ["[[x]]\n", 1], ["a = [1,\n", 1], ["just words\n", 1], ["a = nope\n", 1], ["a = 1\n[a]\n", 2]] as const) {
    assert.throws(() => parseToml(bad), (e: unknown) => e instanceof TomlError && e.line === line, bad);
  }
});

test("settings from youtube.toml: only the values David set, per scope, credential-looking ones left out by name", () => {
  const s = settingsFromToml(parseToml(readFileSync(join(FX, "config", "youtube.toml"), "utf8")));
  assert.equal(s.rows.filter((r) => r.scope === "global").length, 14);
  assert.deepEqual(s.rows.filter((r) => r.scope === "channel").map((r) => [r.key, r.name, r.value]), [[C1, "retrieval.last_n", "25"], [C1, "retrieval.include_shorts", "false"], [C3, "retrieval.paused", "true"]]);
  assert.deepEqual([...s.pausedChannels], [C3]);
  assert.deepEqual(s.skipped, []);
  const c = settingsFromToml(parseToml(readFileSync(join(FX, "config", "youtube-credential.toml"), "utf8")));
  assert.deepEqual(c.skipped, ["auth.refresh_token"]);
  assert.ok(!c.rows.some((r) => /token/.test(r.name) || /fixture-not-a-real-value/.test(r.value)));
  const p = settingsFromToml(parseToml('[playlist.PLx]\nlast_n = 3\n[sources.opml]\npath = "https://example.invalid/feed?key=abc"\n'));
  assert.deepEqual(p.rows.map((r) => [r.scope, r.key, r.name]), [["playlist", "PLx", "retrieval.last_n"]]);
  assert.deepEqual(p.skipped, ["sources.opml.path"]);
});

test("dry run (CLI, default): prints the exact plan and creates no NuzeHub database, folder or file anywhere", () => {
  const b = box("dry");
  try {
    const before = treeHashes(join(b.dir, "sb"));
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", CLI, "--sb-data", join(b.dir, "sb", "sb-data"), "--sb-config", b.sbConfig, "--vault", b.vault, "--target", b.target], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout;
    assert.match(out, /DRY RUN \(nothing written; add --apply to import\)/);
    assert.match(out, /Second Brain: state schema 3, youtube\.toml loaded, vault notes scanned \(30 Resources\/YouTube\)/);
    assert.match(out, /NuzeHub database: new\n/);
    for (const [t, n] of Object.entries(EXPECTED_ADDS)) assert.match(out, new RegExp("^" + t + " +" + n + " +" + n + " +0 +0$", "m"), t);
    assert.match(out, /queue \(kept as it is, nothing re-queued or refetched\): pending 2, done 6, no-captions 1, restricted 1, error 1, retry 1, asr-queued 1, asr-running 1/);
    assert.match(out, /cooling down \(kept\): invidious:inv\.fixture\.invalid, yt-dlp/);
    assert.match(out, /11 scanned, 4 linked \(1 edited by you, kept\), 0 adopted, 0 relinked, 1 adopted without a state row, 1 duplicates left alone, 1 missing/);
    assert.match(out, /settings: 14 global, 3 per channel, 0 per playlist; schedules written: 0/);
    assert.match(out, /would write 79 rows$/m);
    assert.ok(!existsSync(join(b.dir, "nuzehub")), "no NuzeHub folder created");
    assert.deepEqual(treeHashes(join(b.dir, "sb")), before);
    const j = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", CLI, "--sb-state", b.sbState, "--sb-config", b.sbConfig, "--vault", b.vault, "--target", b.target, "--json"], { encoding: "utf8" });
    const rep = JSON.parse(j.stdout) as SbImportReport;
    assert.equal(rep.mode, "dry-run");
    assert.deepEqual(adds(rep), EXPECTED_ADDS);
    assert.equal(rep.changes, 79);
    assert.equal(rep.schedulesWritten, 0);
    assert.ok(!existsSync(join(b.dir, "nuzehub")));
  } finally {
    b.done();
  }
});

test("apply imports channels, playlists, settings, the queue, cool-downs and run history, and adopts notes: counts and values match 100%", () => {
  const b = box("apply");
  try {
    const sb = readSbState(b.sbState);
    const r = runSbImport(opts(b, { apply: true }));
    assert.equal(r.mode, "apply");
    assert.deepEqual(adds(r), EXPECTED_ADDS);
    assert.equal(r.changes, 79);
    assert.deepEqual([r.target.existed, r.target.schemaBefore, r.target.schemaAfter], [false, null, 4]);
    const T = b.target;
    // every Second Brain row arrives with every Second Brain column unchanged
    for (const [table, keyCols] of [["channels", "channel_id"], ["channel_sources", "channel_id, source"], ["playlists", "playlist_id"], ["segments", "video_id, idx"], ["source_runs", "name"], ["folders", "scope, key"]] as const) {
      const mine = q(T, "SELECT * FROM " + table + " ORDER BY " + keyCols);
      const want = sb.rows[table];
      const subset = table === "segments" ? mine.filter((m) => m.video_id !== "fxVideo0014") : mine;
      assert.equal(subset.length, want.length, table);
      want.forEach((w, i) => {
        for (const [k, v] of Object.entries(w)) assert.deepEqual(subset[i][k], v, table + "." + k);
      });
    }
    const vids = q(T, "SELECT * FROM videos ORDER BY video_id");
    assert.equal(vids.length, sb.rows.videos.length + 1);
    for (const w of sb.rows.videos) {
      const m = vids.find((v) => v.video_id === w.video_id)!;
      for (const [k, v] of Object.entries(w)) assert.deepEqual(m[k], v, String(w.video_id) + "." + k);
    }
    // the queue keeps attempts, errors, retry times and ASR leases (nothing re-queued, nothing refetched)
    const retry = vids.find((v) => v.video_id === "fxVideo0007")!;
    assert.deepEqual([retry.status, retry.attempts, retry.next_attempt, retry.last_error], ["retry", 3, "2099-01-01T00:00:00Z", "all fetchers failed: timeout"]);
    const lease = vids.find((v) => v.video_id === "fxVideo0012")!;
    assert.deepEqual([lease.status, lease.asr_host, lease.asr_lease, lease.asr_lease_id, lease.asr_engine], ["asr-running", "alphapro", "2099-01-01T02:00:00Z", "lease-fixture-0001", "mlx-whisper"]);
    assert.equal(vids.find((v) => v.video_id === "fxVideo0008")!.last_error, "dead-letter: video deleted");
    assert.equal(vids.find((v) => v.video_id === "fxVideo0011")!.asr_opt, 1);
    assert.deepEqual(q(T, "SELECT status, COUNT(*) AS n FROM videos GROUP BY status ORDER BY status").map((x) => [x.status, x.n]),
      [["asr-queued", 1], ["asr-running", 1], ["done", 6], ["error", 1], ["no-captions", 1], ["pending", 2], ["restricted", 1], ["retry", 1]]);
    // paused per channel, settings, cool-downs, runs
    assert.deepEqual(q(T, "SELECT channel_id, paused, removed FROM channels ORDER BY channel_id").map((x) => [x.paused, x.removed]), [[0, 0], [0, 0], [1, 0], [0, 1]]);
    assert.equal(q(T, "SELECT COUNT(*) AS n FROM settings")[0].n, 17);
    assert.deepEqual(q(T, "SELECT value FROM settings WHERE scope = 'global' AND name = 'retrieval.languages'")[0].value, '["en","en-GB"]');
    assert.deepEqual(q(T, "SELECT value FROM settings WHERE scope = 'channel' AND key = ? AND name = 'retrieval.paused'", C3)[0].value, "true");
    const yt = q(T, "SELECT * FROM cooldown_methods WHERE name = 'yt-dlp'")[0];
    assert.deepEqual([yt.failures, yt.last_error_class, yt.cooldown_until], [2, "rate-limited", Date.parse("2099-01-01T00:00:00Z")]);
    assert.deepEqual(q(T, "SELECT name FROM cooldown_methods ORDER BY name").map((x) => x.name), ["innertube", "rss", "youtube-transcript-api", "yt-dlp"]);
    assert.equal(q(T, "SELECT cooldown_until FROM source_runs WHERE name = 'invidious:inv.fixture.invalid'")[0].cooldown_until, "2099-01-01T01:00:00Z");
    const runs = q(T, "SELECT kind, dry_run, started, finished, channels, found, queued, errors, status FROM runs ORDER BY id");
    assert.deepEqual(runs.map((x) => [x.kind, x.dry_run, x.status]), [["sync", 0, "errors"], ["fetch", 1, "ok"], ["backfill", 0, "interrupted"]]);
    sb.rows.runs.forEach((w, i) => {
      for (const k of ["kind", "dry_run", "started", "finished", "channels", "found", "queued", "errors"]) assert.deepEqual(runs[i][k], w[k], "runs." + k);
    });
    // notes adopted in place
    assert.deepEqual(r.notes, { scanned: 11, linked: 4, edited: 1, adopted: 0, relinked: 0, orphansAdopted: 1, duplicates: 1, missing: 1, channelNotes: 4, other: 1 });
    const orphan = vids.find((v) => v.video_id === "fxVideo0014")!;
    assert.deepEqual([orphan.status, orphan.note_rel, orphan.discovered_by, orphan.channel_id, orphan.duration_s], ["done", "30 Resources/YouTube/Charlie History/Orphan Lost Row.md", "sb-import-note", C3, 1300]);
    assert.equal(orphan.note_hash, sha(join(b.vault, String(orphan.note_rel))).slice(0, 16));
    assert.deepEqual(q(T, "SELECT idx, start_ms, text FROM segments WHERE video_id = 'fxVideo0014' ORDER BY idx").map((x) => x.idx), [0, 1, 2]);
    const edited = vids.find((v) => v.video_id === "fxVideo0001")!;
    assert.notEqual(edited.note_hash, sha(join(b.vault, String(edited.note_rel))).slice(0, 16), "an edited note keeps Second Brain's hash (the note is not rewritten)");
    // never a schedule; integrity
    assert.equal(q(T, "SELECT COUNT(*) AS n FROM schedules")[0].n, 0);
    const st = new YoutubeStateStore({ path: T });
    try {
      assert.equal(st.integrityCheck(), "ok");
      assert.deepEqual(st.dueSchedules(), []);
      assert.equal(st.version(), 4);
    } finally {
      st.close();
    }
  } finally {
    b.done();
  }
});

test("idempotent: a second (and third) apply adds 0 rows, changes 0 rows and leaves the database identical", () => {
  const b = box("idem");
  try {
    runSbImport(opts(b, { apply: true }));
    const one = dump(b.target);
    const fileOne = sha(b.target);
    for (let i = 0; i < 2; i++) {
      const r = runSbImport(opts(b, { apply: true, now: () => Date.now() + 86_400_000 * (i + 1) }));
      assert.equal(r.changes, 0);
      for (const [t, c] of Object.entries(r.tables)) assert.deepEqual([c.add, c.kept], [0, 0], t);
      assert.deepEqual(r.tables.videos.same, 14);
      assert.deepEqual(dump(b.target), one);
    }
    assert.equal(sha(b.target), fileOne, "not one byte of the database file changed");
    const dry = runSbImport(opts(b));
    assert.equal(dry.changes, 0);
    assert.equal(sha(b.target), fileOne);
  } finally {
    b.done();
  }
});

test("Second Brain is read only: state.sqlite, youtube.toml and every vault note are byte-identical, even with the folders chmod -w", () => {
  const b = box("ro");
  try {
    const sbRoot = join(b.dir, "sb");
    const before = treeHashes(sbRoot);
    spawnSync("/bin/chmod", ["-R", "a-w", sbRoot]);
    assert.throws(() => writeFileSync(join(sbRoot, "probe"), "x"));
    const dry = runSbImport(opts(b));
    const app = runSbImport(opts(b, { apply: true }));
    const again = runSbImport(opts(b, { apply: true }));
    assert.deepEqual([dry.changes, app.changes, again.changes], [79, 79, 0]);
    assert.deepEqual(treeHashes(sbRoot), before);
    assert.ok(!existsSync(b.sbState + "-wal") && !existsSync(b.sbState + "-shm"), "no -wal / -shm next to the Second Brain database");
    spawnSync("/bin/chmod", ["-R", "u+w", sbRoot]);
    // and with Second Brain's own WAL files present (a running Second Brain): still read only
    const db = new DatabaseSync(b.sbState);
    db.exec("PRAGMA journal_mode = WAL");
    db.prepare("SELECT COUNT(*) FROM videos").get();
    const live = sha(b.sbState);
    const r = runSbImport(opts(b, { target: join(b.dir, "nuzehub2", "state.sqlite"), apply: true }));
    db.close();
    assert.equal(r.changes, 79);
    assert.equal(sha(b.sbState), live);
    assert.deepEqual(treeHashes(join(sbRoot, "vault")), Object.fromEntries(Object.entries(before).filter(([k]) => k.startsWith("vault/")).map(([k, v]) => [k.slice(6), v])));
    // the fixtures in the repository were not touched by any test
    assert.equal(sha(join(FX, "sb-data", "youtube", "state.sqlite")), "47322135f80d219d1fbe5008f7f7fcfbccbd22e108a5d0430f1454d26d9bbe32");
    assert.equal(sha(join(FX, "config", "youtube.toml")), "3a551ce4f31373627d9a5f376f968a4817ff2df021ec3ed64f642326fbc41cf1");
  } finally {
    b.done();
  }
});

test("NuzeHub's own rows win: anything already in the target is kept exactly as it is (reported as kept), the rest is added", () => {
  const b = box("own");
  try {
    const st = new YoutubeStateStore({ path: b.target });
    st.upsertChannel(C1, { title: "My Own Title" });
    st.addVideo({ video_id: "fxVideo0005", channel_id: C1, title: "Mine" }, { origin: "subscribed", discoveredBy: "rss" });
    st.setSetting("global", "", "retrieval.max_retries", 9);
    st.db.prepare("INSERT INTO cooldown_methods (name, failures, pace_gap_ms) VALUES ('yt-dlp', 0, 0)").run();
    st.close();
    const before = dump(b.target);
    const r = runSbImport(opts(b, { apply: true }));
    assert.equal(r.tables.channels.kept, 1);
    assert.equal(r.tables.videos.kept, 1);
    assert.equal(r.tables.settings.kept, 1);
    assert.equal(r.tables.cooldown_methods.kept, 1);
    const after = dump(b.target);
    for (const t of ["channels", "videos", "settings", "cooldown_methods"]) {
      for (const row of before[t]) assert.ok(after[t].some((x) => JSON.stringify(x) === JSON.stringify(row)), t + " row changed");
    }
    assert.equal(q(b.target, "SELECT title FROM channels WHERE channel_id = ?", C1)[0].title, "My Own Title");
    assert.equal(q(b.target, "SELECT value FROM settings WHERE name = 'retrieval.max_retries'")[0].value, "9");
    assert.equal(runSbImport(opts(b, { apply: true })).changes, 0);
  } finally {
    b.done();
  }
});

test("edge cases: missing / not given youtube.toml and vault, empty and partial Second Brain databases, schema 1 and 2 files", () => {
  const b = box("edge");
  try {
    const t = (n: string) => join(b.dir, "t-" + n, "state.sqlite");
    const noToml = runSbImport({ sbState: b.sbState, sbConfig: join(b.dir, "sb", "config", "nope.toml"), vault: join(b.dir, "sb", "no-vault"), target: t("a"), apply: true });
    assert.deepEqual([noToml.sb.config, noToml.sb.vault, noToml.settings.global, noToml.tables.settings.add, noToml.notes.scanned], ["missing", "missing", 0, 0, 0]);
    assert.equal(noToml.tables.videos.add, 13);
    assert.ok(noToml.warnings.some((w) => /youtube\.toml not found/.test(w)) && noToml.warnings.some((w) => /vault notes folder not found/.test(w)));
    const notGiven = runSbImport({ sbState: b.sbState, target: t("b") });
    assert.deepEqual([notGiven.sb.config, notGiven.sb.vault], ["not-given", "not-given"]);
    const empty = runSbImport({ sbState: join(b.dir, "sb", "sb-empty-state.sqlite"), target: t("c"), apply: true });
    assert.deepEqual(Object.entries(empty.tables).filter(([, c]) => c.add > 0).map(([k]) => k), ["meta"]);
    const partial = runSbImport({ sbState: join(b.dir, "sb", "sb-partial-state.sqlite"), target: t("d"), apply: true });
    assert.deepEqual(partial.sb.tablesMissing, ["segments", "source_runs", "runs", "folders"]);
    assert.deepEqual([partial.tables.channels.add, partial.tables.videos.add, partial.tables.runs.add], [1, 1, 0]);
    for (const [f, v] of [["sb-v1-state.sqlite", 1], ["sb-v2-state.sqlite", 2]] as const) {
      const r = runSbImport({ sbState: join(b.dir, "sb", f), target: t("v" + v), apply: true });
      assert.equal(r.sb.schemaVersion, v);
      const row = q(t("v" + v), "SELECT status, attempts, next_attempt, captions_kind, asr_opt FROM videos")[0];
      assert.deepEqual([row.status, row.attempts, row.next_attempt, row.captions_kind, row.asr_opt], ["retry", 2, "2099-01-01T00:00:00Z", v === 2 ? "auto" : null, null]);
      assert.equal(runSbImport({ sbState: join(b.dir, "sb", f), target: t("v" + v), apply: true }).changes, 0);
    }
    const onlyNotes = runSbImport({ vault: b.vault, target: t("n"), apply: true });
    assert.deepEqual([onlyNotes.tables.videos.add, onlyNotes.notes.orphansAdopted], [5, 5]);
  } finally {
    b.done();
  }
});

test("typed refusals write nothing: invalid / newer TOML, corrupt / newer / missing Second Brain database, target inside a source, newer target, no input", () => {
  const b = box("err");
  try {
    const t = join(b.dir, "t", "state.sqlite");
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ sbState: b.sbState, sbConfig: join(b.dir, "sb", "config", "youtube-invalid.toml") }, "toml-invalid"],
      [{ sbState: b.sbState, sbConfig: join(b.dir, "sb", "config", "youtube-newer.toml") }, "toml-schema-newer"],
      [{ sbState: join(b.dir, "sb", "sb-corrupt-state.sqlite") }, "sb-state-unreadable"],
      [{ sbState: join(b.dir, "sb", "sb-newer-state.sqlite") }, "sb-schema-newer"],
      [{ sbState: join(b.dir, "sb", "missing.sqlite") }, "sb-state-missing"],
      [{}, "bad-options"],
      [{ sbState: b.sbState, notesRoot: "../outside", vault: b.vault }, "bad-options"],
    ];
    for (const [o, code] of cases) {
      for (const apply of [false, true]) {
        assert.throws(() => runSbImport({ ...o, target: t, apply }), (e: unknown) => e instanceof SbImportError && e.code === code, code);
        assert.ok(!existsSync(join(b.dir, "t")), code + ": nothing created");
      }
    }
    for (const inside of [join(b.dir, "sb", "sb-data", "youtube", "nh.sqlite"), join(b.vault, "x", "state.sqlite"), join(b.dir, "sb", "config", "nh.sqlite")]) {
      assert.throws(() => runSbImport({ sbState: b.sbState, sbConfig: b.sbConfig, vault: b.vault, target: inside, apply: true }), (e: unknown) => e instanceof SbImportError && e.code === "target-inside-source");
      assert.ok(!existsSync(inside));
    }
    mkdirSync(join(b.dir, "newer"));
    const newer = join(b.dir, "newer", "state.sqlite");
    const db = new DatabaseSync(newer);
    db.exec("PRAGMA user_version = 9");
    db.close();
    const h = sha(newer);
    assert.throws(() => runSbImport({ sbState: b.sbState, target: newer, apply: true }), (e: unknown) => e instanceof SbImportError && e.code === "target-newer");
    assert.equal(sha(newer), h);
    const cli = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", CLI, "--sb-state", join(b.dir, "sb", "sb-corrupt-state.sqlite"), "--target", t, "--apply"], { encoding: "utf8" });
    assert.equal(cli.status, 3);
    assert.match(cli.stderr, /import refused \(sb-state-unreadable\)[\s\S]*Nothing was written\./);
    const bad = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", CLI, "--bogus"], { encoding: "utf8" });
    assert.equal(bad.status, 2);
  } finally {
    b.done();
  }
});

test("schedules stay default-off: the importer never writes a schedule, even when youtube.toml has poll / backfill times", () => {
  const b = box("sched");
  try {
    const r = runSbImport(opts(b, { apply: true }));
    assert.equal(r.schedulesWritten, 0);
    assert.equal(q(b.target, "SELECT COUNT(*) AS n FROM schedules")[0].n, 0);
    assert.equal(q(b.target, "SELECT value FROM settings WHERE name = 'retrieval.backfill_at'")[0].value, '"03:15"');
    assert.match(formatReport(r), /schedules written: 0 \(every YTT schedule stays off\)/);
  } finally {
    b.done();
  }
});

test("CLI arguments: --sb-data maps to <dir>/youtube/state.sqlite, --sb-config falls back to SB_YT_CONFIG, dry run unless --apply", () => {
  const a = parseArgs(["--sb-data", "/x/sb", "--vault", "/v", "--data", "d"], { SB_YT_CONFIG: "/c/youtube.toml" }, "");
  assert.deepEqual(a.opts, { apply: false, sbState: "/x/sb/youtube/state.sqlite", vault: "/v", dataDir: "d", sbConfig: "/c/youtube.toml" });
  assert.equal(parseArgs(["--sb-state", "s", "--apply", "--json"], {}, "").opts.apply, true);
  assert.equal(parseArgs(["--sb-state", "s", "--apply", "--dry-run"], {}, "").opts.apply, false);
  assert.throws(() => parseArgs(["--sb-state"], {}, ""), SbImportError);
  assert.throws(() => parseArgs(["--what"], {}, ""), SbImportError);
});
