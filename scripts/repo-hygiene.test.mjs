/**
 * Stage D6: the repo privacy and secret scan (scripts/repo-hygiene.mjs). Runs under npm test (scripts/**\/*.test.mjs).
 * Planted values are built by joining pieces so this file never matches its own rules. MIT, David P. Rush.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { ALLOW, redact, scanPath, scanRepo, scanText, zipEntries } from "./repo-hygiene.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const j = (...p) => p.join("");
let HAS_GIT = true;
try {
  execFileSync("git", ["--version"], { stdio: "ignore" });
} catch {
  HAS_GIT = false;
}
const rules = (text, file) => scanText(text, file).findings.map((f) => f.rule);

test("D6 case: every rule catches a planted value", () => {
  const cases = [
    ["private-key", j("-----BEGIN ", "OPENSSH PRIVATE KEY-----")],
    ["private-key", j("-----BEGIN ", "RSA PRIVATE KEY-----")],
    ["api-key", j('const k = "sk-', "proj-", "Ab3dEf6hIj9kLm2nOp5qRs8t", '"')],
    ["api-key", j("token: gh", "p_", "a".repeat(36))],
    ["api-key", j("AK", "IA", "ABCDEFGHIJKLMNOP")],
    ["api-key", j("AI", "za", "S".repeat(35))],
    ["api-key", j("xai-", "Zx".repeat(15))],
    ["api-key", j("tskey-", "auth-", "k".repeat(24))],
    ["key-url", j("https://example.invalid/feed", "?key=", "abc123DEF456")],
    ["key-url", j("http://host:8080/", "?token=", "0123456789abcdef")],
    ["bearer", j("Authorization: Bear", "er ", "eyJhbGciOiJIUzI1NiJ9abcdef")],
    ["private-ip", j("http://192", ".168.1.20:8080")],
    ["private-ip", j("host 10", ".0.0.5")],
    ["private-ip", j("172", ".20.3.4")],
    ["private-ip", j("tailscale 100", ".101.7.9")],
    ["private-ip", j("169", ".254.10.10")],
    ["mac-address", j("ether a4:83:", "e7:12:34:56")],
    ["mac-address", j("A4-83-E7", "-12-34-56")],
    ["street-address", j("lives at 1428 ", "Elm Street, ")],
    ["street-address", j("12 N Oak ", "Ave")],
    ["home-path", j("/Us", "ers/da", "vid/Sites/nuzehub-v1")],
    ["home-path", j("cd /home/", "david/x")],
  ];
  for (const [rule, text] of cases) assert.ok(rules(text, "x.ts").includes(rule), rule + " should flag " + redact(text));
});

test("D6 case: ordinary values are not flagged", () => {
  const clean = [
    "http://127.0.0.1:8080/ and 0.0.0.0 and localhost",
    j("TEST-NET 192", ".0.2.55, 198.51.100.7, 203.0.113.9"),
    "public 8.8.8.8, 1.1.1.1, 172.15.0.1, 172.32.0.1, 100.128.0.1, 11.0.0.1",
    "version 1.3.5 and 10.2 and 2026-12-13T10:50:00Z",
    "const url = base + '?key=' + encodeURIComponent(key); fetch('/x?key=' + k)",
    "/Users/someone/Sites/nuzehub-v1 and /Users/davidprush-not-a-home and ~/Sites/nuzehub-v1",
    "sha256 0dd7105e1d2385e208f488744aedf10149c5d767e1159874260ac6290836059e",
    "IPv6 fe80::1 and 2001:db8::1 and 12:30:45 ET",
    "sk-ant short, Bearer abc.def.ghi, Authorization: Bearer <token>",
    "the 3D globe on the Main page, 14 pages, 5 drives, Route 66 and Drive 3",
  ];
  for (const text of clean) assert.deepEqual(rules(text, "x.ts"), [], text);
});

test("D6 case: the allow list is exact (value and file); the same fake anywhere else is a finding", () => {
  for (const a of ALLOW) {
    assert.ok(a.reason && a.files.length > 0, "every allow entry has a reason and files");
    const line = "x " + a.value + " y";
    const ok = scanText(line, a.files[0]);
    assert.equal(ok.findings.filter((f) => f.rule === a.rule).length, 0, a.value + " allowed in " + a.files[0]);
    assert.ok(ok.excused.some((f) => f.rule === a.rule));
    assert.ok(rules(line, "src/other-file.ts").includes(a.rule), a.rule + " fake is flagged outside its files");
  }
});

test("D6 case: secret-bearing file names are flagged, examples are not", () => {
  const bad = [".env", ".env.local", "sub/.env.production", "data/instance.json", "data/instance.pre-vault.json", "certs/server.pem", "x.key", "keys/id_ed25519", "keys/id_rsa.pub", "data/youtube/state.sqlite", "a.sqlite-wal", "lib.db"];
  const good = [".env.example", "data/instance.example.json", "fixtures/youtube-store/sb-v3-state.sqlite", "data/README.md", "src/lib/host/keychain.server.ts", "docs/keyboard.md", "scripts/sqlite-notes.md"];
  for (const p of bad) assert.ok(scanPath(p).length > 0, p);
  for (const p of good) assert.deepEqual(scanPath(p), [], p);
});

function makeZip(entries) {
  const locals = [];
  const central = [];
  let off = 0;
  for (const [name, data, method] of entries) {
    const body = method === 8 ? deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(off, 42);
    locals.push(lh, n, body);
    central.push(ch, n);
    off += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test("D6 case: text entries inside .zip files are scanned (stored and deflated)", () => {
  const leak = j("ip 192", ".168.0.9\n");
  const zip = makeZip([
    ["a/clean.txt", Buffer.from("nothing here\n"), 0],
    ["a/leak.txt", Buffer.from(leak), 8],
  ]);
  const got = zipEntries(zip);
  assert.deepEqual(got.map((e) => e.name), ["a/clean.txt", "a/leak.txt"]);
  assert.equal(got[1].data.toString(), leak);
  if (!HAS_GIT) return;
  const dir = mkdtempSync(join(tmpdir(), "d6-zip-"));
  try {
    writeFileSync(join(dir, "bundle.zip"), zip);
    const res = scanRepo(dir);
    assert.equal(res.zip_entries, 2);
    assert.deepEqual(res.findings.map((f) => [f.rule, f.file, f.line]), [["private-ip", "bundle.zip!a/leak.txt", 1]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D6 case: only files git would track are scanned (.gitignore honoured), and the folder gets no .git", { skip: !HAS_GIT && "git is not installed" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "d6-repo-"));
  try {
    writeFileSync(join(dir, ".gitignore"), ".env.*\n!.env.example\nnode_modules/\n");
    writeFileSync(join(dir, ".env.local"), j("NUZEHUB_API_KEY=sk-", "proj-", "Zz9Yy8Xx7Ww6Vv5Uu4Tt3Ss2", "\n"));
    writeFileSync(join(dir, ".env.example"), "# NUZEHUB_VAULT=\n");
    mkdirSync(join(dir, "node_modules", "x"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "x", "i.js"), j("// 10", ".1.2.3\n"));
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), j("export const HOST = '192", ".168.4.4';\n"));
    const res = scanRepo(dir);
    assert.equal(res.files, 3);
    assert.deepEqual(res.findings.map((f) => [f.rule, f.file]), [["private-ip", "src/a.ts"]]);
    assert.equal(readdirSync(dir).includes(".git"), false);
    // inside a real clone the clone's own index is used
    execFileSync("git", ["init", "-q", dir]);
    const r2 = scanRepo(dir);
    assert.equal(r2.how, "git ls-files (repo)");
    assert.deepEqual(r2.findings.map((f) => [f.rule, f.file]), [["private-ip", "src/a.ts"]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D6 case: this repository has zero findings (secrets, keys, key URLs, private IPs, MACs, addresses, home paths)", { skip: !HAS_GIT && "git is not installed" }, () => {
  const res = scanRepo(ROOT);
  assert.ok(res.files > 100, "scanned " + res.files + " files");
  assert.deepEqual(res.findings.map((f) => f.file + ":" + f.line + " " + f.rule + " " + redact(f.match)), []);
});
