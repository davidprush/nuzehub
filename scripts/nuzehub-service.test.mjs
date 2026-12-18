// Stage D4: nuzehub service (com.nuzehub.server) with a fake launchctl and a sandboxed home; never touches real LaunchAgents.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { envBlock, freshPlist, LABEL, LEGACY_LABEL, relabel } from "../bin/nuzehub-service.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "nuzehub.mjs");
const PLUTIL = "/usr/bin/plutil";
const HAS_PLUTIL = existsSync(PLUTIL);
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const execFileSyncSafe = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" });
const LEGACY_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
  "<dict>",
  "\t<key>EnvironmentVariables</key>",
  "\t<dict>",
  "\t\t<key>HOME</key>",
  "\t\t<string>/Users/someone</string>",
  "\t\t<key>NUZEHUB_KEYCHAIN</key>",
  "\t\t<string>1</string>",
  "\t\t<key>NUZEHUB_KEYCHAIN_SERVICE</key>",
  "\t\t<string>second-brain</string>",
  "\t\t<key>NUZEHUB_VAULT</key>",
  "\t\t<string>/Volumes/Work/Work Vault &amp; Notes – é</string>",
  "\t\t<key>PATH</key>",
  "\t\t<string>/opt/homebrew/bin:/usr/bin:/bin</string>",
  "\t\t<key>SB_GUARD_SLEEP</key>",
  "\t\t<string>5</string>",
  "\t</dict>",
  "\t<key>KeepAlive</key>",
  "\t<true/>",
  "\t<key>Label</key>",
  "\t<string>net.secondbrain.nuzehub</string>",
  "\t<key>ProgramArguments</key>",
  "\t<array>",
  "\t\t<string>/Users/someone/.local/bin/sb-guard</string>",
  "\t\t<string>/Volumes/Work/Work</string>",
  "\t\t<string>--</string>",
  "\t\t<string>/bin/zsh</string>",
  "\t\t<string>-c</string>",
  "\t\t<string>cd '/Users/someone/Sites/nuzehub-v1' &amp;&amp; exec npm run serve</string>",
  "\t</array>",
  "\t<key>RunAtLoad</key>",
  "\t<true/>",
  "\t<key>StandardErrorPath</key>",
  "\t<string>/Users/someone/Library/Logs/nuzehub.log</string>",
  "\t<key>StandardOutPath</key>",
  "\t<string>/Users/someone/Library/Logs/nuzehub.log</string>",
  "</dict>",
  "</plist>",
  "",
].join("\n");

const FAKE_LC = [
  "#!/bin/sh",
  'D="$FAKE_LC_DIR"; echo "$*" >> "$D/calls"',
  'case "$1" in',
  'print) l="DLR{2##*/}"; [ -f "$D/loaded.$l" ] && { echo "state = running"; exit 0; }; exit 113 ;;',
  'bootout) l="DLR{2##*/}"; [ -f "$D/loaded.$l" ] || exit 3; [ -f "$D/stuck.$l" ] && exit 5; rm -f "$D/loaded.$l"; exit 0 ;;',
  'bootstrap) p="$3"; [ -f "$p" ] || exit 5; l=$(/usr/bin/plutil -extract Label raw -o - "$p") || exit 5; [ -f "$D/fail-bootstrap.$l" ] && exit 5; [ -f "$D/loaded.$l" ] && exit 37;',
  '  /usr/bin/plutil -extract EnvironmentVariables json -o "$D/env.$l.json" "$p" 2>/dev/null; : > "$D/loaded.$l"; exit 0 ;;',
  'kickstart) l="DLR{3##*/}"; [ -f "$D/loaded.$l" ] || exit 113; echo k >> "$D/kick.$l"; exit 0 ;;',
  "*) exit 64 ;;",
  "esac",
  "",
].join("\n").replaceAll("DLR{", "$" + "{");

