// Stage B15 item 1: a leading "~" or "~/" in path settings expands to the running user's home directory.
// vaultDir() caches settings per process, so each vault case runs in its own child process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { expandHomePath } from "./expand-home.ts";
import { readEnvSetting } from "./env-file.ts";
import { expandHome } from "../youtube/native-engine.ts";

const HOME = homedir();

test("B15 expandHomePath: ~ and ~/ expand to the home folder", () => {
  assert.equal(expandHomePath("~"), HOME);
  assert.equal(expandHomePath("~/SecondBrain"), path.join(HOME, "SecondBrain"));
  assert.equal(expandHomePath("~/a/b c"), path.join(HOME, "a/b c"));
  assert.equal(expandHomePath("~/"), HOME + "/");
});

test("B15 expandHomePath: ~otheruser and non-leading ~ stay literal", () => {
  for (const v of ["~otheruser/SecondBrain", "~david", "a/~/b", "~~/x", ""]) assert.equal(expandHomePath(v), v);
});

test("B15 expandHomePath: absolute and relative paths stay byte-identical", () => {
  for (const v of ["abs\/SecondBrain".replace("abs\/", "/"), "/Volumes/Data/Vault", "relative/x y/z", "relative/dir", "./x", "../x", "/"]) assert.equal(expandHomePath(v), v);
  assert.equal(expandHomePath("~/x", "/Users/someone"), "/Users/someone/x");
});

test("B15 native engine expandHome follows the same rule (~otheruser literal)", () => {
  assert.equal(expandHome("~/SecondBrain"), path.join(HOME, "SecondBrain"));
  assert.equal(expandHome("~otheruser/x"), "~otheruser/x");
  assert.equal(expandHome("/abs/path"), "/abs/path");
});

function vaultDirInChild(vault: string | undefined): string | null {
  const code = "const m = await import(" + JSON.stringify(new URL("./vault.server.ts", import.meta.url).href) + "); console.log(JSON.stringify(m.vaultDir()));";
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env.NUZEHUB_VAULT;
  if (vault !== undefined) env.NUZEHUB_VAULT = vault;
  const root = mkdtempSync(path.join(tmpdir(), "b15-vault-")); // empty cwd: no .env.local / .env
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], { cwd: root, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop() as string);
}

test("B15 NUZEHUB_VAULT=~/x from the environment gives <home>/x for Brain notes and Ideas", () => {
  assert.equal(vaultDirInChild("~/SecondBrain"), path.join(HOME, "SecondBrain"));
  assert.equal(vaultDirInChild("~"), HOME);
});

test("B15 NUZEHUB_VAULT absolute stays the same; ~otheruser stays relative to cwd; unset stays null", () => {
  assert.equal(vaultDirInChild("/Volumes/Data/Vault"), "/Volumes/Data/Vault");
  const other = vaultDirInChild("~otheruser/Vault");
  assert.ok(other !== null && other.endsWith("/~otheruser/Vault"), String(other));
  assert.equal(vaultDirInChild(undefined), null);
});

test("B15 NUZEHUB_VAULT=~/x written in .env.local is read and expanded", () => {
  const root = mkdtempSync(path.join(tmpdir(), "b15-env-"));
  writeFileSync(path.join(root, ".env.local"), "NUZEHUB_VAULT=~/SecondBrain\n");
  const v = readEnvSetting("NUZEHUB_VAULT", root, {});
  assert.equal(v, "~/SecondBrain");
  assert.equal(expandHomePath(v as string), path.join(HOME, "SecondBrain"));
});

function tccVault(args: string): string {
  const url = new URL("../../../bin/nuzehub-tcc-check.mjs", import.meta.url).href;
  const code = "const m = await import(" + JSON.stringify(url) + "); console.log(JSON.stringify(m.vaultSetting(" + args + ").path));";
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim());
}

test("B15 nuzehub service check reads NUZEHUB_VAULT=~/x as <home>/x", () => {
  const root = mkdtempSync(path.join(tmpdir(), "b15-tcc-"));
  writeFileSync(path.join(root, ".env.local"), "NUZEHUB_VAULT=~/SecondBrain\n");
  const R = JSON.stringify(root);
  assert.equal(tccVault("{ plist: null, env: {}, root: " + R + " }"), path.join(HOME, "SecondBrain"));
  assert.equal(tccVault("{ plist: null, env: { NUZEHUB_VAULT: '~/V' }, root: " + R + " }"), path.join(HOME, "V"));
  assert.equal(tccVault("{ plist: { EnvironmentVariables: { NUZEHUB_VAULT: '~/P' } }, env: {}, root: " + R + " }"), path.join(HOME, "P"));
  assert.equal(tccVault("{ plist: null, env: { NUZEHUB_VAULT: '/abs/V' }, root: " + R + " }"), "/abs/V");
  assert.equal(tccVault("{ plist: null, env: { NUZEHUB_VAULT: '~other/V' }, root: " + R + " }"), "~other/V");
});
