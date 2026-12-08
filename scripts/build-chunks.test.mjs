// 1.2.11 (B): after `vite build`, no client JS chunk may be over 500 kB (Vite's warning threshold, 1 kB = 1000 bytes),
// and the build log (NUZEHUB_BUILD_LOG, optional) must carry no INEFFECTIVE_DYNAMIC_IMPORT or "larger than 500 kB" warning.
// 1.2.10 fails this: globe-view 1,931 kB, routes 977 kB. Skips when there is no build output.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = new URL("..", import.meta.url).pathname;
const ASSETS = process.env.NUZEHUB_BUILD_ASSETS || join(ROOT, ".vercel/output/static/assets");
const LIMIT = 500 * 1000;

test("1.2.11 build: every client JS chunk is under 500 kB", (t) => {
  if (!existsSync(ASSETS)) {
    t.skip(`no build output at ${ASSETS}`);
    return;
  }
  const chunks = readdirSync(ASSETS)
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({ name, bytes: statSync(join(ASSETS, name)).size }))
    .sort((a, b) => b.bytes - a.bytes);
  assert.ok(chunks.length > 0, "no client chunks found");
  const over = chunks.filter((chunk) => chunk.bytes >= LIMIT).map((chunk) => `${chunk.name} ${(chunk.bytes / 1000).toFixed(2)} kB`);
  assert.deepEqual(over, [], `client chunks over 500 kB:\n  ${over.join("\n  ")}`);
});

test("1.2.11 build: no INEFFECTIVE_DYNAMIC_IMPORT and no large-chunk warning in the build log", (t) => {
  const log = process.env.NUZEHUB_BUILD_LOG;
  if (!log || !existsSync(log)) {
    t.skip("NUZEHUB_BUILD_LOG not set");
    return;
  }
  const text = readFileSync(log, "utf8");
  const client = text.split(/building ssr environment/)[0] ?? text;
  assert.doesNotMatch(client, /INEFFECTIVE_DYNAMIC_IMPORT|dynamically imported by .* but also statically imported/i);
  assert.doesNotMatch(client, /larger than 500 kB/i);
});

// 1.2.11: a size-split chunk group once produced globe-libs parts that import each other; the globe then threw
// "t is not a constructor" at load. No client chunk may sit on a static import cycle.
test("1.2.11 build: no static import cycle between client chunks", (t) => {
  if (!existsSync(ASSETS)) {
    t.skip(`no build output at ${ASSETS}`);
    return;
  }
  const names = readdirSync(ASSETS).filter((name) => name.endsWith(".js"));
  const edges = new Map();
  for (const name of names) {
    const text = readFileSync(join(ASSETS, name), "utf8");
    const deps = new Set();
    for (const m of text.matchAll(/(?:^|[;}\s])import\s*(?:[\w$*{}\s,]+from\s*)?["']\.\/([^"']+\.js)["']/g)) deps.add(m[1]);
    edges.set(name, [...deps].filter((dep) => !/^rolldown-runtime/.test(dep)));
  }
  const cycles = [];
  const state = new Map();
  const walk = (node, path) => {
    state.set(node, 1);
    for (const dep of edges.get(node) ?? []) {
      if (state.get(dep) === 1) cycles.push([...path.slice(path.indexOf(dep)), dep].join(" -> "));
      else if (!state.has(dep)) walk(dep, [...path, dep]);
    }
    state.set(node, 2);
  };
  for (const name of names) if (!state.has(name)) walk(name, [name]);
  assert.deepEqual(cycles, [], `static import cycles:\n  ${cycles.join("\n  ")}`);
});
