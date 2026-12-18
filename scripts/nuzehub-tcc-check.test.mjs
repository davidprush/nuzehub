// Stage EPERM: nuzehub service check (read-only macOS privacy check for the notes folder). Fixtures only; no real LaunchAgent,
// no real TCC database, no sudo. The vault is a sandbox folder laid out like AirHub (<volumes>/Work/SecondBrain/00 Inbox).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as realFs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { plistXml } from "../bin/nuzehub-service.mjs";
import { describe, externalVolume, firstNodeOnPath, nodeFromPlist, parseCodesign, runTccCheck } from "../bin/nuzehub-tcc-check.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "bin", "nuzehub.mjs");
const HAS_PLUTIL = existsSync("/usr/bin/plutil");
const canChmod = typeof process.getuid === "function" && process.getuid() !== 0;
const CODESIGN_TEXT = [
  "Executable=/opt/homebrew/Cellar/node/25.1.0/bin/node",
  "Identifier=node",
  "Format=Mach-O thin (arm64)",
  "CodeDirectory v=20400 size=1234 flags=0x20002(adhoc,linker-signed) hashes=30+2 location=embedded",
  "Signature=adhoc",
  "TeamIdentifier=not set",
  "CDHash=0123456789abcdef0123456789abcdef01234567",
].join("\n");

const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A sandbox that looks like AirHub: node under bin/, a vault with 00 Inbox, a plist, a fake codesign. */
function sandbox() {
  const root = realFs.realpathSync(mkdtempSync(join(tmpdir(), "nz-tcc-")));
  made.push(root);
  const bin = join(root, "opt", "homebrew", "bin");
  const cellar = join(root, "opt", "homebrew", "Cellar", "node", "25.1.0", "bin");
  mkdirSync(bin, { recursive: true });
  mkdirSync(cellar, { recursive: true });
  const realNode = join(cellar, "node");
  symlinkSync(process.execPath, realNode);
  symlinkSync(realNode, join(bin, "node"));
  const vault = join(root, "Volumes", "Work", "SecondBrain");
  for (const d of ["00 Inbox", "10 Projects", "30 Resources"]) mkdirSync(join(vault, d), { recursive: true });
  writeFileSync(join(vault, "00 Inbox", "Capture.md"), "---\nid: i1\n---\nhello\n");
  writeFileSync(join(vault, "10 Projects", "Plan.md"), "---\nid: p1\n---\nplan\n");
  const log = join(root, "nuzehub.log");
  writeFileSync(log, "[nuzehub] started\n");
  const plist = join(root, "com.nuzehub.server.plist");
  writeFileSync(
    plist,
    plistXml({
      Label: "com.nuzehub.server",
      ProgramArguments: ["/opt/homebrew/bin/npm", "run", "serve"],
      EnvironmentVariables: { HOME: join(root, "home"), PATH: bin + ":/usr/bin:/bin", NUZEHUB_VAULT: vault },
      StandardErrorPath: log,
      StandardOutPath: log,
    }),
  );
  const codesign = join(root, "codesign");
  writeFileSync(codesign, "#!/bin/sh\ncat >&2 <<'EOF'\n" + CODESIGN_TEXT + "\nEOF\nexit 0\n");
  chmodSync(codesign, 0o755);
  return { root, bin, realNode, vault, log, plist, codesign };
}

const treeHash = (dir) => {
  const h = createHash("sha256");
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = join(d, e.name);
      h.update(f + (e.isSymbolicLink() ? ">" + realFs.readlinkSync(f) : ""));
      if (e.isDirectory()) walk(f);
      else if (e.isFile()) h.update(readFileSync(f));
    }
  };
  walk(dir);
  return h.digest("hex");
};

const eperm = (p) => Object.assign(new Error("EPERM: operation not permitted, scandir '" + p + "'"), { code: "EPERM", syscall: "scandir", path: p });
const fsDenying = (match) => ({ ...realFs, readdirSync: (p, ...r) => { if (match(String(p))) throw eperm(String(p)); return realFs.readdirSync(p, ...r); } });

