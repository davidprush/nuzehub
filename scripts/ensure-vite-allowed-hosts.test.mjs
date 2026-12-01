// Proves the official allowedHosts line is in vite.config.ts once, survives an
// update or install copy, and is never duplicated. No live network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, cpSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO, "scripts", "ensure-vite-allowed-hosts.py");
const OFFICIAL = join(REPO, "vite.config.ts");
const LINE = 'allowedHosts: ["airhub.local", ".local"],';

const STOCK = `export default defineConfig(({ command, isPreview }) => ({
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
    watch: { ignored: ["**/data/**"] },
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
}));
`;

const countLine = (text) => {
  let n = 0;
  let from = 0;
  while (true) {
    const i = text.indexOf(LINE, from);
    if (i < 0) return n;
    n += 1;
    from = i + LINE.length;
  }
};

const runEnsure = (file) =>
  execFileSync("/usr/bin/python3", [SCRIPT, file], { encoding: "utf8" });

test("official vite.config.ts already has the exact line once and ensure is a no-op", () => {
  const before = readFileSync(OFFICIAL, "utf8");
  assert.equal(countLine(before), 1);
  assert.match(before, /server: \{[\s\S]*allowedHosts: \["airhub\.local", "\.local"\],[\s\S]*watch:/);
  assert.equal(before.includes("allowedHosts: true"), false);
  const tmp = mkdtempSync(join(tmpdir(), "nuze-125-official-"));
  const copy = join(tmp, "vite.config.ts");
  writeFileSync(copy, before);
  const out = runEnsure(copy);
  assert.match(out, /present once \(unchanged\)/);
  assert.equal(readFileSync(copy, "utf8"), before);
  rmSync(tmp, { recursive: true, force: true });
});

test("absent / old stock config: insert the line once, never duplicate on a second run", () => {
  const tmp = mkdtempSync(join(tmpdir(), "nuze-125-stock-"));
  const file = join(tmp, "vite.config.ts");
  writeFileSync(file, STOCK);
  assert.equal(countLine(STOCK), 0);
  const first = runEnsure(file);
  assert.match(first, /present once \(updated\)/);
  const mid = readFileSync(file, "utf8");
  assert.equal(countLine(mid), 1);
  assert.match(mid, /strictPort: true,\n    allowedHosts: \["airhub\.local", "\.local"\],\n    watch:/);
  assert.match(mid, /preview:[\s\S]*host: "127\.0\.0\.1"/);
  assert.equal(mid.includes("allowedHosts: true"), false);
  const second = runEnsure(file);
  assert.match(second, /present once \(unchanged\)/);
  assert.equal(readFileSync(file, "utf8"), mid);
  rmSync(tmp, { recursive: true, force: true });
});

test("line already present: leave the file, do not duplicate", () => {
  const tmp = mkdtempSync(join(tmpdir(), "nuze-125-present-"));
  const file = join(tmp, "vite.config.ts");
  const present = STOCK.replace(
    "    strictPort: true,\n",
    `    strictPort: true,\n    ${LINE}\n`,
  );
  writeFileSync(file, present);
  assert.equal(countLine(present), 1);
  const out = runEnsure(file);
  assert.match(out, /present once \(unchanged\)/);
  assert.equal(readFileSync(file, "utf8"), present);
  assert.equal(countLine(readFileSync(file, "utf8")), 1);
  rmSync(tmp, { recursive: true, force: true });
});

test("duplicate lines and allowedHosts: true collapse to one official line", () => {
  const tmp = mkdtempSync(join(tmpdir(), "nuze-125-dup-"));
  const file = join(tmp, "vite.config.ts");
  const dup = STOCK.replace(
    "    strictPort: true,\n",
    `    strictPort: true,\n    ${LINE}\n    ${LINE}\n    allowedHosts: true,\n`,
  );
  writeFileSync(file, dup);
  assert.ok(countLine(dup) >= 2);
  runEnsure(file);
  const after = readFileSync(file, "utf8");
  assert.equal(countLine(after), 1);
  assert.equal(after.includes("allowedHosts: true"), false);
  rmSync(tmp, { recursive: true, force: true });
});

// Mirrors the 1.2.x paste-block update find/cp (every file except data/, node_modules, .env)
// followed by the ensure helper. Official copy carries the line; ensure must not add a second.
test("the line survives an update or install copy and is never duplicated", () => {
  const tmp = mkdtempSync(join(tmpdir(), "nuze-125-copy-"));
  const ship = join(tmp, "ship");
  const destUpdate = join(tmp, "dest-update");
  const destPresent = join(tmp, "dest-present");
  const destFresh = join(tmp, "dest-fresh");
  mkdirSync(ship);
  mkdirSync(destUpdate);
  mkdirSync(destPresent);
  const official = readFileSync(OFFICIAL, "utf8");
  writeFileSync(join(ship, "vite.config.ts"), official);
  writeFileSync(join(ship, "package.json"), readFileSync(join(REPO, "package.json")));
  writeFileSync(join(destUpdate, "vite.config.ts"), STOCK); // absent / old stock
  const presentLocal = STOCK.replace(
    "    strictPort: true,\n",
    `    strictPort: true,\n    ${LINE}\n`,
  );
  writeFileSync(join(destPresent, "vite.config.ts"), presentLocal);
  writeFileSync(join(destUpdate, ".env.local"), "KEEP=1\n");
  mkdirSync(join(destUpdate, "data"));
  writeFileSync(join(destUpdate, "data", "instance.json"), "{\"k\":1}\n");

  const copyDesk = (dest) => {
    cpSync(join(ship, "vite.config.ts"), join(dest, "vite.config.ts"));
    cpSync(join(ship, "package.json"), join(dest, "package.json"));
    const out = runEnsure(join(dest, "vite.config.ts"));
    return out;
  };

  const absentOut = copyDesk(destUpdate);
  assert.match(absentOut, /present once \(unchanged\)/); // official already had the line
  assert.equal(countLine(readFileSync(join(destUpdate, "vite.config.ts"), "utf8")), 1);
  assert.equal(readFileSync(join(destUpdate, "vite.config.ts"), "utf8"), official);
  assert.equal(readFileSync(join(destUpdate, ".env.local"), "utf8"), "KEEP=1\n");
  assert.equal(readFileSync(join(destUpdate, "data", "instance.json"), "utf8"), '{"k":1}\n');

  const presentOut = copyDesk(destPresent);
  assert.match(presentOut, /present once \(unchanged\)/);
  assert.equal(countLine(readFileSync(join(destPresent, "vite.config.ts"), "utf8")), 1);
  assert.equal(readFileSync(join(destPresent, "vite.config.ts"), "utf8"), official);

  mkdirSync(destFresh);
  cpSync(join(ship, "vite.config.ts"), join(destFresh, "vite.config.ts"));
  const freshOut = runEnsure(join(destFresh, "vite.config.ts"));
  assert.match(freshOut, /present once \(unchanged\)/);
  assert.equal(countLine(readFileSync(join(destFresh, "vite.config.ts"), "utf8")), 1);

  rmSync(tmp, { recursive: true, force: true });
});
