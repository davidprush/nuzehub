import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const fixtures = join(here, "fixtures", "v1.2.0");
const officialHud = join(repo, "docs", "screenshots", "transcripts-reader-hud.png");
const officialGithub = join(repo, "docs", "screenshots", "transcripts-reader-github.png");

// Split so this file itself does not contain the forbidden path strings.
const VOL = "/Volumes/" + "Work";
const DESK = "~/" + "Desktop";

const ALLOWED = [
  new RegExp(`Never use \`?${DESK.replace("/", "\\/")}\`?`),
  new RegExp(`Nothing goes on \`?${DESK.replace("/", "\\/")}\`?`),
  new RegExp(`there are no \`${VOL}\` or \`${DESK}\` paths`, "i"),
  new RegExp(`zero \`${VOL}\` or \`${DESK}\``, "i"),
  new RegExp(`zero \`${VOL}\` paths`, "i"),
];

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  ".vercel",
  "coverage",
  ".next",
  "fixtures",
]);

function pyInspect(png) {
  const result = spawnSync("python3", [join(here, "reader-open.py"), png], { encoding: "utf8" });
  const line = (result.stdout || "").trim().split("\n").at(-1) || "";
  return { status: result.status, line, stdout: result.stdout, stderr: result.stderr };
}

function isOpenLine(line) {
  return line.startsWith("OPEN ");
}

function collectFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name === "test-blocks.zsh") continue;
    const path = join(dir, name);
    let st;
    try {
      st = statSync(path);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      collectFiles(path, out);
      continue;
    }
    if (!st.isFile()) continue;
    if (/\.(png|jpg|jpeg|webp|gif|woff2?|ttf|ico|zip|sqlite)$/i.test(name)) continue;
    out.push(path);
  }
  return out;
}

function workHits(text) {
  const hits = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    let rest = line;
    for (const re of ALLOWED) rest = rest.replace(re, "");
    if (rest.includes(VOL) || rest.includes(DESK)) {
      hits.push(`${i + 1}:${line}`);
    }
  }
  return hits;
}

function scanTree(root) {
  const hits = [];
  for (const path of collectFiles(root)) {
    let buf;
    try {
      buf = readFileSync(path);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    let text;
    try {
      text = buf.toString("utf8");
    } catch {
      continue;
    }
    const local = workHits(text);
    if (local.length) hits.push(...local.map((row) => `${relative(root, path)}:${row}`));
  }
  return hits;
}

test("(a) official 1.2.1 reader shots show the OPEN transcript (Watch on)", () => {
  for (const png of [officialHud, officialGithub]) {
    assert.ok(existsSync(png), `missing ${png}`);
    const result = pyInspect(png);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(isOpenLine(result.line), result.line);
  }
});

test("(a) the same assertion fails on the 1.2.0 official reader PNGs", () => {
  for (const name of ["transcripts-reader-hud.png", "transcripts-reader-github.png"]) {
    const png = join(fixtures, name);
    const result = pyInspect(png);
    assert.notEqual(result.status, 0, `1.2.0 ${name} should not pass as an open reader: ${result.line}`);
    assert.ok(result.line.startsWith("NOT-OPEN "), result.line);
  }
});

test("(b) run-s7.zsh runs only cli.test.mjs and does not invoke zero-visual.test.mjs", () => {
  const current = readFileSync(join(repo, "tests", "s7", "run-s7.zsh"), "utf8");
  const legacy = readFileSync(join(fixtures, "run-s7.zsh"), "utf8");
  assert.match(current, /node --test tests\/s7\/cli\.test\.mjs/);
  assert.doesNotMatch(current, /zero-visual\.test\.mjs/);
  assert.doesNotMatch(current, /^node --test tests\/s7\/$/m);
  assert.match(legacy, /^node --test tests\/s7\/$/m);
  assert.doesNotMatch(legacy, /cli\.test\.mjs/);
});

test("(c) the tree has no work-volume or desktop paths except allowed sentences", () => {
  const now = scanTree(repo);
  assert.deepEqual(now, [], now.join("\n"));
  const legacy = workHits(readFileSync(join(fixtures, "work-path-hits.txt"), "utf8"));
  assert.ok(legacy.length > 0, "1.2.0 fixture must still contain work-volume paths");
});
