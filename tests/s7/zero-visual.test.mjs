// S7 hard gate: zero visual change. Every file changed since the base commit must be on the S7 allowlist, none
// may be a UI / CSS / layout / globe / theme / font / public asset file, and package.json / package-lock.json may
// differ from the base only in version, "bin" and the "test:s7" script.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BASE = "94485ad30f051f9c0c435f8c0d60310f0e4e15a0";
const git = (...args) => execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8" });

const ALLOWED = [
  /^bin\/nuzehub(\.mjs)?$/,
  /^ops-app\.toml$/,
  /^ops-role\.toml$/,
  /^package\.json$/,
  /^package-lock\.json$/,
  /^README\.md$/,
  /^CHANGELOG\.md$/,
  /^CHANGES\.md$/,
  /^\.gitignore$/,
  /^paste-blocks\/[A-Za-z-]+\.(zsh|md)$/,
  /^tests\/s7\/[A-Za-z0-9_.-]+$/,
  /^qa\/s7\/[A-Za-z0-9_.-]+$/,
  /^qa\/qa-tools\/mock-ollama\.mjs$/, // inherited lint error (empty catch) fixed; QA-only, not shipped
];
const VISUAL = [
  /^src\//,
  /^public\//,
  /^extension\//,
  /^server\//,
  /^screenshots\//,
  /^vite\.config\.ts$/,
  /^tsconfig\.json$/,
  /^index\.html$/,
  /\.(css|scss|tsx|jsx|svg|png|jpg|woff2?|ttf|otf)$/,
  /(globe|theme|layout|style|font)/i,
];

function changed() {
  const committed = git("diff", "--name-only", `${BASE}..HEAD`).split("\n");
  const working = git("diff", "--name-only", "HEAD").split("\n");
  const untracked = git("ls-files", "--others", "--exclude-standard").split("\n");
  return [...new Set([...committed, ...working, ...untracked].filter(Boolean))].sort();
}

test("base commit is the S7 base", () => {
  assert.equal(git("merge-base", BASE, "HEAD").trim(), BASE);
});

test("every changed file is on the S7 allowlist and none is a visual file", () => {
  const files = changed();
  assert.ok(files.length > 0);
  for (const f of files) {
    assert.ok(
      ALLOWED.some((re) => re.test(f)),
      `not on the S7 allowlist: ${f}`,
    );
    assert.ok(!VISUAL.some((re) => re.test(f)), `visual file changed: ${f}`);
  }
  const stat = git(
    "diff",
    "--stat",
    `${BASE}..HEAD`,
    "--",
    "src",
    "public",
    "extension",
    "server",
    "vite.config.ts",
  );
  assert.equal(
    stat.trim(),
    "",
    "git diff --stat over src/public/extension/server/vite.config.ts is empty",
  );
});

test("package.json differs from the base only in version, bin and scripts.test:s7", () => {
  const before = JSON.parse(git("show", `${BASE}:package.json`));
  const after = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  assert.equal(after.version, "1.1.0");
  assert.deepEqual(after.bin, { nuzehub: "bin/nuzehub" });
  const { test: _t, ...afterScripts } = { ...after.scripts };
  delete afterScripts["test:s7"];
  const { test: _b, ...beforeScripts } = { ...before.scripts };
  assert.deepEqual(afterScripts, beforeScripts);
  assert.equal(after.scripts.test, before.scripts.test);
  for (const k of Object.keys({ ...before, ...after })) {
    if (["version", "bin", "scripts"].includes(k)) continue;
    assert.deepEqual(after[k], before[k], `package.json ${k} changed`);
  }
});

test("package-lock.json differs from the base only in the root version fields", () => {
  const before = JSON.parse(git("show", `${BASE}:package-lock.json`));
  const after = JSON.parse(readFileSync(join(REPO, "package-lock.json"), "utf8"));
  assert.equal(after.version, "1.1.0");
  assert.equal(after.packages[""].version, "1.1.0");
  after.version = before.version;
  after.packages[""].version = before.packages[""].version;
  delete after.packages[""].bin;
  assert.deepEqual(after, before);
});
