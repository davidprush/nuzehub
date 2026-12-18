// Stage EPERM: a notes folder macOS refuses to list (EPERM / EACCES) is reported clearly instead of as a raw scandir error.
// Fixtures mirror AirHub: a vault at <volumes>/Work/SecondBrain with a "00 Inbox" folder. Denial is simulated two ways:
// an injected fs error (EPERM, the macOS privacy error) and chmod 000 (EACCES, a real refusal), so no real Mac is touched.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadVault, saveVault, vaultDir, VaultAccessError } from "./vault.server.ts";
import { BLOCKED_LEAD, isAccessCode, isVaultBlockedMessage, onExternalVolume, vaultBlockedMessage, vaultSkippedMessage } from "./vault-access.ts";

const realReaddir = fs.readdirSync;
const realRead = fs.readFileSync;

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function airhubVault(): string {
  const volumes = mkdtempSync(path.join(tmpdir(), "nz-eperm-"));
  made.push(volumes);
  const dir = path.join(volumes, "Volumes", "Work", "SecondBrain");
  for (const d of ["00 Inbox", "10 Projects", "20 Areas/Finance", "30 Resources", "40 Archives", ".brain"]) mkdirSync(path.join(dir, d), { recursive: true });
  writeFileSync(path.join(dir, "00 Inbox/Capture.md"), "---\nid: i1\ntitle: Capture\n---\nfrom the inbox\n");
  writeFileSync(path.join(dir, "10 Projects/Plan.md"), "---\nid: p1\ntitle: Plan\n---\nthe plan\n");
  writeFileSync(path.join(dir, "20 Areas/Finance/Budget.md"), "---\nid: f1\ntitle: Budget\n---\nmoney\n");
  writeFileSync(path.join(dir, "30 Resources/Ports.md"), "---\nid: r1\ntitle: Ports\n---\n25565\n");
  return dir;
}

function eperm(p: string, code = "EPERM", op = "scandir"): Error {
  return Object.assign(new Error(code + ": operation not permitted, " + op + " '" + p + "'"), { code, syscall: op, path: p, errno: -1 });
}

/** Make readdir (and optionally readFile) fail for paths the rule names; fs.syncBuiltinESMExports updates the named imports. */
function deny(rule: (p: string) => string | null, fileRule: (p: string) => string | null = () => null): void {
  Object.assign(fs, {
    readdirSync: (p: string, ...rest: unknown[]) => {
      const code = rule(String(p));
      if (code) throw eperm(String(p), code);
      return (realReaddir as (...a: unknown[]) => unknown)(p, ...rest);
    },
    readFileSync: (p: string, ...rest: unknown[]) => {
      const code = fileRule(String(p));
      if (code) throw eperm(String(p), code, "open");
      return (realRead as (...a: unknown[]) => unknown)(p, ...rest);
    },
  });
  syncBuiltinESMExports();
}
function allow(): void {
  Object.assign(fs, { readdirSync: realReaddir, readFileSync: realRead });
  syncBuiltinESMExports();
}
const inside = (dir: string, rel: string) => (p: string) => p === path.join(dir, rel) || p.startsWith(path.join(dir, rel) + path.sep);
const canChmod = typeof process.getuid === "function" && process.getuid() !== 0;

test("EPERM on the vault root: a clear vault error with the folder, the node path and the Settings step, never the raw scandir text", () => {
  const dir = airhubVault();
  deny((p) => (p === dir ? "EPERM" : null));
  try {
    assert.throws(
      () => loadVault(dir, "all"),
      (e: unknown) => {
        assert.ok(e instanceof VaultAccessError);
        assert.equal(e.vault, dir);
        assert.ok(e.node.length > 0, "carries the node binary path");
        assert.ok(path.isAbsolute(e.node));
        assert.ok(e.message.includes(BLOCKED_LEAD));
        assert.ok(e.message.includes(dir));
        assert.ok(e.message.includes(e.node), "shows the actual node path");
        assert.match(e.message, /Full Disk Access/);
        assert.match(e.message, /Removable Volumes/);
        assert.match(e.message, /Privacy & Security/);
        assert.doesNotMatch(e.message, /scandir|EPERM/);
        return true;
      },
    );
  } finally {
    allow();
  }
});

test("EPERM on every top-level folder (the AirHub case: the whole volume is closed) is a vault error, not an empty vault", () => {
  const dir = airhubVault();
  deny((p) => (["00 Inbox", "10 Projects", "20 Areas", "30 Resources", "40 Archives"].some((t) => inside(dir, t)(p)) ? "EPERM" : null));
  try {
    assert.throws(() => loadVault(dir, "all"), VaultAccessError);
  } finally {
    allow();
  }
});

test("EPERM on '00 Inbox' only: that folder is skipped and recorded, the rest of the vault still loads", () => {
  const dir = airhubVault();
  const healthy = loadVault(dir, "all");
  deny((p) => (inside(dir, "00 Inbox")(p) ? "EPERM" : null));
  try {
    const partial = loadVault(dir, "all");
    assert.deepEqual(partial.skipped, ["00 Inbox"]);
    assert.deepEqual(partial.notes.map((n) => n.title).sort(), ["Budget", "Plan", "Ports"]);
    assert.notEqual(partial.print, healthy.print, "the fingerprint changes so open desks notice");
    assert.equal(loadVault(dir, "all").print, partial.print, "and is stable while the folder stays denied");
  } finally {
    allow();
  }
  const back = loadVault(dir, "all");
  assert.deepEqual(back.skipped, []);
  assert.equal(back.print, healthy.print, "access back: the fingerprint is the healthy one again");
  assert.deepEqual(back.notes.map((n) => n.title).sort(), ["Budget", "Capture", "Plan", "Ports"]);
});