let server;
let port;
let lcDir = "";
before(async () => {
  server = createServer((req, res) => {
    let names = [];
    try {
      names = readdirSync(lcDir);
    } catch {
      names = [];
    }
    const up = names.some((n) => n.startsWith("loaded.") && !names.includes("unhealthy." + n.slice(7)));
    if (!up) {
      res.writeHead(503);
      return res.end("down");
    }
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end('<!doctype html><script type="module" src="/assets/index-T3st.js"><\/script>');
    }
    res.writeHead(200);
    res.end("ok");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
after(() => server.close());

function sandbox({ legacy = false, legacyLoaded = false, binary = false } = {}) {
  const t = mkdtempSync(join(tmpdir(), "nuzehub-d4-"));
  const home = join(t, "home");
  const agents = join(home, "Library", "LaunchAgents");
  const root = join(t, "root");
  lcDir = join(t, "lc");
  for (const d of [agents, lcDir, join(root, ".vercel", "output", "static", "assets"), join(root, "data"), join(root, "src", "lib", "youtube"), join(t, "bin")])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(root, ".vercel", "output", "static", "assets", "index-T3st.js"), "x");
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { serve: "vite preview" } }));
  writeFileSync(join(root, ".env.local"), "NUZEHUB_VAULT=/Volumes/Work/Vault\n");
  writeFileSync(join(root, "data", "instance.json"), "{}");
  writeFileSync(join(root, "src", "lib", "youtube", "store.ts"), "// local fix\n");
  writeFileSync(join(agents, "net.secondbrain.sync.plist"), "<plist><dict/></plist>\n");
  const lc = join(t, "bin", "launchctl");
  writeFileSync(lc, FAKE_LC);
  chmodSync(lc, 0o755);
  const npm = join(t, "bin", "npm");
  writeFileSync(npm, "#!/bin/sh\n");
  chmodSync(npm, 0o755);
  const legacyPath = join(agents, LEGACY_LABEL + ".plist");
  if (legacy) {
    writeFileSync(legacyPath, LEGACY_XML);
    if (binary) execFileSyncSafe(PLUTIL, ["-convert", "binary1", legacyPath]);
  }
  if (legacyLoaded) writeFileSync(join(lcDir, "loaded." + LEGACY_LABEL), "");
  const env = {
    ...process.env,
    NUZEHUB_CLI_ENTRY: "",
    FAKE_LC_DIR: lcDir,
    NUZEHUB_OPS_PORT: String(port),
    NUZEHUB_OPS_OLLAMA_PORT: "1",
    NUZEHUB_OPS_HOST: "airhub",
  };
  const run = (...args) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [CLI, "service", ...args, "--home", home, "--launchctl", lc, "--root", root, "--uid", "501", "--npm", npm, "--timeout", "3"],
        { env, timeout: 60000 },
        (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }),
      );
    });
  const runJson = async (...args) => {
    const r = await run(...args, "--json");
    return { ...r, j: JSON.parse(r.stdout.trim().split("\n").pop()) };
  };
  const calls = () => (existsSync(join(lcDir, "calls")) ? readFileSync(join(lcDir, "calls"), "utf8").trim().split("\n") : []);
  const loaded = (l) => existsSync(join(lcDir, "loaded." + l));
  const untouched = () => ({
    env: sha(join(root, ".env.local")),
    data: sha(join(root, "data", "instance.json")),
    store: sha(join(root, "src", "lib", "youtube", "store.ts")),
    other: sha(join(agents, "net.secondbrain.sync.plist")),
  });
  const backups = () => {
    const b = join(home, ".local", "share", "nuzehub", "service-backup");
    return existsSync(b) ? readdirSync(b).sort().map((n) => join(b, n)) : [];
  };
  return { t, home, agents, root, lc, npm, legacyPath, newPath: join(agents, LABEL + ".plist"), run, runJson, calls, loaded, untouched, backups, cleanup: () => rmSync(t, { recursive: true, force: true }) };
}

const mutating = (calls) => calls.filter((c) => c && !c.startsWith("print "));

test("D4 case: relabel changes only the Label and keeps EnvironmentVariables byte for byte", () => {
  const out = relabel(LEGACY_XML);
  assert.ok(out);
  assert.equal(out, LEGACY_XML.replace("<string>net.secondbrain.nuzehub</string>", "<string>com.nuzehub.server</string>"));
  assert.equal(envBlock(out), envBlock(LEGACY_XML));
  assert.ok(envBlock(out).includes("NUZEHUB_KEYCHAIN_SERVICE"));
  assert.equal(relabel(LEGACY_XML.replace("net.secondbrain.nuzehub", "other.label")), null);
  assert.equal(relabel(LEGACY_XML + LEGACY_XML), null);
});

test("D4 case: the fresh plist is NuzeHub's own (no /Users/david, no net.secondbrain)", () => {
  const xml = freshPlist({ root: "/x/Sites/nuzehub-v1", home: "/x", npm: "/opt/homebrew/bin/npm" });
  assert.match(xml, /<key>Label<\/key>\n\t<string>com\.nuzehub\.server<\/string>/);
  assert.doesNotMatch(xml, /\/Users\/david|net\.secondbrain/);
  assert.match(xml, /<string>\/opt\/homebrew\/bin\/npm<\/string>\n\t\t<string>run<\/string>\n\t\t<string>serve<\/string>/);
});

