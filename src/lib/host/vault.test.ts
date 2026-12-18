import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { IDEAS_DIR, ideaFromMarkdown, markdownFromIdea, markdownFromNote, noteFromMarkdown, splitFront, visibleIn } from "./vault-md.ts";
import { loadVault, saveIdeas, saveVault } from "./vault.server.ts";
import { readEnvSetting } from "./env-file.ts";

function vault(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "nz-vault-"));
  for (const d of ["00 Inbox", "10 Projects", "20 Areas/Finance", "30 Resources", "40 Archives", ".brain"]) mkdirSync(path.join(dir, d), { recursive: true });
  writeFileSync(path.join(dir, "10 Projects/Plan.md"), '---\nid: p1\ntitle: Plan\npara: projects\ntags: ["mc", "server, ports"]\nprivacy: cloud-ok\ncustom: keep me\n---\n\nSee [[Ports]].\n');
  writeFileSync(path.join(dir, "30 Resources/Ports.md"), "---\nid: r1\ntitle: Ports\ntags:\n  - net\n  - lan\n---\n25565 game\n");
  writeFileSync(path.join(dir, "30 Resources/Router.md"), "---\nid: s1\ntitle: Router\nprivacy: secret\n---\nadmin pw\n");
  writeFileSync(path.join(dir, "20 Areas/Finance/Budget.md"), "---\nid: f1\nprivacy: cloud-ok\n---\nmoney\n");
  writeFileSync(path.join(dir, "30 Resources/No front matter.md"), "plain text\n");
  writeFileSync(path.join(dir, ".brain/ignored.md"), "x");
  return dir;
}

test("front matter round trip keeps lists, block lists and unknown keys", () => {
  const text = '---\nid: p1\ntitle: "Q3: A/B"\ntags: ["a", "b, c"]\ncustom: keep\n---\n\nbody\n';
  const note = noteFromMarkdown(text, "10 Projects/Q3 A B.md", "x");
  assert.equal(note.title, "Q3: A/B");
  assert.deepEqual(note.tags, ["a", "b, c"]);
  assert.equal(note.para, "projects");
  const out = markdownFromNote({ ...note, body: "body 2" }, text);
  const meta = splitFront(out).meta;
  assert.equal(meta.custom, "keep");
  assert.equal(meta.privacy, "local", "new privacy defaults to local");
  assert.deepEqual(meta.tags, ["a", "b, c"]);
  assert.equal(noteFromMarkdown(out, "10 Projects/Q3 A B.md", "x").title, "Q3: A/B");
  assert.deepEqual(noteFromMarkdown("---\ntags:\n  - x\n  - y\n---\nb", "00 Inbox/n.md", "x").tags, ["x", "y"]);
});

test("privacy: secret never visible, forced-local folders, cloud-ok mode", () => {
  assert.equal(visibleIn("all", { privacy: "secret" }, "10 Projects/a.md"), false);
  assert.equal(visibleIn("all", {}, "10 Projects/a.md"), true);
  assert.equal(visibleIn("cloud-ok", {}, "10 Projects/a.md"), false);
  assert.equal(visibleIn("cloud-ok", { privacy: "cloud-ok" }, "20 Areas/Finance/a.md"), false);
  assert.equal(visibleIn("cloud-ok", { privacy: "cloud-ok" }, "10 Projects/a.md"), true);
});

test("loadVault reads PARA folders, hides secret, derives ids", () => {
  const dir = vault();
  const all = loadVault(dir, "all");
  assert.deepEqual(all.notes.map((n) => n.title).sort(), ["Budget", "No front matter", "Plan", "Ports"]);
  assert.ok(all.hidden.has("s1"));
  assert.deepEqual(all.notes.find((n) => n.id === "r1")!.tags, ["net", "lan"]);
  const cloud = loadVault(dir, "cloud-ok");
  assert.deepEqual(cloud.notes.map((n) => n.id), ["p1"]);
  assert.equal(loadVault(dir, "all").print, all.print, "fingerprint is stable");
});