test("EPERM on a nested subfolder (20 Areas/Finance) is skipped with its path; a denied note file is skipped too", () => {
  const dir = airhubVault();
  deny((p) => (inside(dir, "20 Areas/Finance")(p) ? "EPERM" : null), (p) => (p.endsWith("Ports.md") ? "EPERM" : null));
  try {
    const partial = loadVault(dir, "all");
    assert.deepEqual(partial.skipped, ["20 Areas/Finance", "30 Resources/Ports.md"]);
    assert.deepEqual(partial.notes.map((n) => n.title).sort(), ["Capture", "Plan"]);
  } finally {
    allow();
  }
});

test("EACCES (a real chmod 000 folder) behaves like EPERM: partial load, then a vault error for the root", { skip: !canChmod }, () => {
  const dir = airhubVault();
  const inbox = path.join(dir, "00 Inbox");
  chmodSync(inbox, 0o000);
  try {
    const partial = loadVault(dir, "all");
    assert.deepEqual(partial.skipped, ["00 Inbox"]);
    assert.deepEqual(partial.notes.map((n) => n.title).sort(), ["Budget", "Plan", "Ports"]);
  } finally {
    chmodSync(inbox, 0o755);
  }
  chmodSync(dir, 0o000);
  try {
    assert.throws(() => loadVault(dir, "all"), VaultAccessError);
  } finally {
    chmodSync(dir, 0o755);
  }
  assert.equal(loadVault(dir, "all").notes.length, 4);
});

test("saving while a folder is denied never touches, moves or trashes notes inside it", () => {
  const dir = airhubVault();
  const captureBefore = readFileSync(path.join(dir, "00 Inbox/Capture.md"), "utf8");
  deny((p) => (inside(dir, "00 Inbox")(p) ? "EPERM" : null));
  try {
    const partial = loadVault(dir, "all");
    const report = saveVault(dir, partial.notes, "all");
    assert.equal(report.trashed, 0);
    assert.equal(report.written + report.created + report.moved, 0);
  } finally {
    allow();
  }
  assert.equal(readFileSync(path.join(dir, "00 Inbox/Capture.md"), "utf8"), captureBefore);
  assert.equal(existsSync(path.join(dir, ".brain/trash")), false);
});

test("other errors behave as before: EIO and a missing folder are not turned into access errors", () => {
  const dir = airhubVault();
  deny((p) => (inside(dir, "10 Projects")(p) ? "EIO" : null));
  try {
    assert.throws(
      () => loadVault(dir, "all"),
      (e: unknown) => !(e instanceof VaultAccessError) && (e as { code?: string }).code === "EIO" && /EIO: operation not permitted, scandir/.test((e as Error).message),
    );
  } finally {
    allow();
  }
  assert.throws(() => loadVault(path.join(dir, "gone"), "all"), /is not available \(is NUZEHUB_VAULT correct, and is the folder mounted\?\)/);
  const bare = mkdtempSync(path.join(tmpdir(), "nz-bare-"));
  const empty = loadVault(bare, "all");
  assert.deepEqual([empty.notes.length, empty.skipped.length], [0, 0], "a folder with no PARA folders loads empty, as before");
});

test("a healthy vault is unchanged: no skipped entries and the same fingerprint as before this stage", () => {
  const dir = airhubVault();
  const a = loadVault(dir, "all");
  assert.deepEqual(a.skipped, []);
  assert.equal(a.notes.length, 4);
  assert.match(a.print, /^all:[0-9a-f]{40}$/);
});

test("no vault at all: NUZEHUB_VAULT unset means no notes folder is read", () => {
  const saved = process.env.NUZEHUB_VAULT;
  delete process.env.NUZEHUB_VAULT;
  try {
    assert.equal(vaultDir(), null);
  } finally {
    if (saved !== undefined) process.env.NUZEHUB_VAULT = saved;
  }
});

test("messages: external volume wording, skipped-folder notice, detection helpers", () => {
  const msg = vaultBlockedMessage("/Volumes/Work/SecondBrain", "/opt/homebrew/Cellar/node/25.0.0/bin/node");
  assert.ok(msg.includes("/Volumes/Work/SecondBrain on an external volume"));
  assert.ok(msg.includes("/opt/homebrew/Cellar/node/25.0.0/bin/node"));
  assert.ok(!vaultBlockedMessage("/Users/x/Notes", "/n/node").includes("external volume"));
  assert.ok(isVaultBlockedMessage(msg));
  assert.ok(!isVaultBlockedMessage("EPERM: operation not permitted, scandir '/Volumes/Work/SecondBrain/00 Inbox'"));
  const one = vaultSkippedMessage({ vault: "/Volumes/Work/SecondBrain", node: "/n/node", skipped: ["00 Inbox"] });
  assert.match(one, /a folder in the notes folder \(00 Inbox\)/);
  const many = vaultSkippedMessage({ vault: "/v", node: "/n/node", skipped: ["a", "b", "c", "d", "e"] });
  assert.match(many, /some folders .*\(a, b, c and 2 more\)/);
  assert.ok(many.includes("/n/node"));
  assert.deepEqual([isAccessCode("EPERM"), isAccessCode("EACCES"), isAccessCode("ENOENT"), isAccessCode(undefined)], [true, true, false, false]);
  assert.deepEqual([onExternalVolume("/Volumes/Work/x"), onExternalVolume("/Volumes"), onExternalVolume("/Users/a")], [true, false, false]);
});
