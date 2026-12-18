/** Stage B5: shadow only + hygiene for the state store and note writer. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const B5 = ["state-store.ts", "note-format.ts", "note-writer.ts"];
const B5_TESTS = ["state-store.test.ts", "note-format.test.ts", "note-writer.test.ts", "store-shadow.test.ts"];
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const importsOf = (src: string): string[] => [...src.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);

test("nothing in NuzeHub imports the B5 modules yet (server, port, adapter, AUT, CLI, components, other modules, scripts)", () => {
  const own = new Set([...B5, ...B5_TESTS, "host-scheduler.ts", "host-scheduler.test.ts", "host-scheduler-process.test.ts", "host-scheduler-shadow.test.ts", "sb-import.ts", "sb-import.test.ts", "sb-import-guard.test.ts", "native-engine.ts", "native-adapter.ts", "native-engine.test.ts", "native-adapter.test.ts", "host-scheduler-native.test.ts", "engine-select.test.ts", "native-guard.test.ts", "schedule-host.ts"]); // Stage B11: the settings pane writes B6 schedules through the B5 store // Stage B7: the host scheduler (shadow mode) is the one sanctioned user; Stage B8: the Second Brain importer; Stage B9: the native engine
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name) && !own.has(name) && /from\s+["'][^"']*(state-store|note-format|note-writer)(\.ts)?["']/.test(readFileSync(p, "utf8"))) hits.push(p);
    }
  };
  walk(here + "../../");
  walk(here + "../../../server");
  walk(here + "../../../scripts");
  assert.deepEqual(hits, []);
  const server = readFileSync(here + "../host/youtube.server.ts", "utf8");
  assert.ok(!/state-store|note-writer|note-format/.test(server));
});

test("module boundaries: note-format is pure; note-writer uses only fs/path/crypto + note-format; state-store only node:sqlite/fs/path", () => {
  const allowed: Record<string, string[]> = {
    "note-format.ts": [],
    "note-writer.ts": ["node:fs", "node:crypto", "node:path", "./note-format.ts"],
    "state-store.ts": ["node:sqlite", "node:fs", "node:path"],
  };
  for (const f of B5) {
    const imps = importsOf(readFileSync(here + f, "utf8"));
    assert.deepEqual(imps.filter((i) => !allowed[f].includes(i)), [], f + " imports " + imps.join(", "));
  }
  for (const f of B5) {
    const src = strip(readFileSync(here + f, "utf8"));
    for (const banned of [/child_process/, /\bfetch\(/, /\bspawn/, /(?<![.\w])exec\(/, /execSync|execFile/, /localStorage/, /cooldown\.ts|cooldown-store|cooldown-sqlite-store/, /captions-/, /brain-adapter/]) {
      assert.ok(!banned.test(src), f + " must not contain " + banned);
    }
  }
  assert.ok(!/process\.env/.test(strip(readFileSync(here + "state-store.ts", "utf8"))));
});

test("the B5 files and fixtures carry no secrets, IPs (other than loopback), MACs, e-mail (other than the MIT author line) or personal paths", () => {
  const PATH_PARTS = ["/" + "Users/", "/" + "home/", "/" + "Volumes/", "C:" + "\\"];
  const files = [...B5, ...B5_TESTS].map((f) => here + f);
  const fxDir = new URL("../../../fixtures/youtube-store/", import.meta.url).pathname;
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk(fxDir);
  assert.ok(files.length >= 18, "files scanned: " + files.length);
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

test("the Second Brain fixtures are complete: 46 names, 10 + 6 front matter cases, 13 note scenarios, 81 state operations, the schema-3 file", () => {
  const fx = (p: string) => JSON.parse(readFileSync(new URL("../../../fixtures/youtube-store/" + p, import.meta.url), "utf8"));
  assert.equal(fx("expected/names.sb.json").names.length, 46);
  assert.deepEqual([fx("expected/frontmatter.sb.json").split.length, fx("expected/frontmatter.sb.json").dump.length], [10, 6]);
  assert.equal(fx("expected/notes.sb.json").scenarios.length, 13);
  assert.equal(fx("expected/state.sb.json").ops.length, 81);
  const head = readFileSync(new URL("../../../fixtures/youtube-store/sb-v3-state.sqlite", import.meta.url)).subarray(0, 16).toString("latin1");
  assert.equal(head, "SQLite format 3\u0000");
});