test("saveVault edits in place, creates, moves PARA, trashes, never touches hidden notes", () => {
  const dir = vault();
  const secretBefore = readFileSync(path.join(dir, "30 Resources/Router.md"), "utf8");
  const notes = loadVault(dir, "all").notes;
  const plan = notes.find((n) => n.id === "p1")!;
  const ports = notes.find((n) => n.id === "r1")!;
  const nofm = notes.find((n) => n.title === "No front matter")!;
  const next = [
    { ...plan, body: "See [[Ports]]. Edited." },
    { ...ports, para: "archives" as const },
    nofm,
    { ...plan, id: "new1", title: "New: idea?", para: "inbox" as const, body: "fresh", tags: [] },
    { ...plan, id: "s1", title: "Router", body: "overwrite attempt" },
  ];
  const r = saveVault(dir, next, "all");
  assert.deepEqual(r, { written: 1, created: 1, moved: 1, trashed: 1, skippedHidden: 1 });
  const planText = readFileSync(path.join(dir, "10 Projects/Plan.md"), "utf8");
  assert.match(planText, /Edited\./);
  assert.match(planText, /custom: keep me/);
  assert.match(planText, /privacy: cloud-ok/);
  assert.ok(existsSync(path.join(dir, "40 Archives/Ports.md")));
  assert.ok(!existsSync(path.join(dir, "30 Resources/Ports.md")));
  assert.equal(readFileSync(path.join(dir, "30 Resources/No front matter.md"), "utf8"), "plain text\n", "unchanged note not rewritten");
  const created = readFileSync(path.join(dir, "00 Inbox/New idea.md"), "utf8");
  assert.match(created, /privacy: local/);
  assert.match(created, /source: nuzehub/);
  assert.equal(readFileSync(path.join(dir, "30 Resources/Router.md"), "utf8"), secretBefore);
  assert.ok(!existsSync(path.join(dir, "20 Areas/Finance/Budget.md")));
  assert.equal(readdirSync(path.join(dir, ".brain/trash")).length, 1);
  const again = saveVault(dir, loadVault(dir, "all").notes, "all");
  assert.deepEqual(again, { written: 0, created: 0, moved: 0, trashed: 0, skippedHidden: 0 }, "second save is a no-op");
});

test("cloud-ok mode cannot trash or rewrite local notes", () => {
  const dir = vault();
  const r = saveVault(dir, [], "cloud-ok");
  assert.equal(r.trashed, 1);
  assert.ok(existsSync(path.join(dir, "30 Resources/Ports.md")));
  assert.ok(existsSync(path.join(dir, "20 Areas/Finance/Budget.md")));
});

const idea = { id: "i1", kind: "vlog" as const, title: "Why: rates?", body: "Outline\n- one", rating: -1 as const, saved: true, createdAt: "2026-11-11T20:00:00.000Z", sourceUrl: "https://example.com/a" };

test("ideas: markdown round trip keeps fields and unknown keys", () => {
  const text = markdownFromIdea(idea);
  const meta = splitFront(text).meta;
  assert.equal(meta.type, "idea");
  assert.equal(meta.privacy, "local");
  assert.equal(meta.source, "nuzehub");
  assert.deepEqual(meta.tags, ["idea", "vlog"]);
  assert.deepEqual(ideaFromMarkdown(text, `${IDEAS_DIR}/x.md`, "f"), idea);
  const edited = markdownFromIdea({ ...idea, saved: false }, text.replace("type: idea", "type: idea\ncustom: keep"));
  assert.match(edited, /custom: keep/);
  assert.equal(ideaFromMarkdown(edited, `${IDEAS_DIR}/x.md`, "f").saved, false);
});

test("ideas: saved to the vault Inbox, kept apart from Brain notes, trashed on delete, no-op when unchanged", () => {
  const dir = vault();
  const r = saveIdeas(dir, [idea, { ...idea, id: "i2", title: "Second", sourceUrl: undefined, rating: 0 as const, saved: false }], "all");
  assert.deepEqual(r, { written: 0, created: 2, trashed: 0, skippedHidden: 0 });
  assert.ok(existsSync(path.join(dir, IDEAS_DIR, "Why rates.md")));
  const scan = loadVault(dir, "all");
  assert.deepEqual(scan.ideas.map((i) => i.id).sort(), ["i1", "i2"]);
  assert.ok(!scan.notes.some((n) => n.id === "i1" || n.id === "i2"), "ideas are not Brain notes");
  assert.deepEqual(saveVault(dir, scan.notes, "all"), { written: 0, created: 0, moved: 0, trashed: 0, skippedHidden: 0 }, "saving notes never trashes ideas");
  assert.deepEqual(saveIdeas(dir, scan.ideas, "all"), { written: 0, created: 0, trashed: 0, skippedHidden: 0 }, "unchanged ideas are not rewritten");
  const before = loadVault(dir, "all").print;
  const r2 = saveIdeas(dir, [{ ...scan.ideas.find((i) => i.id === "i1")!, body: "new body" }], "all");
  assert.deepEqual(r2, { written: 1, created: 0, trashed: 1, skippedHidden: 0 });
  assert.match(readFileSync(path.join(dir, IDEAS_DIR, "Why rates.md"), "utf8"), /new body/);
  assert.notEqual(loadVault(dir, "all").print, before, "idea edits change the fingerprint (bumps rev)");
  assert.ok(readdirSync(path.join(dir, ".brain/trash")).some((f) => f.includes("Second")));
  assert.equal(loadVault(dir, "all").notes.length, scan.notes.length, "Brain notes untouched");
});

