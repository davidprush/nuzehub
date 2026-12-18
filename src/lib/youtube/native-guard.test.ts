/** Stage B9 guard: the native engine is reached only through NUZEHUB_YT_ENGINE=native; the brain path, the port, the UI glue,
 * package files and the vite config are byte-for-byte B8's; the native modules never spawn brain.
 * MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const ROOT = here + "../../../";
const sha = (p: string): string => createHash("sha256").update(readFileSync(p)).digest("hex");

const PINNED: Record<string, string> = {
  "src/lib/youtube/port.ts": "6894469ae85def23f451f87c038627dd11c32bf0b733f42d60e2ac362fc76a19",
  "src/lib/youtube/queue.ts": "99ee9b9a49bb7e841ea275c10a82732279107f90bab6bba7efcc05f7f01e81c7", // Stage B14: brain-only parsing removed (B13 file was c525c2f5ea56938c66ca7696cff41762d264e76cb5857a27a25187bcafa82eaf)
  "src/lib/youtube/actions.ts": "65b0a353383cad15cc15f41442fea2e7d92b570d6ec05fab5f9e37e75fd3590e", // Stage B14: brain-only parsing removed (B13 file was cfdbed037f392e90feb86a3a4e78d1937fd583156eb143875c55d538dce80feb)
  "src/lib/youtube/server-fns.ts": "3c64d9369c38fa660f59b24882a13bc7ed7e180b9457bbbef71180bf61510727", // Stage B12: one manual-download server function added (B11 file was 5cb3c3815164cc9acf438e0ffe40bbeded881a7805d24fa6fd456a894a03f91e)
  "src/lib/youtube/client.ts": "dce2d61c638924e1691e2a56b28f5b2d3e6b3ff3368c6169bfe0096fdddeec20", // Stage B12: one manual-download helper added (B11 file was 3f0520d8e913c9e2e9b0be5cf48ff61ac377b1444666a46a97666399fb92dbeb)
  "package.json": "f023a82942a60d09084c5619f6123ee5a96bdbeb101ff1d5ebd3019056a8c8f1",
  "package-lock.json": "0fbdd0e9e1da28c7dc45bd6acfbd59e1d86531ad8c56ae0213eb069d47b5a916",
  "vite.config.ts": "6e2aa2f4815b7c6186351e3f2971a4be7d2ed10a978fa968c08ef47a7b7953ee",
  "scripts/ytt-scheduler-plugin.mjs": "beeef2a9f2c09a88ffe445340d8a2fe0e56e7699c50c350af8e9674e4392bb7e",
};

test("B8's port, RUN NOW text, UI glue, package files, vite config and scheduler plugin are unchanged (Stage B14: the brain path is deleted)", () => {
  for (const [f, h] of Object.entries(PINNED)) assert.equal(sha(ROOT + f), h, f);
  for (const gone of ["src/lib/youtube/cli.ts", "src/lib/youtube/brain-adapter.ts"]) assert.throws(() => readFileSync(ROOT + gone), /ENOENT/, gone);
});

test("native modules: no child_process, no brain, no CLI, no Second Brain adapter, no UI imports", () => {
  for (const f of ["native-engine.ts", "native-adapter.ts", "engine-select.ts"]) {
    const src = readFileSync(here + f, "utf8");
    const specs = [...src.matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)].map((m) => m[1]);
    for (const s of specs) {
      assert.ok(!/child_process|\/cli(\.ts)?$|brain-adapter|components|routes|automate|desk/.test(s), f + " imports " + s);
    }
    assert.doesNotMatch(src, /\bspawn\(|\bexecFile\(|brainYoutube\(/, f);
  }
});

test("who imports the native modules: only the host wiring, the scheduler's lazy native executor, and B9's own tests", () => {
  const allowed = new Set(["src/lib/host/youtube.server.ts", "src/lib/youtube/host-scheduler.ts", "src/lib/youtube/native-adapter.ts", "src/lib/youtube/native-engine.ts"]);
  const users: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d)) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p, rel + n + "/");
      else if (/\.(ts|tsx|mjs|js)$/.test(n) && !n.endsWith(".test.ts")) {
        if (/native-(engine|adapter)(\.ts)?["']/.test(readFileSync(p, "utf8"))) users.push(rel + n);
      }
    }
  };
  for (const top of ["src", "scripts"]) walk(ROOT + top, top + "/");
  for (const u of users) assert.ok(allowed.has(u), u + " must not import the native engine");
  assert.ok(users.includes("src/lib/host/youtube.server.ts"));
  assert.ok(users.includes("src/lib/youtube/host-scheduler.ts"));
  const hs = readFileSync(here + "host-scheduler.ts", "utf8");
  assert.match(hs, /import\("\.\/native-engine\.ts"\)/, "the scheduler loads the native engine lazily");
  assert.doesNotMatch(hs, /^import .*native-engine/m, "never statically");
});
