/** Stage B7 guard: the host scheduler is shadow-only by default (writes no notes, touches no vault), has zero AUT coupling, and
 * AUT plus the YTT UI stay byte-identical to NuzeHub 1.3.5. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { YoutubeStateStore } from "./state-store.ts";
import { YttScheduleStore } from "./schedule-store.ts";
import { HostScheduler, shadowExecute } from "./host-scheduler.ts";

const here = new URL(".", import.meta.url).pathname;
const ROOT = here + "../../../";
const B7 = ["schedule-due.ts", "host-scheduler.ts"];
const B7_TESTS = ["schedule-due.test.ts", "host-scheduler.test.ts", "host-scheduler-process.test.ts", "host-scheduler-shadow.test.ts", "host-scheduler-native.test.ts"]; // Stage B9: + the native-mode tests
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const importsOf = (src: string): string[] => [...src.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
const sha = (p: string): string => createHash("sha256").update(readFileSync(p)).digest("hex");

/** AUT (17 files) and the YTT UI (8 files, 4 shared with AUT) exactly as shipped in NuzeHub 1.3.5 (and nuzehub-b6). */
const PINNED: Record<string, string> = {
  "src/lib/desk/automate.ts": "42de4e5a9b77011948b3929e1d800dd5d77e4fb71f553850760dab59258bd4c9",
  "src/components/desk/automate.tsx": "1157f36e168a7c1b7ced4ffa1ead8c7efc8b4323064d83a4edd595acd89f8671",
  "src/components/desk/automation-notices.tsx": "a7dde491a12073ea229b7081e0d15dcb3dd5e81c7751ee7513ee4fa09b3f1e3e",
  "src/lib/desk/automate-hazard.test.ts": "4400b233df9366d336fa63341dcdfa99df6eb2acc7f190110f5c3d727313b623",
  "src/components/desk/desk.tsx": "2be8983f04d851c0ee2798982f110161a1a682b1a5ec7691a05c7003537ef8fa",
  "src/components/desk/lazy-panels.tsx": "ba27b40dc2a5aa0fe28df5d9b2804da51be6ae8c8ad36dce43140589b3e36451",
  "src/components/desk/shell.tsx": "89657ec838469a2e5f5e4c137ffd0d0039a35bb2389592345fe48dd9b1a0b3cc",
  "src/components/hud/nav.ts": "7f026934728434a7018b349dd15983f03ba169c621c8f9439bdb67d16bd166e6",
  "src/components/hud/ops-panels.tsx": "5da2bfaf92122d4a11046c3960bcc44c7385e6102a3e2adf5f4c509e7871be14",
  "src/lib/desk/article-save.ts": "3b1356f667e2f45a324530e2ab01139652b99d62784ffe61da82832ab6419558",
  "src/lib/desk/auto-archive.ts": "33e7270e35f382268a10a3bf266c9d6f81e801296a75a27f657af99c70a01511",
  "src/lib/desk/notices.test.ts": "113241ce4906c9f51cfb3d4e4246dd48c275b6ff5d037b4831e5576a7d239f41",
  "src/lib/desk/notices.ts": "1b28a1448f264c66c82c69b5faf179069ee067c84e3a2cc0b16b25197ec74782",
  "src/lib/desk/store.ts": "70e5c0403ab0d966b61878c01433524b7f8b452b0f33818a3ce12b4545e72e34",
  "src/lib/desk/types.ts": "ed63db53da7b68c892b26dcb150ccd6a50096353e01f288706f5d9210083be71",
  "src/lib/desk/uid.test.ts": "d66db3388dc629b43ed434380dfd2a5dc430f542295856c9904ebdd2d2935333",
  "src/lib/host/boot.ts": "8bee4da5009855f9a87180e8beb10cdaa920ffb0d475e3bfddcf9ddff7a7753f",
  "src/components/desk/chat.tsx": "bf780f317769815670e42e8cf42de67bbecaee24dfdbd62d8e06b86764e22f1c",
  "src/components/desk/history-links.tsx": "f4e9a3f2c73d50b78b9597af27f2fb5a6517d4cf7290d857d7ccc58d85f6a3bc",
  "src/components/desk/panel-boundary.tsx": "45ff90fd08f896e1e471aabf90243310f0ab61f17ae0be6e758e36f916e84204",
  "src/components/desk/transcripts.tsx": "8f893dc144c5721bddfb97c44072282b84324e76e511ab249eaa14b998b6175e", // Stage B15 item 2: the transient settings message removed (B13 file was 2d2c9b42cf6adacd52ae0b784122b9ace4c1b16b347a6bc7e209b7326e207725); Advanced view button + mount (B12 file was 8ec28b8ab396de892cefa7c9208382105e8f077dd65656a8aff234aefc7a578c, B11 ed1ae9af1143d061606f3c4afa4263f15ce7fd2ba5648572813eef0d3a629af6)
};
/** vite.config.ts of NuzeHub 1.3.5; B7 only adds the 4 plugin lines. */
const VITE_135 = "8fa57b47638a8bf31c7bde81646bc9d4b561ac542cc1df6c91c9ae9d35b086b1";

