/** Stage B8 guard: the Second Brain importer is read-only on Second Brain, has no network, no processes, no AUT / UI / brain
 * coupling, nothing in NuzeHub imports it, and the files and fixtures carry no personal data. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSbImport } from "./sb-import.ts";

const here = new URL(".", import.meta.url).pathname;
const ROOT = here + "../../../";
const B8 = ["sb-import.ts", "sb-import-cli.ts"];
const B8_TESTS = ["sb-import.test.ts", "sb-import-guard.test.ts"];
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const importsOf = (src: string): string[] => [...src.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
const sha = (p: string): string => createHash("sha256").update(readFileSync(p)).digest("hex");

test("module boundaries: the importer uses only node:sqlite/crypto/fs/path/url + the B5 store and note format; the CLI only the importer", () => {
  const allowed: Record<string, string[]> = {
    "sb-import.ts": ["node:sqlite", "node:crypto", "node:fs", "node:path", "node:url", "./state-store.ts", "./note-format.ts"],
    "sb-import-cli.ts": ["node:fs", "node:os", "node:path", "./sb-import.ts"],
  };
  for (const f of B8) {
    const imps = importsOf(readFileSync(here + f, "utf8"));
    assert.deepEqual(imps.filter((i) => !allowed[f].includes(i)), [], f + " imports " + imps.join(", "));
  }
  for (const f of B8_TESTS) {
    const imps = importsOf(readFileSync(here + f, "utf8"));
    assert.ok(!imps.some((i) => /automat|desk\/|components\/|routes\/|\.\/cli\.ts|brain-adapter|captions-|rss-|schedule-/.test(i)), f + " imports " + imps.join(", "));
  }
});

test("no network, no processes, no timers, no AUT / UI / brain paths, no file writes and no process.env in the importer", () => {
  for (const f of B8) {
    const src = strip(readFileSync(here + f, "utf8"));
    for (const banned of [/child_process/, /\bspawn/, /(?<![.\w])exec\(/, /execSync|execFile|fork\(/, /\bfetch\(/, /node:(http|https|net|tls|dgram|dns)/, /XMLHttpRequest|WebSocket/,
      /setTimeout|setInterval|setImmediate/, /automat/i, /components\//, /routes\//, /\.\/cli\.ts/, /brain-adapter|captions-|rss-|host-scheduler|schedule-store|schedule-config/, /localStorage/,
      /\bbrain\s+youtube/, /yt-dlp\s+--/]) {
      assert.ok(!banned.test(src), f + " must not contain " + banned);
    }
    for (const write of [/writeFile/, /appendFile/, /renameSync|rename\(/, /unlink/, /\brmSync|\brm\(/, /mkdir/, /chmod|chown|utimes|truncate/, /copyFile|cpSync/, /createWriteStream/, /symlink|linkSync/, /openSync/]) {
      assert.ok(!write.test(src), f + " must not write files directly: " + write);
    }
  }
  const lib = strip(readFileSync(here + "sb-import.ts", "utf8"));
  assert.ok(!/process\./.test(lib), "the library reads no environment and never exits");
  assert.match(lib, /readOnly: true/);
  assert.match(lib, /immutable/);
  assert.ok(!/INSERT[^"]*schedules|UPDATE\s+schedules|"schedules"/.test(lib), "never writes schedules");
  assert.ok(!/DELETE\s+FROM|DROP\s+TABLE|UPDATE\s+"?\w+"?\s+SET/i.test(lib), "only inserts (never updates or deletes a row)");
});

test("shadow only: nothing in NuzeHub imports the importer (server, port, adapter, AUT, CLI, components, routes, scripts, vite config)", () => {
  const own = new Set([...B8, ...B8_TESTS]);
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (name === "node_modules" || name.startsWith(".")) continue;
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name) && !own.has(name) && /from\s+["'][^"']*sb-import/.test(readFileSync(p, "utf8"))) hits.push(p);
    }
  };
  walk(ROOT + "src");
  walk(ROOT + "server");
  walk(ROOT + "scripts");
  assert.deepEqual(hits, []);
  assert.ok(!/sb-import/.test(readFileSync(ROOT + "vite.config.ts", "utf8")));
  assert.equal(sha(ROOT + "vite.config.ts"), "6e2aa2f4815b7c6186351e3f2971a4be7d2ed10a978fa968c08ef47a7b7953ee", "vite.config.ts is B7's");
  assert.equal(sha(ROOT + "package.json"), "f023a82942a60d09084c5619f6123ee5a96bdbeb101ff1d5ebd3019056a8c8f1", "package.json unchanged (no new dependencies)");
  assert.equal(sha(ROOT + "package-lock.json"), "0fbdd0e9e1da28c7dc45bd6acfbd59e1d86531ad8c56ae0213eb069d47b5a916", "package-lock.json unchanged");
});

test("at run time: a full dry run + apply makes no network call (fetch is trapped) and touches nothing outside the target", () => {
  const dir = mkdtempSync(join(tmpdir(), "b8-guard-"));
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (() => {
    calls++;
    throw new Error("network");
  }) as typeof fetch;
  try {
    const FX = ROOT + "fixtures/youtube-sb-import/";
    cpSync(FX, join(dir, "sb"), { recursive: true });
    const o = { sbState: join(dir, "sb/sb-data/youtube/state.sqlite"), sbConfig: join(dir, "sb/config/youtube.toml"), vault: join(dir, "sb/vault"), target: join(dir, "nh/state.sqlite") };
    const before = readdirSync(join(dir, "sb"), { recursive: true }).length;
    runSbImport(o);
    runSbImport({ ...o, apply: true });
    assert.equal(calls, 0);
    assert.equal(readdirSync(join(dir, "sb"), { recursive: true }).length, before);
    assert.deepEqual(readdirSync(join(dir, "nh")).filter((n) => !/^state\.sqlite(-wal|-shm)?$/.test(n)), []);
  } finally {
    globalThis.fetch = real;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the B8 files and fixtures carry no secrets, IPs (other than loopback), MACs, e-mail (other than the MIT author line) or personal paths", () => {
  const PATH_PARTS = ["/" + "Users/", "/" + "home/", "/" + "Volumes/", "C:" + "\\"];
  const files = [...B8, ...B8_TESTS].map((f) => here + f);
  const fxDir = ROOT + "fixtures/youtube-sb-import/";
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk(fxDir);
  assert.ok(files.length >= 28, "files scanned: " + files.length);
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

test("the Second Brain fixtures are complete: schema-3 state with every state.py table, schema 1/2/empty/partial/newer/corrupt files, 4 configs, 13 vault files", () => {
  const FX = ROOT + "fixtures/youtube-sb-import/";
  for (const f of ["sb-data/youtube/state.sqlite", "sb-v1-state.sqlite", "sb-v2-state.sqlite", "sb-empty-state.sqlite", "sb-partial-state.sqlite", "sb-newer-state.sqlite", "sb-corrupt-state.sqlite"]) {
    assert.equal(readFileSync(FX + f).subarray(0, 16).toString("latin1"), "SQLite format 3\u0000", f);
  }
  assert.deepEqual(readdirSync(FX + "config").sort(), ["youtube-credential.toml", "youtube-invalid.toml", "youtube-newer.toml", "youtube.toml"]);
  assert.equal(readdirSync(FX + "vault", { recursive: true }).filter((n) => String(n).endsWith(".md") || String(n).endsWith(".sb-tmp")).length, 13);
});