test("D4 case: usage errors exit 64", { skip: !HAS_PLUTIL }, async () => {
  const s = sandbox();
  try {
    assert.equal((await s.run("bogus")).code, 64);
    assert.equal((await s.run("install", "--nope")).code, 64);
    assert.equal((await s.run("install", "extra")).code, 64);
    assert.equal((await s.run("install", "--home")).code, 64);
    assert.deepEqual(mutating(s.calls()), []);
  } finally {
    s.cleanup();
  }
});

test("D4 case: fresh install, dry run, status, idempotent re-run, uninstall", { skip: !HAS_PLUTIL }, async () => {
  const s = sandbox();
  try {
    const u0 = s.untouched();
    let r = await s.runJson("status");
    assert.equal(r.j.state, "none");
    r = await s.runJson("install", "--dry-run");
    assert.equal(r.code, 0);
    assert.equal(r.j.result, "dry-run");
    assert.equal(existsSync(s.newPath), false);
    assert.equal(s.backups().length, 0);
    assert.deepEqual(mutating(s.calls()), []);
    r = await s.runJson("install");
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.j.result, "installed");
    assert.ok(s.loaded(LABEL));
    const xml = readFileSync(s.newPath, "utf8");
    assert.equal(xml, freshPlist({ root: s.root, home: s.home, npm: s.npm }));
    assert.equal(execFileSyncSafe(PLUTIL, ["-extract", "WorkingDirectory", "raw", "-o", "-", s.newPath]).trim(), s.root);
    r = await s.runJson("status");
    assert.equal(r.j.state, "installed");
    assert.equal(r.j.health.ok, true);
    const before = mutating(s.calls()).length;
    r = await s.runJson("install");
    assert.equal(r.j.result, "noop");
    assert.equal(mutating(s.calls()).length, before);
    r = await s.runJson("uninstall");
    assert.equal(r.j.result, "uninstalled");
    assert.equal(s.loaded(LABEL), false);
    assert.equal(existsSync(s.newPath), false);
    assert.ok(s.backups().some((d) => existsSync(join(d, LABEL + ".plist"))), "moved aside, not deleted");
    r = await s.runJson("uninstall");
    assert.equal(r.j.result, "noop");
    assert.deepEqual(s.untouched(), u0);
  } finally {
    s.cleanup();
  }
});

for (const binary of [false, true]) {
  test("D4 case: migration from net.secondbrain.nuzehub" + (binary ? " (binary plist)" : "") + ", re-run, rollback, re-run", { skip: !HAS_PLUTIL }, async () => {
    const s = sandbox({ legacy: true, legacyLoaded: true, binary });
    try {
      const u0 = s.untouched();
      const legacySha = sha(s.legacyPath);
      let r = await s.runJson("install", "--dry-run");
      assert.equal(r.j.result, "dry-run");
      assert.deepEqual(mutating(s.calls()), []);
      assert.equal(sha(s.legacyPath), legacySha);
      assert.equal(existsSync(s.newPath), false);
      r = await s.runJson("install");
      assert.equal(r.code, 0, r.stdout);
      assert.equal(r.j.result, "migrated");
      assert.equal(r.j.carry.env_block_bytes_identical, true);
      assert.equal(r.j.carry.only_label_changed, true);
      assert.deepEqual(r.j.carry.env_keys, ["HOME", "NUZEHUB_KEYCHAIN", "NUZEHUB_KEYCHAIN_SERVICE", "NUZEHUB_VAULT", "PATH", "SB_GUARD_SLEEP"]);
      assert.ok(!r.stdout.includes("Work Vault"), "never prints an environment value");
      assert.equal(s.loaded(LABEL), true);
      assert.equal(s.loaded(LEGACY_LABEL), false);
      assert.equal(existsSync(s.legacyPath), false);
      const [dir] = s.backups();
      assert.equal(sha(join(dir, LEGACY_LABEL + ".plist")), legacySha, "old plist moved aside byte for byte");
      if (!binary) assert.equal(readFileSync(s.newPath, "utf8"), relabel(LEGACY_XML));
      const envNew = JSON.parse(readFileSync(join(s.t, "lc", "env." + LABEL + ".json"), "utf8"));
      assert.equal(envNew.NUZEHUB_VAULT, "/Volumes/Work/Work Vault & Notes – é");
      assert.equal(envNew.NUZEHUB_KEYCHAIN_SERVICE, "second-brain");
      const n = mutating(s.calls()).length;
      r = await s.runJson("install");
      assert.equal(r.j.result, "noop");
      assert.equal(mutating(s.calls()).length, n);
      assert.equal(s.backups().length, 1);
      r = await s.runJson("restart");
      assert.equal(r.j.result, "restarted");
      r = await s.runJson("rollback");
      assert.equal(r.code, 0, r.stdout);
      assert.equal(r.j.result, "rolled-back");
      assert.equal(sha(s.legacyPath), legacySha, "legacy plist back byte for byte");
      assert.equal(s.loaded(LEGACY_LABEL), true);
      assert.equal(s.loaded(LABEL), false);
      assert.equal(existsSync(s.newPath), false);
      assert.ok(existsSync(join(dir, LEGACY_LABEL + ".plist")), "backup copy kept");
      assert.ok(existsSync(join(dir, LABEL + ".plist.rolled-back")));
      const m = mutating(s.calls()).length;
      r = await s.runJson("rollback");
      assert.equal(r.j.result, "noop");
      assert.equal(mutating(s.calls()).length, m);
      r = await s.runJson("restart");
      assert.equal(r.code, 3);
      assert.deepEqual(s.untouched(), u0);
      r = await s.runJson("install");
      assert.equal(r.j.result, "migrated", "can migrate again after a rollback");
      assert.equal(s.backups().length, 2);
    } finally {
      s.cleanup();
    }
  });
}

