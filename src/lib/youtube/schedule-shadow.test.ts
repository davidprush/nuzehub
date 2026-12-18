/** Stage B6: shadow only, zero AUT coupling, AUT byte-identical to 1.3.5 / B5, hygiene. MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const B6 = ["schedule-config.ts", "schedule-store.ts", "schedule-check.ts", "schedule-check-cli.ts"];
const B6_TESTS = ["schedule-config.test.ts", "schedule-store.test.ts", "schedule-check.test.ts", "schedule-shadow.test.ts"];
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const importsOf = (src: string): string[] => [...src.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
const sha = (p: string): string => createHash("sha256").update(readFileSync(p)).digest("hex");

/** AUT files as shipped in NuzeHub 1.3.5 (identical in nuzehub-b5). */
const AUT_SHA256: Record<string, string> = {
  "src/lib/desk/automate.ts": "42de4e5a9b77011948b3929e1d800dd5d77e4fb71f553850760dab59258bd4c9",
  "src/components/desk/automate.tsx": "1157f36e168a7c1b7ced4ffa1ead8c7efc8b4323064d83a4edd595acd89f8671",
  "src/components/desk/automation-notices.tsx": "a7dde491a12073ea229b7081e0d15dcb3dd5e81c7751ee7513ee4fa09b3f1e3e",
  "src/lib/desk/automate-hazard.test.ts": "4400b233df9366d336fa63341dcdfa99df6eb2acc7f190110f5c3d727313b623",
};
const ROOT = here + "../../../";

test("zero AUT coupling: B6 modules import only node built-ins and each other; no automate / desk / components / other engines", () => {
  const allowed: Record<string, string[]> = {
    "schedule-config.ts": [],
    "schedule-store.ts": ["node:sqlite", "./schedule-config.ts"],
    "schedule-check.ts": ["node:sqlite", "node:fs", "node:path", "node:url", "./schedule-config.ts"],
    "schedule-check-cli.ts": ["./schedule-check.ts"],
  };
  for (const f of B6) {
    const imps = importsOf(readFileSync(here + f, "utf8"));
    assert.deepEqual(imps.filter((i) => !allowed[f].includes(i)), [], f + " imports " + imps.join(", "));
    const src = strip(readFileSync(here + f, "utf8"));
    for (const banned of [/automat/i, /desk\//, /components\//, /child_process/, /\bspawn/, /(?<![.\w])exec\(/, /execSync|execFile/, /\bfetch\(/, /setTimeout|setInterval|setImmediate/,
      /cooldown/, /captions-/, /brain-adapter/, /state-store/, /note-writer|note-format/, /rss-/, /localStorage/, /process\.env/, /@\//]) {
      assert.ok(!banned.test(src), f + " must not contain " + banned);
    }
  }
  for (const f of B6_TESTS) {
    const imps = importsOf(readFileSync(here + f, "utf8"));
    assert.ok(!imps.some((i) => /automat|desk\/|components\//.test(i)), f + " imports " + imps.join(", "));
  }
});

test("shadow only: nothing in NuzeHub imports the B6 modules (server, port, adapter, AUT, CLI, components, routes, scripts)", () => {
  const own = new Set([...B6, ...B6_TESTS, "schedule-due.ts", "schedule-due.test.ts", "host-scheduler.ts", "host-scheduler.test.ts", "host-scheduler-process.test.ts", "host-scheduler-shadow.test.ts", "host-scheduler-native.test.ts", "schedule-pane.ts", "schedule-host.ts", "schedule-pane.test.ts"]); // Stage B11: the YTT settings pane (schedule-pane.ts / schedule-host.ts) is the sanctioned reader and writer of the B6 schedules // Stage B7: the due-check + host scheduler are the sanctioned users; Stage B9: + the native-mode tests
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name) && !own.has(name) && /from\s+["'][^"']*schedule-(config|store|check|check-cli)(\.ts)?["']/.test(readFileSync(p, "utf8"))) hits.push(p);
    }
  };
  walk(ROOT + "src");
  walk(ROOT + "server");
  walk(ROOT + "scripts");
  assert.deepEqual(hits, []);
  for (const f of ["src/lib/host/youtube.server.ts", "src/lib/youtube/port.ts", "src/lib/youtube/server-fns.ts", "src/lib/desk/automate.ts"]) {
    assert.ok(!/schedule-(config|store|check)/.test(readFileSync(ROOT + f, "utf8")), f);
  }
});

test("AUT is byte-identical to NuzeHub 1.3.5 / nuzehub-b5 and still has exactly its 10 rule kinds", () => {
  for (const [f, want] of Object.entries(AUT_SHA256)) assert.equal(sha(ROOT + f), want, f);
  const aut = readFileSync(ROOT + "src/lib/desk/automate.ts", "utf8");
  const kinds = /const KINDS = new Set<[^>]+>\(\[([^\]]+)\]\)/.exec(aut)?.[1].match(/"([^"]+)"/g)?.map((s) => s.slice(1, -1));
  assert.deepEqual(kinds, ["breaking-news", "refresh-news", "write-brief", "save-history", "price-move", "reminder", "hazard-quake", "hazard-volcano", "hazard-storm", "auto-archive"]);
  assert.ok(!/youtube|ytt|transcript/i.test(aut), "AUT has no YouTube rule");
});

test("the B6 files and fixtures carry no secrets, IPs (other than loopback), MACs, e-mail (other than the MIT author line) or personal paths", () => {
  const PATH_PARTS = ["/" + "Users/", "/" + "home/", "/" + "Volumes/", "C:" + "\\"];
  const files = [...B6, ...B6_TESTS].map((f) => here + f);
  const fxDir = ROOT + "fixtures/youtube-schedule/";
  for (const n of readdirSync(fxDir)) files.push(fxDir + n);
  assert.equal(files.length, 11, "files scanned");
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
