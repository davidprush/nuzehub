/** Stage B14 (Modular Plan): the brain spawn is gone. lib/youtube/cli.ts and the brain adapter are deleted, YTT always runs
 * NuzeHub's own engine, and no server code can start Second Brain's brain. Kept on purpose (named here): the Second Brain
 * importer (sb-import.ts, sb-import-cli.ts: a one-time tool that only reads SB files) and the vault adapter
 * (src/lib/host/vault.server.ts: Brain notes and Ideas in NUZEHUB_VAULT). MIT, David P. Rush <davidprush@gmail.com> */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const ROOT = here + "../../../";

function codeFiles(top: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d)) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p, rel + n + "/");
      else if (/\.(ts|tsx|mjs|js|cjs)$/.test(n) && !/\.test\.(ts|mjs)$/.test(n)) out.push(rel + n);
    }
  };
  walk(ROOT + top, top + "/");
  return out;
}

test("B14: cli.ts, brain-adapter.ts and brain-adapter.test.ts are deleted; the importer and the vault adapter are kept", () => {
  for (const f of ["cli.ts", "brain-adapter.ts", "brain-adapter.test.ts"]) assert.equal(existsSync(here + f), false, f);
  for (const f of ["src/lib/youtube/sb-import.ts", "src/lib/youtube/sb-import-cli.ts", "src/lib/host/vault.server.ts"]) assert.equal(existsSync(ROOT + f), true, f);
});

test("B14 grep proof: no server, bin or script code spawns brain, imports cli.ts or the brain adapter, or reads NUZEHUB_BRAIN / SB_BRAIN", () => {
  const files = [...codeFiles("src"), ...codeFiles("bin"), ...codeFiles("scripts")];
  assert.ok(files.length > 100, "walked " + files.length);
  const hits: string[] = [];
  for (const f of files) {
    // code only: comments may still tell the history (port.ts, pinned since B9, names the removed adapter in its header)
    const src = readFileSync(ROOT + f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    if (/youtube\/cli(\.ts)?["']|from "\.\/cli(\.ts)?"|brain-adapter|createBrainYouTubePort|brainYoutube|NUZEHUB_BRAIN|SB_BRAIN/.test(src)) hits.push(f + ": brain path reference");
    if (/child_process/.test(src) && /(spawn|execFile|execFileSync|spawnSync|exec)\(\s*["'`]brain["'`]/.test(src)) hits.push(f + ": spawns brain");
  }
  assert.deepEqual(hits, []);
  for (const f of ["src/lib/youtube/sb-import.ts", "src/lib/youtube/sb-import-cli.ts", "src/lib/host/vault.server.ts"]) {
    assert.doesNotMatch(readFileSync(ROOT + f, "utf8"), /child_process/, f + " starts no process");
  }
});

test("B14: the host scheduler mode is unchanged: shadow unless NUZEHUB_YT_ENGINE is exactly native", async () => {
  // loaded lazily: the B7 wiring guard allows no static import of host-scheduler.ts outside its own tests
  const { resolveMode } = await import("./host-scheduler.ts");
  assert.equal(resolveMode({}, undefined).mode, "shadow");
  assert.equal(resolveMode({}, "").mode, "shadow");
  assert.equal(resolveMode({}, "brain").mode, "shadow");
  assert.equal(resolveMode({}, "garbage").mode, "shadow");
  assert.equal(resolveMode({}, "native").mode, "native");
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "off" }, "native").mode, "off");
  assert.equal(resolveMode({ NUZEHUB_YTT_SCHEDULER: "shadow" }, "native").mode, "shadow");
});