test("pure helpers: external volume, node on PATH, node from the plist, codesign parsing", () => {
  assert.deepEqual(externalVolume("/Volumes/Work/SecondBrain"), { external: true, volume: "Work" });
  assert.deepEqual(externalVolume("/Users/x/Notes"), { external: false, volume: null });
  assert.deepEqual(externalVolume("/Volumes"), { external: false, volume: null });
  assert.deepEqual(externalVolume("/tmp/v/Volumes/Work/SB", "/tmp/v/Volumes"), { external: true, volume: "Work" });
  const s = sandbox();
  assert.equal(firstNodeOnPath(s.bin + ":/usr/bin"), join(s.bin, "node"));
  assert.equal(firstNodeOnPath("/nonexistent"), null);
  const n = nodeFromPlist({ ProgramArguments: ["/opt/homebrew/bin/npm", "run", "serve"], EnvironmentVariables: { PATH: s.bin } });
  assert.equal(n.path, join(s.bin, "node"));
  assert.match(n.via, /first node on the plist PATH/);
  assert.equal(nodeFromPlist({ ProgramArguments: ["/x/y/node", "server.js"] }).path, "/x/y/node");
  const sig = parseCodesign(CODESIGN_TEXT);
  assert.equal(sig.identifier, "node");
  assert.equal(sig.adhoc, true);
  assert.equal(sig.flags, "0x20002(adhoc,linker-signed)");
  assert.equal(sig.team_identifier, "not set");
});