test("AUT (17 files) and the YTT UI (8 files) are byte-identical to NuzeHub 1.3.5; AUT keeps exactly its 10 rule kinds, none for YouTube", () => {
  assert.equal(Object.keys(PINNED).length, 21, "17 AUT + 8 YTT UI files, 4 of them shared");
  for (const [f, want] of Object.entries(PINNED)) assert.equal(sha(ROOT + f), want, f);
  const aut = readFileSync(ROOT + "src/lib/desk/automate.ts", "utf8");
  const kinds = /const KINDS = new Set<[^>]+>\(\[([^\]]+)\]\)/.exec(aut)?.[1].match(/"([^"]+)"/g)?.map((s) => s.slice(1, -1));
  assert.deepEqual(kinds, ["breaking-news", "refresh-news", "write-brief", "save-history", "price-move", "reminder", "hazard-quake", "hazard-volcano", "hazard-storm", "auto-archive"]);
  assert.ok(!/youtube|ytt|transcript|schedul/i.test(aut));
});

test("zero AUT coupling: the B7 modules import only node built-ins and the YTT engine modules they need; nothing that writes notes, fetches or spawns", () => {
  const allowed: Record<string, string[]> = {
    "schedule-due.ts": ["./schedule-config.ts"],
    "host-scheduler.ts": ["node:sqlite", "node:fs", "node:path", "node:url", "./state-store.ts", "./cooldown.ts", "./schedule-due.ts", "./schedule-config.ts", "./engine-select.ts", "../host/env-file.ts"], // Stage B9: engine choice + .env.local reader (native-engine.ts is a dynamic import in native mode only)
  };
  for (const f of B7) {
    const imps = importsOf(readFileSync(here + f, "utf8"));
    assert.deepEqual(imps.filter((i) => !allowed[f].includes(i)), [], f + " imports " + imps.join(", "));
    const src = strip(readFileSync(here + f, "utf8"));
    for (const banned of [/automat/i, /desk\//, /components\//, /child_process/, /\bspawn/, /(?<![.\w])exec\(/, /execSync|execFile/, /\bfetch\(/, /note-writer|note-format|writeNote/, /captions-/,
      /brain-adapter|\bbrain\b/, /rss-/, /writeFile|appendFile|mkdirSync|renameSync|unlinkSync|rmSync|copyFile/, /localStorage/, /NUZEHUB_VAULT|transcripts\//, /@\//]) {
      assert.ok(!banned.test(src), f + " must not contain " + banned);
    }
  }
  assert.ok(!/setTimeout|setInterval/.test(strip(readFileSync(here + "schedule-due.ts", "utf8"))), "the due-check is pure");
  for (const f of B7_TESTS) assert.ok(!importsOf(readFileSync(here + f, "utf8")).some((i) => /automat|desk\/|components\//.test(i)), f);
});

test("wiring: only the server-side plugin starts the scheduler; no component, route, server function, AUT or host module imports it", () => {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name) && !B7.includes(name) && !B7_TESTS.includes(name) && /from\s+["'][^"']*(host-scheduler|schedule-due)/.test(readFileSync(p, "utf8"))) hits.push(p);
    }
  };
  walk(ROOT + "src");
  walk(ROOT + "server");
  walk(ROOT + "scripts");
  assert.deepEqual(hits, [], "no static import of the B7 modules anywhere in src, server or scripts");
  const plugin = readFileSync(ROOT + "scripts/ytt-scheduler-plugin.mjs", "utf8");
  assert.ok(plugin.includes('join(root, "src", "lib", "youtube", "host-scheduler.ts")'), "the plugin is the one place that loads the scheduler");
  assert.deepEqual(importsOf(plugin), ["node:path", "node:url"], "the plugin loads the scheduler at run time only (never bundled)");
  assert.ok(/configurePreviewServer[\s\S]*closePreviewServer[\s\S]*configureServer/.test(plugin));
  assert.ok(!/transform|renderChunk|generateBundle|resolveId|load\(/.test(strip(plugin)), "server hooks only: nothing that can change a bundle");
  const vite = readFileSync(ROOT + "vite.config.ts", "utf8");
  const added = ["// @ts-expect-error JS plugin alongside the TS vite config\nimport { yttSchedulerPlugin } from \"./scripts/ytt-scheduler-plugin.mjs\";\n",
    "    // Stage B7: YTT host-side scheduler (shadow mode) in the server process; server hooks only, no bundle change.\n    yttSchedulerPlugin(),\n"];
  for (const a of added) assert.equal(vite.split(a).length, 2, "added once: " + a.trim());
  const back = added.reduce((s, a) => s.replace(a, ""), vite);
  assert.equal(createHash("sha256").update(back).digest("hex"), VITE_135, "vite.config.ts is 1.3.5 plus exactly the plugin lines");
});

test("shadow is the default and writes no notes: a full scheduler pass over due schedules leaves the vault and transcripts untouched", async () => {
  const d = mkdtempSync(join(tmpdir(), "b7-guard-"));
  try {
    const data = join(d, "data");
    const vault = join(d, "vault");
    mkdirSync(join(vault, "30 Resources", "YouTube"), { recursive: true });
    writeFileSync(join(vault, "30 Resources", "YouTube", "mine.md"), "# kept\n");
    const t0 = Date.parse("2027-01-04T12:00:00Z");
    const path = join(data, "youtube", "state.sqlite");
    const st = new YoutubeStateStore({ path, now: () => t0 });
    for (const c of ["UC_alpha_0001", "UC_bravo_0002"]) st.upsertChannel(c, { title: c });
    st.upsertPlaylist("PL_one_0001", { title: "One", follow: true, origin: "manual" });
    const sch = new YttScheduleStore(st, { now: () => t0, defaultTimezone: "America/New_York" });
    sch.save("channel", "UC_alpha_0001", { kind: "interval", everyMinutes: 15, enabled: true });
    sch.save("channel", "UC_bravo_0002", { kind: "clock", times: ["07:30"], enabled: true });
    sch.save("playlist", "PL_one_0001", { kind: "window", windowStart: "06:00", windowEnd: "10:00", everyMinutes: 60, enabled: true });
    st.close();
    const vaultBefore = readdirSync(join(vault, "30 Resources", "YouTube"));
    const s = new HostScheduler({ dataDir: data, env: { NUZEHUB_VAULT: vault, NUZEHUB_VAULT_MODE: "all" }, now: () => t0 + 86_400_000, handleSignals: false, log: () => undefined });
    assert.equal(s.mode, "shadow");
    const r = await s.tick();
    assert.equal(r.ran.length, 3);
    assert.ok(r.ran.every((x) => x.status === "shadow"));
    assert.deepEqual(readdirSync(join(vault, "30 Resources", "YouTube")), vaultBefore);
    assert.equal(readFileSync(join(vault, "30 Resources", "YouTube", "mine.md"), "utf8"), "# kept\n");
    assert.deepEqual(readdirSync(join(data, "youtube")).sort(), ["state.sqlite"]);
    assert.equal(existsSync(join(data, "youtube", "transcripts")), false);
    const db = new YoutubeStateStore({ path, readonly: true });
    assert.deepEqual(db.runs(10).map((x) => [x.notes_written, x.dry_run]), [[0, 1], [0, 1], [0, 1]]);
    db.close();
    assert.equal(s.status().notesWritten, 0);
    const plan = await shadowExecute({ scope: "playlist", key: "PL_one_0001" }, {} as never);
    assert.match(plan.detail, /nothing was fetched and no note was written/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("the B7 files and fixtures carry no secrets, IPs (other than loopback), MACs, e-mail (other than the MIT author line) or personal paths", () => {
  const PATH_PARTS = ["/" + "Users/", "/" + "home/", "/" + "Volumes/", "C:" + "\\"];
  const files = [...B7, ...B7_TESTS].map((f) => here + f);
  files.push(ROOT + "scripts/ytt-scheduler-plugin.mjs", ROOT + "fixtures/youtube-scheduler/child.ts");
  for (const f of files) {
    const text = readFileSync(f).toString("latin1");
    for (const bad of PATH_PARTS) assert.ok(!text.includes(bad), f + ": personal path " + bad);
    const ips = (text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) ?? []).filter((ip) => ip !== "127.0.0.1");
    assert.deepEqual(ips, [], f + ": IP address");
    assert.ok(!/\b[0-9a-f]{2}(:[0-9a-f]{2}){5}\b/i.test(text), f + ": MAC address");
    assert.ok(!new RegExp("AIza[0-9A-Za-z_-]{30,}|ya29\\.[0-9A-Za-z_-]{20,}|-----" + "BEGIN|sk-[A-Za-z0-9]{20,}").test(text), f + ": secret");
    const mails = (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []).filter((m) => m !== "davidprush@gmail.com");
    assert.deepEqual(mails, [], f + ": e-mail");
  }
});
