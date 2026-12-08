// Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
// SPDX-License-Identifier: MIT
//
// NuzeHub 1.2.6 (F1): `npm run dev` showed only "Something went wrong" because
// node:fs reached the browser through a value import of src/lib/youtube/snapshot.ts.
// Vite dev serves modules unbundled, so a node:* import anywhere in the client graph
// breaks the page even when the production build tree-shakes it away.
//
// This walks the static, value (non-type) import graph from the client entry points
// and fails if any reachable module imports node:* or a bare Node built-in.
// *.server.ts(x) modules are the host boundary and are not followed: the client only
// reaches them through createServerOnlyFn(() => import(...)), a dynamic import.
import assert from "node:assert/strict";
import { builtinModules } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const BUILTINS = new Set(builtinModules);
const EXTS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];

export function staticValueImports(code) {
  const text = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const out = [];
  const re = /(?:^|[;\n])\s*(import|export)\s+(type\s+)?([^;"'`]*?)\s*from\s*["']([^"']+)["']|(?:^|[;\n])\s*import\s*["']([^"']+)["']/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[5]) { out.push(m[5]); continue; }
    if (m[2]) continue; // import type / export type
    const clause = m[3].trim();
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces) {
      const names = braces[1].split(",").map((s) => s.trim()).filter(Boolean);
      if (names.length && names.every((n) => n.startsWith("type "))) continue;
    }
    if (m[1] === "export" && !clause.startsWith("{") && !clause.startsWith("*")) continue;
    out.push(m[4]);
  }
  return out;
}

function resolveLocal(spec, from) {
  let base;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  for (const e of EXTS) {
    const p = base + e;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

export function nodeLeaks(entries) {
  const seen = new Set();
  const leaks = [];
  const stack = entries.map((e) => [e, [relative(ROOT, e)]]);
  while (stack.length) {
    const [file, chain] = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (/\.server\.(ts|tsx)$/.test(file)) continue;
    if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
    for (const spec of staticValueImports(readFileSync(file, "utf8"))) {
      if (spec.startsWith("node:") || BUILTINS.has(spec.split("/")[0])) {
        leaks.push(`${chain.join(" <- ")} imports ${spec}`);
        continue;
      }
      const next = resolveLocal(spec, file);
      if (next && !seen.has(next)) stack.push([next, [relative(ROOT, next), ...chain]]);
    }
  }
  return { leaks, visited: seen.size };
}

const ENTRIES = ["src/router.tsx", "src/routes/__root.tsx", "src/routes/index.tsx"].map((p) => join(ROOT, p));

test("no node:* module is reachable from the client entry points (dev works unbundled)", () => {
  const { leaks, visited } = nodeLeaks(ENTRIES);
  assert.ok(visited > 50, `walked only ${visited} modules; the walker is broken`);
  assert.deepEqual(leaks, []);
});

test("the desk store reaches the Transcripts snapshot only through the client-safe core", () => {
  const store = readFileSync(join(SRC, "lib/youtube/store.ts"), "utf8");
  assert.ok(staticValueImports(store).includes("./snapshot-core.ts"));
  assert.ok(!staticValueImports(store).includes("./snapshot.ts"));
  const core = readFileSync(join(SRC, "lib/youtube/snapshot-core.ts"), "utf8");
  assert.deepEqual(staticValueImports(core).filter((s) => s.startsWith("node:")), []);
});

test("the walker catches the 1.2.5 leak shape", () => {
  const leaky = 'import type { A } from "./a";\nimport { emptySnapshot } from "./snapshot.ts";\nimport { readdirSync } from "node:fs";\n';
  assert.deepEqual(staticValueImports(leaky), ["./snapshot.ts", "node:fs"]);
  assert.deepEqual(staticValueImports('import { type A, type B } from "x";'), []);
  assert.deepEqual(staticValueImports('export { a } from "./a.ts";\nexport type { T } from "./t.ts";'), ["./a.ts"]);
});