test("D4 case: failed health check puts the legacy label back (never both dead, never half-migrated)", { skip: !HAS_PLUTIL }, async () => {
  const s = sandbox({ legacy: true, legacyLoaded: true });
  try {
    const legacySha = sha(s.legacyPath);
    writeFileSync(join(s.t, "lc", "unhealthy." + LABEL), "");
    const r = await s.runJson("install");
    assert.equal(r.code, 1);
    assert.equal(r.j.result, "failed");
    assert.equal(s.loaded(LEGACY_LABEL), true);
    assert.equal(s.loaded(LABEL), false);
    assert.equal(sha(s.legacyPath), legacySha);
    assert.equal(existsSync(s.newPath), false);
    const [dir] = s.backups();
    assert.ok(existsSync(join(dir, LABEL + ".plist.failed")));
    assert.equal(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).status, "failed-restored");
    rmSync(join(s.t, "lc", "unhealthy." + LABEL));
    const r2 = await s.runJson("install");
    assert.equal(r2.j.result, "migrated", "a later run succeeds");
  } finally {
    s.cleanup();
  }
});

test("D4 case: bootstrap failure and a stuck legacy unload both leave the legacy label running", { skip: !HAS_PLUTIL }, async () => {
  for (const marker of ["fail-bootstrap." + LABEL, "stuck." + LEGACY_LABEL]) {
    const s = sandbox({ legacy: true, legacyLoaded: true });
    try {
      const legacySha = sha(s.legacyPath);
      writeFileSync(join(s.t, "lc", marker), "");
      const r = await s.runJson("install");
      assert.equal(r.code, 1, marker);
      assert.equal(s.loaded(LEGACY_LABEL), true);
      assert.equal(s.loaded(LABEL), false);
      assert.equal(sha(s.legacyPath), legacySha);
      assert.equal(existsSync(s.newPath), false);
    } finally {
      s.cleanup();
    }
  }
});

test("D4 case: rollback that cannot load the legacy label brings com.nuzehub.server back", { skip: !HAS_PLUTIL }, async () => {
  const s = sandbox({ legacy: true, legacyLoaded: true });
  try {
    assert.equal((await s.runJson("install")).j.result, "migrated");
    writeFileSync(join(s.t, "lc", "fail-bootstrap." + LEGACY_LABEL), "");
    const r = await s.runJson("rollback");
    assert.equal(r.code, 1);
    assert.equal(s.loaded(LABEL), true);
    assert.equal(s.loaded(LEGACY_LABEL), false);
    assert.equal(existsSync(s.legacyPath), false, "no stray legacy plist left in LaunchAgents");
    assert.ok(existsSync(s.newPath));
  } finally {
    s.cleanup();
  }
});

test("D4 case: refuses with no change when both labels are loaded or the Label is wrong", { skip: !HAS_PLUTIL }, async () => {
  const s = sandbox({ legacy: true, legacyLoaded: true });
  try {
    writeFileSync(join(s.t, "lc", "loaded." + LABEL), "");
    let r = await s.runJson("install");
    assert.equal(r.code, 3);
    assert.deepEqual(mutating(s.calls()), []);
    rmSync(join(s.t, "lc", "loaded." + LABEL));
    writeFileSync(s.legacyPath, LEGACY_XML.replace("<string>net.secondbrain.nuzehub</string>", "<string>nuzehub</string>"));
    const before = sha(s.legacyPath);
    r = await s.runJson("install");
    assert.equal(r.code, 3);
    assert.equal(sha(s.legacyPath), before);
    assert.equal(existsSync(s.newPath), false);
    assert.equal(s.backups().length, 0);
  } finally {
    s.cleanup();
  }
});