test("ideas: secret ideas stay hidden and untouched; Obsidian edits elsewhere are read", () => {
  const dir = vault();
  writeFileSync(path.join(dir, "10 Projects/Pitch.md"), "---\nid: i9\ntitle: Pitch\ntype: idea\nidea_kind: blog\n---\nmoved here in Obsidian\n");
  writeFileSync(path.join(dir, "00 Inbox/Hidden idea.md"), "---\nid: i8\ntype: idea\nprivacy: secret\n---\nx\n");
  const scan = loadVault(dir, "all");
  assert.deepEqual(scan.ideas.map((i) => i.id), ["i9"]);
  assert.equal(scan.ideas[0]!.body, "moved here in Obsidian");
  const r = saveIdeas(dir, [], "all");
  assert.equal(r.trashed, 1);
  assert.ok(existsSync(path.join(dir, "00 Inbox/Hidden idea.md")));
});

test("PARA: all five sections map to the vault folders (Inbox included) and moves follow", () => {
  const dir = vault();
  const base = loadVault(dir, "all").notes.find((n) => n.id === "r1")!;
  const want = { inbox: "00 Inbox", projects: "10 Projects", areas: "20 Areas", resources: "30 Resources", archives: "40 Archives" } as const;
  const notes = (Object.keys(want) as (keyof typeof want)[]).map((para) => ({ ...base, id: `para-${para}`, title: `Note ${para}`, para }));
  saveVault(dir, [...loadVault(dir, "all").notes, ...notes], "all");
  for (const [para, folder] of Object.entries(want)) assert.ok(existsSync(path.join(dir, folder, `Note ${para}.md`)), `${para} -> ${folder}`);
  const scan = loadVault(dir, "all");
  for (const [para] of Object.entries(want)) assert.equal(scan.notes.find((n) => n.id === `para-${para}`)!.para, para);
  const moved = scan.notes.map((n) => (n.id === "para-inbox" ? { ...n, para: "projects" as const } : n));
  assert.equal(saveVault(dir, moved, "all").moved, 1);
  assert.ok(existsSync(path.join(dir, "10 Projects/Note inbox.md")) && !existsSync(path.join(dir, "00 Inbox/Note inbox.md")));
});

test("settings: NUZEHUB_VAULT / NUZEHUB_VAULT_MODE come from the environment, then .env.local, then .env", () => {
  const root = mkdtempSync(path.join(tmpdir(), "nz-env-"));
  writeFileSync(path.join(root, ".env.local"), "NUZEHUB_TRUSTED_IPS=192.0.2.28\nNUZEHUB_VAULT=~/SecondBrain\nNUZEHUB_VAULT_MODE=all # keep local notes visible\n");
  writeFileSync(path.join(root, ".env"), "NUZEHUB_VAULT=/elsewhere\nNUZEHUB_KEYCHAIN=0\n");
  assert.equal(readEnvSetting("NUZEHUB_VAULT", root, {}), "~/SecondBrain");
  assert.equal(readEnvSetting("NUZEHUB_VAULT_MODE", root, {}), "all");
  assert.equal(readEnvSetting("NUZEHUB_KEYCHAIN", root, {}), "0");
  assert.equal(readEnvSetting("NUZEHUB_VAULT", root, { NUZEHUB_VAULT: "/env" }), "/env");
  assert.equal(readEnvSetting("NUZEHUB_MISSING", root, {}), undefined);
});

test("source kinds: NuzeHub kinds round trip, brainlib kinds map, so saved notes are not rewritten every sync", () => {
  for (const kind of ["text", "url", "image", "voice", "markdown", "pdf", "email", "extension"]) {
    assert.equal(noteFromMarkdown(`---\nid: a\nsource_kind: ${kind}\n---\nb`, "00 Inbox/a.md", "a").sourceKind, kind);
  }
  assert.equal(noteFromMarkdown("---\nid: a\nsource_kind: typed\n---\nb", "00 Inbox/a.md", "a").sourceKind, "text");
  assert.equal(noteFromMarkdown("---\nid: a\nsource_kind: file\n---\nb", "00 Inbox/a.md", "a").sourceKind, "markdown");
  assert.equal(noteFromMarkdown("---\nid: a\n---\nb", "00 Inbox/a.md", "a").sourceKind, "text");
  const dir = vault();
  const base = loadVault(dir, "all").notes.find((n) => n.id === "r1")!;
  const quick = { ...base, id: "q1", title: "Quick", para: "inbox" as const, sourceKind: "text" as const, sourceTag: "quick" };
  saveVault(dir, [...loadVault(dir, "all").notes, quick], "all");
  const again = saveVault(dir, [...loadVault(dir, "all").notes.filter((n) => n.id !== "q1"), quick], "all");
  assert.deepEqual(again, { written: 0, created: 0, moved: 0, trashed: 0, skippedHidden: 0 });
});

// Stage B15 item 1: runs the tilde-expansion unit tests inside npm test.
import "./expand-home.test.ts";