test("runTccCheck on a readable vault: node path, realpath, signature, volume and read test; verdict readable", () => {
  const s = sandbox();
  const rep = runTccCheck({ plistPaths: [s.plist], codesign: s.codesign, plutil: "/usr/bin/plutil", root: s.root, volumesRoot: join(s.root, "Volumes") }, {}, { plutilJson: () => JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", s.plist], { encoding: "utf8" })) });
  assert.equal(rep.node.path, join(s.bin, "node"));
  assert.equal(rep.node.realpath, realFs.realpathSync(process.execPath));
  assert.equal(rep.node.code_signature.identifier, "node");
  assert.equal(rep.vault.path, s.vault);
  assert.equal(rep.vault.source, "the LaunchAgent plist");
  assert.equal(rep.vault.external, true);
  assert.equal(rep.vault.volume, "Work");
  assert.equal(rep.read_test.root.ok, true);
  assert.deepEqual([rep.read_test.first_level.folders, rep.read_test.first_level.readable, rep.read_test.first_level.denied.length], [3, 3, 0]);
  assert.equal(rep.verdict, "readable");
  assert.deepEqual(rep.fix, []);
}, { skip: !HAS_PLUTIL });

test("runTccCheck with EPERM on 00 Inbox (injected): blocked, names the folder, prints the exact Settings step with the real node file", () => {
  const s = sandbox();
  const fs = fsDenying((p) => p === join(s.vault, "00 Inbox"));
  const rep = runTccCheck({ plistPaths: [s.plist], codesign: s.codesign, plutil: "x", root: s.root, volumesRoot: join(s.root, "Volumes") }, {}, { fs, plutilJson: () => ({ ProgramArguments: ["/opt/homebrew/bin/npm", "run", "serve"], EnvironmentVariables: { PATH: s.bin, NUZEHUB_VAULT: s.vault }, StandardErrorPath: s.log }) });
  assert.equal(rep.blocked, true);
  assert.equal(rep.verdict, "blocked");
  assert.deepEqual(rep.read_test.first_level.denied, ["00 Inbox (EPERM)"]);
  assert.equal(rep.read_test.first_level.readable, 2);
  assert.equal(rep.fix.length, 4);
  assert.ok(rep.fix[1].includes(rep.node.realpath));
  assert.match(rep.fix[0], /System Settings → Privacy & Security → Full Disk Access/);
  const text = describe(rep).join("\n");
  assert.match(text, /RESULT: BLOCKED/);
  assert.match(text, /00 Inbox \(EPERM\)/);
  assert.match(text, /runs as this terminal, not as launchd/);
});

test("runTccCheck with the vault root itself denied, and with EPERM lines in the service log", () => {
  const s = sandbox();
  writeFileSync(s.log, "line\nError: EPERM: operation not permitted, scandir '/Volumes/Work/SecondBrain/00 Inbox'\n");
  const plist = () => ({ ProgramArguments: ["/opt/homebrew/bin/npm"], EnvironmentVariables: { PATH: s.bin, NUZEHUB_VAULT: s.vault }, StandardErrorPath: s.log });
  const denied = runTccCheck({ plistPaths: [s.plist], codesign: s.codesign, plutil: "x", root: s.root }, {}, { fs: fsDenying((p) => p === s.vault), plutilJson: plist });
  assert.equal(denied.read_test.root.ok, false);
  assert.equal(denied.read_test.root.code, "EPERM");
  assert.equal(denied.verdict, "blocked");
  assert.match(denied.service_log.last_eperm, /EPERM: operation not permitted, scandir/);
  const ok = runTccCheck({ plistPaths: [s.plist], codesign: s.codesign, plutil: "x", root: s.root }, {}, { plutilJson: plist });
  assert.equal(ok.verdict, "readable");
  assert.ok(ok.fix.length > 0, "readable here but the service log shows EPERM: the Settings step is still shown");
  assert.match(describe(ok).join("\n"), /READABLE from this shell \(but the service log shows EPERM\)/);
});

test("no vault: reported as nothing to check; vault found in .env.local when the plist has none", () => {
  const s = sandbox();
  const none = runTccCheck({ plistPaths: [s.plist], codesign: s.codesign, plutil: "x", root: s.root }, {}, { plutilJson: () => ({ ProgramArguments: ["/x/node"], EnvironmentVariables: { PATH: s.bin } }) });
  assert.equal(none.verdict, "no-vault");
  assert.equal(none.blocked, false);
  assert.match(describe(none).join("\n"), /NUZEHUB_VAULT is not set/);
  writeFileSync(join(s.root, ".env.local"), "OTHER=1\nNUZEHUB_VAULT=\"" + s.vault + "\"\n");
  const found = runTccCheck({ plistPaths: [s.plist], codesign: s.codesign, plutil: "x", root: s.root }, {}, { plutilJson: () => ({ ProgramArguments: ["/x/node"], EnvironmentVariables: { PATH: s.bin } }) });
  assert.equal(found.vault.path, s.vault);
  assert.equal(found.vault.source, ".env.local");
});

test("the CLI: nuzehub service check --json on the sandbox (readable), and a real chmod 000 inbox (EACCES) exits 1", { skip: !HAS_PLUTIL }, () => {
  const s = sandbox();
  const args = ["--no-warnings", CLI, "service", "check", "--plist", s.plist, "--codesign", s.codesign, "--json"];
  const before = treeHash(s.root);
  const ok = spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, NUZEHUB_SERVICE_HOME: s.root } });
  assert.equal(ok.status, 0, ok.stderr);
  const j = JSON.parse(ok.stdout);
  assert.equal(j.command, "check");
  assert.equal(j.check.schema, "nuzehub-tcc-check/1");
  assert.equal(j.check.read_only, true);
  assert.equal(j.check.verdict, "readable");
  assert.equal(j.check.node.code_signature.identifier, "node");
  assert.equal(treeHash(s.root), before, "read-only: the sandbox is byte-identical after the check");
  if (canChmod) {
    chmodSync(join(s.vault, "00 Inbox"), 0o000);
    try {
      const bad = spawnSync(process.execPath, args.slice(0, -1), { encoding: "utf8", env: { ...process.env, NUZEHUB_SERVICE_HOME: s.root } });
      assert.equal(bad.status, 1, bad.stdout + bad.stderr);
      assert.match(bad.stdout, /RESULT: BLOCKED/);
      assert.match(bad.stdout, /00 Inbox \(EACCES\)/);
      assert.match(bad.stdout, /System Settings → Privacy & Security → Full Disk Access/);
    } finally {
      chmodSync(join(s.vault, "00 Inbox"), 0o755);
    }
  }
});

test("the check cannot change anything: its source holds no TCC, sudo, write or launchctl-changing call", () => {
  const src = readFileSync(join(HERE, "..", "bin", "nuzehub-tcc-check.mjs"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/["'`]sudo["'`]/.test(code), "never runs sudo");
  for (const bad of ["tccutil", "TCC.db", "writeFileSync", "unlinkSync", "renameSync", "chmodSync", "mkdirSync", "launchctl", "defaults ", "osascript"]) assert.ok(!code.includes(bad), "must not mention " + bad);
});

test("the usage line lists check, and an unknown subcommand is still refused", () => {
  const r = spawnSync(process.execPath, ["--no-warnings", CLI, "service", "bogus"], { encoding: "utf8" });
  assert.equal(r.status, 64);
  assert.match(r.stderr, /status\|restart\|check/);
});
