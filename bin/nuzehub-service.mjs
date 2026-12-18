/**
 * nuzehub service: NuzeHub's own macOS LaunchAgent, com.nuzehub.server (Stage D4, Decision 7).
 *
 *   nuzehub service install   [--dry-run] [--json] [--timeout S]   fresh install, or migration from net.secondbrain.nuzehub
 *   nuzehub service rollback  [--dry-run] [--json] [--timeout S]   back to net.secondbrain.nuzehub (byte-identical plist)
 *   nuzehub service uninstall [--dry-run] [--json] [--timeout S]   same as rollback; with no legacy backup it only
 *                                                                  unloads com.nuzehub.server and moves its plist aside
 *   nuzehub service status    [--json]
 *   nuzehub service check     [--json]                              read-only: can the node launchd uses read the notes folder (macOS
 *                                                                  privacy grant)? Changes nothing, needs no sudo (bin/nuzehub-tcc-check.mjs)
 *   nuzehub service restart   [--json] [--timeout S]               launchctl kickstart -k of com.nuzehub.server only
 *
 * Migration copies the legacy plist byte for byte and changes only its Label string, so EnvironmentVariables
 * (NUZEHUB_VAULT, NUZEHUB_KEYCHAIN, PATH, ...), ProgramArguments, KeepAlive, RunAtLoad and the log paths carry over
 * unchanged. The legacy plist is moved to ~/.local/share/nuzehub/service-backup/<stamp>/ (never deleted) only after
 * com.nuzehub.server answers the health check (the same web check as nuzehub health --json, plus the served
 * /assets/*.js must be the built desk and the same script as before). Any failure puts the legacy label back.
 * Never touches data/, .env files, store.ts or any other LaunchAgent, and never prints an environment value.
 * (nuzehub service check only reads: it looks up NUZEHUB_VAULT, a folder path, in the plist, the environment, .env.local and
 * .env, and prints that one path; it changes nothing.)
 *
 * Test hooks (BotMachine never touches real LaunchAgents): --home, --agents-dir, --backup-dir, --launchctl, --plutil,
 * --uid, --root, --npm, or the matching NUZEHUB_SERVICE_* variables. NUZEHUB_OPS_PORT picks the web port (8080).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collect, portFrom, resolveHost } from "./nuzehub.mjs";
import { describe as describeCheck, runTccCheck } from "./nuzehub-tcc-check.mjs";

export const LABEL = "com.nuzehub.server";
export const LEGACY_LABEL = "net.secondbrain.nuzehub";
export const SCHEMA = "nuzehub-service/1";
export const BACKUP_SCHEMA = "nuzehub-service-backup/1";
export const EXIT = { ok: 0, failed: 1, refused: 3, usage: 64 };
export const SERVICE_USAGE =
  "usage: nuzehub service install|rollback|uninstall|status|restart|check [--dry-run] [--json] [--timeout S]";
const COMMANDS = ["install", "rollback", "uninstall", "status", "restart", "check"];
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VALUE_OPTS = {
  "--timeout": "timeout",
  "--home": "home",
  "--agents-dir": "agentsDir",
  "--backup-dir": "backupDir",
  "--launchctl": "launchctl",
  "--plutil": "plutil",
  "--uid": "uid",
  "--root": "root",
  "--npm": "npm",
  "--vault": "vault",
  "--plist": "plist",
  "--codesign": "codesign",
};

/** Options from argv and the NUZEHUB_SERVICE_* hooks; { error } on a usage problem. */
export function parseServiceArgs(argv, env = process.env) {
  const o = {
    cmd: null,
    dryRun: false,
    json: false,
    timeout: env.NUZEHUB_SERVICE_TIMEOUT || "90",
    home: env.NUZEHUB_SERVICE_HOME || "",
    agentsDir: env.NUZEHUB_SERVICE_AGENTS_DIR || "",
    backupDir: env.NUZEHUB_SERVICE_BACKUP_DIR || "",
    launchctl: env.NUZEHUB_SERVICE_LAUNCHCTL || "/bin/launchctl",
    plutil: env.NUZEHUB_SERVICE_PLUTIL || "/usr/bin/plutil",
    uid: env.NUZEHUB_SERVICE_UID || "",
    root: env.NUZEHUB_SERVICE_ROOT || ROOT,
    npm: env.NUZEHUB_SERVICE_NPM || "",
    vault: env.NUZEHUB_SERVICE_VAULT || "",
    plist: env.NUZEHUB_SERVICE_PLIST || "",
    codesign: env.NUZEHUB_SERVICE_CODESIGN || "/usr/bin/codesign",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--json") o.json = true;
    else if (VALUE_OPTS[a]) {
      const v = argv[++i];
      if (v === undefined || v === "") return { error: a + " needs a value" };
      o[VALUE_OPTS[a]] = v;
    } else if (!a.startsWith("-") && o.cmd === null) o.cmd = a;
    else return { error: "unknown argument " + a };
  }
  if (!COMMANDS.includes(o.cmd)) return { error: o.cmd ? "unknown subcommand " + o.cmd : "no subcommand" };
  if (!/^\d{1,3}$/.test(String(o.timeout)) || Number(o.timeout) < 1) return { error: "--timeout must be 1-999 seconds" };
  o.timeout = Number(o.timeout);
  o.home = resolve(o.home || homedir());
  o.agentsDir = resolve(o.agentsDir || join(o.home, "Library", "LaunchAgents"));
  o.backupDir = resolve(o.backupDir || join(o.home, ".local", "share", "nuzehub", "service-backup"));
  o.root = resolve(o.root);
  if (!o.uid) o.uid = typeof process.getuid === "function" ? String(process.getuid()) : "";
  if (!/^\d+$/.test(o.uid)) return { error: "--uid must be a number" };
  o.port = portFrom(env.NUZEHUB_OPS_PORT, 8080);
  return o;
}

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const xmlEscape = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function xmlValue(v, ind) {
  const pad = "\t".repeat(ind);
  if (v === true) return pad + "<true/>";
  if (v === false) return pad + "<false/>";
  if (Array.isArray(v)) return [pad + "<array>", ...v.map((x) => xmlValue(x, ind + 1)), pad + "</array>"].join("\n");
  if (v && typeof v === "object") {
    const lines = [pad + "<dict>"];
    for (const k of Object.keys(v).sort()) {
      lines.push(pad + "\t<key>" + xmlEscape(k) + "</key>", xmlValue(v[k], ind + 1));
    }
    lines.push(pad + "</dict>");
    return lines.join("\n");
  }
  return pad + "<string>" + xmlEscape(v) + "</string>";
}

/** A launchd plist (XML 1.0) for a dict of strings, booleans, arrays and dicts. */
export function plistXml(obj) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    xmlValue(obj, 0),
    "</plist>",
    "",
  ].join("\n");
}

/** NuzeHub's own plist for a Mac with no legacy LaunchAgent: npm run serve in the NuzeHub folder. */
export function freshPlist({ root, home, npm }) {
  return plistXml({
    Label: LABEL,
    ProgramArguments: [npm, "run", "serve"],
    WorkingDirectory: root,
    EnvironmentVariables: { HOME: home, PATH: dirname(npm) + ":/usr/bin:/bin:/usr/sbin:/sbin" },
    RunAtLoad: true,
    KeepAlive: true,
    StandardOutPath: join(home, "Library", "Logs", "nuzehub.log"),
    StandardErrorPath: join(home, "Library", "Logs", "nuzehub.log"),
  });
}

const LABEL_RE = /(<key>Label<\/key>\s*<string>)net\.secondbrain\.nuzehub(<\/string>)/g;

/** The legacy plist text with only its Label string changed, or null when Label is not there exactly once. */
export function relabel(xml) {
  const hits = String(xml).match(LABEL_RE);
  if (!hits || hits.length !== 1) return null;
  return String(xml).replace(LABEL_RE, "$1" + LABEL + "$2");
}

/** The raw EnvironmentVariables block of an XML plist ("" when there is none). */
export function envBlock(xml) {
  const m = /<key>EnvironmentVariables<\/key>\s*<dict>[\s\S]*?<\/dict>|<key>EnvironmentVariables<\/key>\s*<dict\/>/.exec(
    String(xml),
  );
  return m ? m[0] : "";
}

function canon(v) {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object")
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v);
}

function stamp(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return (
    now.getFullYear() + p(now.getMonth() + 1) + p(now.getDate()) + "-" + p(now.getHours()) + p(now.getMinutes()) + p(now.getSeconds())
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET a loopback path; resolves { status, body } (body capped) and never rejects. */
export function httpGet(port, path, timeoutMs = 5000, maxBytes = 2 * 1024 * 1024) {
  return new Promise((done) => {
    let finished = false;
    const finish = (v) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      req.destroy();
      done(v);
    };
    const req = request({ host: "127.0.0.1", port, path, method: "GET", agent: false, headers: { connection: "close" } });
    const timer = setTimeout(() => finish({ status: 0, body: "" }), timeoutMs);
    req.on("response", (res) => {
      const chunks = [];
      let n = 0;
      res.on("data", (c) => {
        if (n < maxBytes) chunks.push(c);
        n += c.length;
      });
      res.on("end", () => finish({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", () => finish({ status: res.statusCode || 0, body: "" }));
    });
    req.on("error", () => finish({ status: 0, body: "" }));
    req.end();
  });
}

/** What the desk on the port serves: built (with its /assets/*.js), dev, bad or none. */
export async function pageState(root, port) {
  const page = await httpGet(port, "/", 8000);
  if (!page.status) return { kind: "none" };
  if (/\/@vite\/client|virtual:tanstack-start-dev-client-entry/.test(page.body)) return { kind: "dev" };
  const m = /\/assets\/[A-Za-z0-9._-]+\.js/.exec(page.body);
  if (!m) return { kind: "bad", status: page.status, asset: null };
  const asset = await httpGet(port, m[0], 8000, 1);
  const inBuild = existsSync(join(root, ".vercel", "output", "static", m[0]));
  return { kind: asset.status === 200 && inBuild ? "built" : "bad", asset: m[0], status: asset.status, in_build: inBuild };
}

function pageMatches(page, expect) {
  if (expect === "any") return page.kind === "built" || page.kind === "dev";
  if (page.kind !== "built") return Boolean(expect && expect.kind === "dev" && page.kind === "dev");
  return !expect || expect.kind !== "built" || expect.asset === page.asset;
}

class Ctx {
  constructor(o, env, out) {
    this.o = o;
    this.env = env;
    this.out = out;
    this.steps = [];
    this.newPath = join(o.agentsDir, LABEL + ".plist");
    this.legacyPath = join(o.agentsDir, LEGACY_LABEL + ".plist");
  }
  say(line) {
    this.steps.push(line);
    if (!this.o.json) this.out(line);
  }
  lc(...args) {
    const r = spawnSync(this.o.launchctl, args, { encoding: "utf8", timeout: 60000 });
    return { code: r.status === null ? 127 : r.status, out: ((r.stdout || "") + (r.stderr || "")).trim() };
  }
  loaded(label) {
    return this.lc("print", "gui/" + this.o.uid + "/" + label).code === 0;
  }
  plutil(args, input) {
    const r = spawnSync(this.o.plutil, args, { encoding: "utf8", input, timeout: 30000 });
    return { code: r.status === null ? 127 : r.status, out: r.stdout || "", err: r.stderr || "" };
  }
  json(text) {
    const r = this.plutil(["-convert", "json", "-o", "-", "-"], text);
    if (r.code !== 0) return null;
    try {
      return JSON.parse(r.out);
    } catch {
      return null;
    }
  }
  xmlOf(file) {
    const raw = readFileSync(file);
    if (raw.subarray(0, 6).toString("latin1") === "bplist") {
      const r = this.plutil(["-convert", "xml1", "-o", "-", file]);
      return r.code === 0 ? { xml: r.out, raw, binary: true } : null;
    }
    return { xml: raw.toString("utf8"), raw, binary: false };
  }
  lint(file) {
    return this.plutil(["-lint", "-s", file]).code === 0;
  }
  scan() {
    return {
      new_plist: existsSync(this.newPath),
      new_loaded: this.loaded(LABEL),
      legacy_plist: existsSync(this.legacyPath),
      legacy_loaded: this.loaded(LEGACY_LABEL),
    };
  }
  backups() {
    let names = [];
    try {
      names = readdirSync(this.o.backupDir).filter((n) => /^\d{8}-\d{6}(-\d+)?$/.test(n));
    } catch {
      return [];
    }
    const out = [];
    for (const n of names.sort().reverse()) {
      try {
        const st = JSON.parse(readFileSync(join(this.o.backupDir, n, "state.json"), "utf8"));
        if (st && st.schema === BACKUP_SCHEMA) out.push({ ...st, dir: join(this.o.backupDir, n) });
      } catch {
        /* not ours */
      }
    }
    return out;
  }
  newBackupDir() {
    const base = stamp();
    let dir = join(this.o.backupDir, base);
    for (let i = 2; existsSync(dir); i++) dir = join(this.o.backupDir, base + "-" + i);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }
  writeState(dir, state) {
    writeFileSync(join(dir, "state.json"), JSON.stringify({ schema: BACKUP_SCHEMA, ...state }, null, 1) + "\n", { mode: 0o600 });
  }
  /** Move a file aside without ever deleting it: rename, or a verified copy when rename crosses volumes. */
  moveAside(from, to) {
    let dest = to;
    for (let i = 2; existsSync(dest); i++) dest = to + "." + i;
    try {
      renameSync(from, dest);
    } catch (e) {
      if (!e || e.code !== "EXDEV") throw e;
      copyFileSync(from, dest);
      if (sha256(readFileSync(dest)) !== sha256(readFileSync(from))) throw new Error("copy of " + from + " did not verify");
      unlinkSync(from);
    }
    return dest;
  }
  writePlist(file, text) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + ".nuzehub-tmp";
    writeFileSync(tmp, text, { mode: 0o644 });
    chmodSync(tmp, 0o644);
    renameSync(tmp, file);
    return readFileSync(file, "utf8") === text && this.lint(file);
  }
  async health(expect, timeoutS = this.o.timeout) {
    const deadline = Date.now() + timeoutS * 1000;
    const env = { ...this.env, NUZEHUB_OPS_PORT: String(this.o.port) };
    let last = { web: "not answering", page: { kind: "none" } };
    for (;;) {
      const payload = await collect(resolveHost(env) || "local", env, this.o.root);
      const web = payload.checks.find((c) => c.id === "web") || { status: "down" };
      const page = web.status === "ok" ? await pageState(this.o.root, this.o.port) : { kind: "none" };
      last = { web_ok: web.status === "ok", web: web.detail, page };
      if (web.status === "ok" && pageMatches(page, expect)) return { ok: true, ...last };
      if (Date.now() >= deadline) return { ok: false, ...last };
      await sleep(500);
    }
  }
  async waitDown(timeoutS = 20) {
    const deadline = Date.now() + timeoutS * 1000;
    for (;;) {
      const r = await httpGet(this.o.port, "/favicon.ico", 700, 1);
      if (!(r.status >= 200 && r.status < 500)) return true;
      if (Date.now() >= deadline) return false;
      await sleep(250);
    }
  }
  bootout(label) {
    const r = this.lc("bootout", "gui/" + this.o.uid + "/" + label);
    return !this.loaded(label) ? true : r.code === 0 && !this.loaded(label);
  }
  bootstrap(file) {
    return this.lc("bootstrap", "gui/" + this.o.uid, file).code === 0;
  }
}

/** The first npm on PATH (kept as found, e.g. /opt/homebrew/bin/npm, so a Node upgrade keeps working). */
function whichNpm(env) {
  for (const d of String(env.PATH || "").split(":")) {
    if (d && d.startsWith("/") && existsSync(join(d, "npm")) && existsSync(join(d, "node"))) return join(d, "npm");
  }
  return null;
}

const pageNote = (p) =>
  p.kind === "built" ? "the built desk (" + p.asset + ")" : p.kind === "dev" ? "the dev server" : "no desk (" + p.kind + ")";

async function doInstall(c) {
  const o = c.o;
  const s = c.scan();
  const res = { state_before: s };
  if (s.new_loaded && s.legacy_loaded) {
    c.say("STOP: both " + LABEL + " and " + LEGACY_LABEL + " are loaded; nothing was changed. Run nuzehub service rollback first.");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  if (!s.legacy_plist && s.legacy_loaded) {
    c.say("STOP: " + LEGACY_LABEL + " is loaded but its plist is not in " + o.agentsDir + "; nothing was changed.");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  if (s.legacy_plist) return doMigrate(c, s, res);
  if (s.new_loaded) {
    c.say(LABEL + ": already installed and loaded; nothing to change");
    const h = await c.health("any");
    c.say("health: " + (h.ok ? "ok, serving " + pageNote(h.page) : "not answering (" + (h.web || "down") + ")"));
    return { ...res, result: "noop", health: h, code: h.ok ? EXIT.ok : EXIT.failed };
  }
  return doFresh(c, s, res);
}

async function doFresh(c, s, res) {
  const o = c.o;
  const npm = o.npm || whichNpm(c.env) || join(dirname(process.execPath), "npm");
  if (!existsSync(npm)) {
    c.say("STOP: npm not found at " + npm + "; nothing was changed.");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  let serve = false;
  try {
    serve = Boolean(JSON.parse(readFileSync(join(o.root, "package.json"), "utf8")).scripts?.serve);
  } catch {
    serve = false;
  }
  if (!serve || !existsSync(join(o.root, ".vercel", "output", "static"))) {
    c.say("STOP: " + o.root + " has no built desk (run npm run build there first); nothing was changed.");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  const xml = freshPlist({ root: o.root, home: o.home, npm });
  c.say("plan: fresh install of " + LABEL + " (no " + LEGACY_LABEL + " on this Mac): npm run serve in " + o.root);
  c.say("  write " + c.newPath + ", launchctl bootstrap gui/" + o.uid + ", health check (" + o.timeout + " s)");
  if (o.dryRun) {
    c.say("dry run: nothing was changed");
    return { ...res, result: "dry-run", kind: "fresh", plist: xml, code: EXIT.ok };
  }
  const dir = c.newBackupDir();
  c.writeState(dir, { kind: "fresh", from: null, to: LABEL, created: new Date().toISOString(), status: "started" });
  if (s.new_plist) c.say("kept the earlier " + LABEL + ".plist aside: " + c.moveAside(c.newPath, join(dir, LABEL + ".plist.stale")));
  mkdirSync(join(o.home, "Library", "Logs"), { recursive: true });
  if (!c.writePlist(c.newPath, xml)) {
    c.moveAside(c.newPath, join(dir, LABEL + ".plist.failed"));
    c.say("STOP: the new plist did not pass plutil -lint; moved aside, nothing loaded");
    return { ...res, result: "failed", code: EXIT.failed };
  }
  c.say("wrote " + c.newPath + " (plutil -lint ok)");
  const up = c.bootstrap(c.newPath);
  const h = up ? await c.health(null) : { ok: false, web: "bootstrap failed", page: { kind: "none" } };
  if (!h.ok) {
    c.bootout(LABEL);
    c.moveAside(c.newPath, join(dir, LABEL + ".plist.failed"));
    c.writeState(dir, { kind: "fresh", from: null, to: LABEL, created: new Date().toISOString(), status: "failed" });
    c.say("STOP: " + LABEL + " " + (up ? "did not pass the health check" : "did not load") + "; unloaded and its plist moved to " + dir);
    return { ...res, result: "failed", health: h, backup: dir, code: EXIT.failed };
  }
  c.writeState(dir, { kind: "fresh", from: null, to: LABEL, created: new Date().toISOString(), status: "installed" });
  c.say("loaded " + LABEL + "; health ok, serving " + pageNote(h.page));
  return { ...res, result: "installed", kind: "fresh", health: h, backup: dir, code: EXIT.ok };
}

async function doMigrate(c, s, res) {
  const o = c.o;
  const src = c.xmlOf(c.legacyPath);
  if (!src) {
    c.say("STOP: " + c.legacyPath + " could not be read as a plist; nothing was changed.");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  const legacySha = sha256(src.raw);
  const xml = relabel(src.xml);
  const oldObj = c.json(src.xml);
  const newObj = xml ? c.json(xml) : null;
  if (!xml || !oldObj || !newObj || oldObj.Label !== LEGACY_LABEL) {
    c.say("STOP: " + LEGACY_LABEL + ".plist has no single Label " + LEGACY_LABEL + " (or plutil cannot read it); nothing was changed.");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  const expectObj = { ...oldObj, Label: LABEL };
  const envOld = envBlock(src.xml);
  const envNew = envBlock(xml);
  const carry = {
    env_keys: Object.keys(oldObj.EnvironmentVariables || {}).sort(),
    env_block_bytes_identical: envOld === envNew,
    env_values_identical: canon(oldObj.EnvironmentVariables || null) === canon(newObj.EnvironmentVariables || null),
    only_label_changed: canon(expectObj) === canon(newObj),
    legacy_binary: src.binary,
  };
  if (!carry.env_block_bytes_identical || !carry.env_values_identical || !carry.only_label_changed) {
    c.say("STOP: the relabelled plist would differ from " + LEGACY_LABEL + " beyond its Label; nothing was changed.");
    return { ...res, result: "refused", carry, code: EXIT.refused };
  }
  if (s.new_loaded && !s.legacy_loaded) {
    const cur = existsSync(c.newPath) ? readFileSync(c.newPath, "utf8") : "";
    if (cur !== xml) {
      c.say("STOP: " + LABEL + " is loaded and " + LEGACY_LABEL + ".plist is also present with other settings; nothing was changed.");
      return { ...res, result: "refused", code: EXIT.refused };
    }
  }
  c.say("plan: move NuzeHub from " + LEGACY_LABEL + " to " + LABEL);
  c.say("  carry over the plist byte for byte except the Label (" + carry.env_keys.length + " environment variables: " + (carry.env_keys.join(", ") || "none") + ")");
  c.say("  back up " + LEGACY_LABEL + ".plist to " + o.backupDir + "/<stamp>/, unload it, load " + LABEL + ", health check (" + o.timeout + " s)");
  c.say("  then move " + LEGACY_LABEL + ".plist out of " + o.agentsDir + " into that backup (never deleted)");
  c.say("  not touched: data/, .env files, store.ts, every other LaunchAgent");
  const pre = s.legacy_loaded ? await pageState(o.root, o.port) : { kind: "none" };
  c.say("now: " + LEGACY_LABEL + " " + (s.legacy_loaded ? "loaded, serving " + pageNote(pre) : "not loaded"));
  if (o.dryRun) {
    c.say("dry run: nothing was changed");
    return { ...res, result: "dry-run", kind: "migrate", carry, page_before: pre, plist: xml, code: EXIT.ok };
  }
  const dir = c.newBackupDir();
  const backupFile = join(dir, LEGACY_LABEL + ".plist");
  copyFileSync(c.legacyPath, backupFile);
  if (sha256(readFileSync(backupFile)) !== legacySha) {
    c.say("STOP: the backup copy did not verify; nothing else was changed (" + dir + ")");
    return { ...res, result: "failed", code: EXIT.failed };
  }
  const base = { kind: "migrate", from: LEGACY_LABEL, to: LABEL, created: new Date().toISOString(), legacy_sha256: legacySha, legacy_was_loaded: s.legacy_loaded };
  c.writeState(dir, { ...base, status: "started" });
  c.say("backup: " + backupFile + " (sha256 verified)");
  const restore = async (why, h) => {
    if (c.loaded(LABEL)) c.bootout(LABEL);
    if (existsSync(c.newPath)) c.moveAside(c.newPath, join(dir, LABEL + ".plist.failed"));
    let back = !s.legacy_loaded;
    if (s.legacy_loaded) {
      back = c.loaded(LEGACY_LABEL) || c.bootstrap(c.legacyPath);
      if (back) {
        const hb = await c.health("any", Math.min(o.timeout, 60));
        back = back && hb.ok;
      }
    }
    c.writeState(dir, { ...base, status: "failed-restored", failed: why });
    c.say("STOP: " + why + "; put " + LEGACY_LABEL + " back" + (s.legacy_loaded ? (back ? " (loaded, health ok)" : " (loaded; health not ok yet)") : " (it was not loaded before)") + ", " + LABEL + ".plist moved to " + dir);
    return { ...res, result: "failed", reason: why, health: h, carry, backup: dir, code: EXIT.failed };
  };
  if (s.new_plist && !s.new_loaded && readFileSync(c.newPath, "utf8") !== xml)
    c.say("kept the earlier " + LABEL + ".plist aside: " + c.moveAside(c.newPath, join(dir, LABEL + ".plist.stale")));
  if (!c.writePlist(c.newPath, xml)) return restore("the new plist did not pass plutil -lint");
  c.say("wrote " + c.newPath + " (only the Label differs; plutil -lint ok)");
  if (s.legacy_loaded) {
    if (!c.bootout(LEGACY_LABEL)) return restore(LEGACY_LABEL + " did not unload");
    c.say("unloaded " + LEGACY_LABEL);
    if (!(await c.waitDown(20))) c.say("note: port " + o.port + " still answered 20 s after the unload (info)");
  }
  if (!c.loaded(LABEL) && !c.bootstrap(c.newPath)) return restore(LABEL + " did not load");
  c.say("loaded " + LABEL);
  const h = await c.health(pre);
  if (!h.ok) return restore(LABEL + " did not pass the health check (" + (h.web || "down") + ", " + pageNote(h.page) + ")", h);
  c.say("health: ok, serving " + pageNote(h.page) + (pre.kind === "built" ? " (the same script as before)" : ""));
  if (sha256(readFileSync(c.legacyPath)) !== legacySha) {
    c.say("note: " + LEGACY_LABEL + ".plist changed during the run; kept both copies in " + dir);
    c.moveAside(c.legacyPath, join(dir, LEGACY_LABEL + ".plist.changed"));
  } else {
    try {
      renameSync(c.legacyPath, backupFile + ".moving");
      renameSync(backupFile + ".moving", backupFile);
    } catch (e) {
      if (!e || e.code !== "EXDEV") throw e;
      unlinkSync(c.legacyPath); // across volumes: the verified, byte-identical copy in the backup folder is the moved file
    }
  }
  c.writeState(dir, { ...base, status: "migrated", migrated_at: new Date().toISOString() });
  c.say("moved " + LEGACY_LABEL + ".plist to " + backupFile + " (kept, never deleted)");
  c.say("Undo: nuzehub service rollback");
  return { ...res, result: "migrated", kind: "migrate", carry, page_before: pre, health: h, backup: dir, code: EXIT.ok };
}

async function doRollback(c) {
  const o = c.o;
  const s = c.scan();
  const res = { state_before: s };
  const mig = c.backups().find((b) => b.kind === "migrate" && b.from === LEGACY_LABEL && existsSync(join(b.dir, LEGACY_LABEL + ".plist")));
  if (!mig) {
    if (!s.new_plist && !s.new_loaded) {
      c.say("nothing to roll back: " + LABEL + " is not installed");
      return { ...res, result: "noop", code: EXIT.ok };
    }
    c.say("plan: unload " + LABEL + " and move its plist aside (no " + LEGACY_LABEL + " backup to restore)");
    if (o.dryRun) {
      c.say("dry run: nothing was changed");
      return { ...res, result: "dry-run", code: EXIT.ok };
    }
    if (s.new_loaded && !c.bootout(LABEL)) {
      c.say("STOP: " + LABEL + " did not unload; nothing else was changed");
      return { ...res, result: "failed", code: EXIT.failed };
    }
    const dir = c.newBackupDir();
    c.writeState(dir, { kind: "uninstall", from: LABEL, to: null, created: new Date().toISOString(), status: "uninstalled" });
    if (existsSync(c.newPath)) c.say("moved " + LABEL + ".plist to " + c.moveAside(c.newPath, join(dir, LABEL + ".plist")));
    c.say("unloaded " + LABEL);
    return { ...res, result: "uninstalled", backup: mig ? mig.dir : dir, code: EXIT.ok };
  }
  const backupFile = join(mig.dir, LEGACY_LABEL + ".plist");
  const bsha = sha256(readFileSync(backupFile));
  if (mig.legacy_sha256 && bsha !== mig.legacy_sha256) {
    c.say("STOP: the backup " + backupFile + " does not match its recorded sha256; nothing was changed");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  if (s.legacy_plist && sha256(readFileSync(c.legacyPath)) !== bsha) {
    c.say("STOP: " + c.legacyPath + " exists and differs from the backup; nothing was changed");
    return { ...res, result: "refused", code: EXIT.refused };
  }
  if (s.legacy_plist && s.legacy_loaded && !s.new_plist && !s.new_loaded) {
    c.say("already rolled back: " + LEGACY_LABEL + " is in place and loaded; nothing to change");
    return { ...res, result: "noop", backup: mig.dir, code: EXIT.ok };
  }
  c.say("plan: back to " + LEGACY_LABEL + " from " + mig.dir);
  c.say("  put " + LEGACY_LABEL + ".plist back byte for byte (the backup copy stays), unload " + LABEL + ", load " + LEGACY_LABEL + ", health check");
  c.say("  then move " + LABEL + ".plist into that backup folder (never deleted)");
  if (o.dryRun) {
    c.say("dry run: nothing was changed");
    return { ...res, result: "dry-run", backup: mig.dir, code: EXIT.ok };
  }
  const placed = !s.legacy_plist;
  if (placed) {
    copyFileSync(backupFile, c.legacyPath + ".nuzehub-tmp");
    renameSync(c.legacyPath + ".nuzehub-tmp", c.legacyPath);
    if (sha256(readFileSync(c.legacyPath)) !== bsha) {
      c.moveAside(c.legacyPath, join(mig.dir, LEGACY_LABEL + ".plist.bad-copy"));
      c.say("STOP: the restored copy did not verify; nothing else was changed");
      return { ...res, result: "failed", code: EXIT.failed };
    }
    c.say("restored " + c.legacyPath + " (sha256 matches the backup)");
  }
  const undo = async (why, h) => {
    if (c.loaded(LEGACY_LABEL)) c.bootout(LEGACY_LABEL);
    if (placed && existsSync(c.legacyPath)) c.moveAside(c.legacyPath, join(mig.dir, LEGACY_LABEL + ".plist.restore-attempt"));
    let back = false;
    if (existsSync(c.newPath) && s.new_loaded) back = c.loaded(LABEL) || c.bootstrap(c.newPath);
    c.say("STOP: " + why + "; " + (back ? LABEL + " loaded again" : "left as before") + " (backup kept in " + mig.dir + ")");
    return { ...res, result: "failed", reason: why, health: h, code: EXIT.failed };
  };
  if (s.new_loaded) {
    if (!c.bootout(LABEL)) return undo(LABEL + " did not unload");
    c.say("unloaded " + LABEL);
    await c.waitDown(20);
  }
  if (!c.loaded(LEGACY_LABEL) && !c.bootstrap(c.legacyPath)) return undo(LEGACY_LABEL + " did not load");
  c.say("loaded " + LEGACY_LABEL);
  const h = await c.health("any");
  if (!h.ok) return undo(LEGACY_LABEL + " did not pass the health check", h);
  c.say("health: ok, serving " + pageNote(h.page));
  if (existsSync(c.newPath)) c.say("moved " + LABEL + ".plist to " + c.moveAside(c.newPath, join(mig.dir, LABEL + ".plist.rolled-back")));
  c.writeState(mig.dir, { ...Object.fromEntries(Object.entries(mig).filter(([k]) => k !== "dir" && k !== "schema")), status: "rolled-back", rolled_back_at: new Date().toISOString() });
  c.say("rolled back: NuzeHub runs as " + LEGACY_LABEL + " again (byte-identical plist)");
  return { ...res, result: "rolled-back", health: h, backup: mig.dir, code: EXIT.ok };
}

async function doStatus(c) {
  const s = c.scan();
  const b = c.backups();
  const state =
    s.new_loaded && s.legacy_loaded ? "both" : s.new_loaded ? (s.legacy_plist ? "half" : "installed") : s.legacy_loaded ? "legacy" : s.new_plist ? "not-loaded" : s.legacy_plist ? "legacy-not-loaded" : "none";
  const h = s.new_loaded || s.legacy_loaded ? await c.health("any", 1) : { ok: false, web: "not loaded", page: { kind: "none" } };
  c.say("NuzeHub LaunchAgent: " + state);
  c.say("  " + LABEL + ": plist " + (s.new_plist ? "present" : "absent") + ", " + (s.new_loaded ? "loaded" : "not loaded"));
  c.say("  " + LEGACY_LABEL + ": plist " + (s.legacy_plist ? "present" : "absent") + ", " + (s.legacy_loaded ? "loaded" : "not loaded"));
  c.say("  backups: " + b.length + (b.length ? " (latest " + b[0].dir + ", " + b[0].status + ")" : ""));
  c.say("  health: " + (h.ok ? "ok, serving " + pageNote(h.page) : "not answering"));
  return { ...s, state, backups: b.length, latest_backup: b[0] ? { dir: b[0].dir, kind: b[0].kind, status: b[0].status } : null, health: h, result: "status", code: EXIT.ok };
}

/** nuzehub service check: read-only; see bin/nuzehub-tcc-check.mjs. Exit 0 when readable (or no vault), 1 when macOS refuses the folder. */
async function doCheck(c) {
  const plistPaths = c.o.plist ? [resolve(c.o.plist)] : [c.newPath, c.legacyPath];
  const rep = runTccCheck({ plistPaths, vault: c.o.vault, codesign: c.o.codesign, plutil: c.o.plutil, root: c.o.root }, c.env);
  for (const line of describeCheck(rep)) c.say(line);
  return { check: rep, result: rep.verdict, code: rep.blocked ? EXIT.failed : EXIT.ok };
}

async function doRestart(c) {
  const s = c.scan();
  if (!s.new_loaded) {
    c.say("STOP: " + LABEL + " is not loaded" + (s.legacy_loaded ? " (NuzeHub still runs as " + LEGACY_LABEL + "; run nuzehub service install first)" : "") + "; nothing was changed");
    return { state_before: s, result: "refused", code: EXIT.refused };
  }
  if (c.o.dryRun) {
    c.say("dry run: would run launchctl kickstart -k gui/" + c.o.uid + "/" + LABEL);
    return { state_before: s, result: "dry-run", code: EXIT.ok };
  }
  const k = c.lc("kickstart", "-k", "gui/" + c.o.uid + "/" + LABEL);
  if (k.code !== 0) {
    c.say("STOP: launchctl kickstart failed (exit " + k.code + ")");
    return { state_before: s, result: "failed", code: EXIT.failed };
  }
  const h = await c.health("any");
  c.say("restarted " + LABEL + "; health " + (h.ok ? "ok, serving " + pageNote(h.page) : "not ok yet"));
  return { state_before: s, result: h.ok ? "restarted" : "failed", health: h, code: h.ok ? EXIT.ok : EXIT.failed };
}

/** Entry point for "nuzehub service ..."; returns the exit code. */
export async function serviceMain(argv, env = process.env, out = (s) => process.stdout.write(s + "\n")) {
  const o = parseServiceArgs(argv, env);
  if (o.error) {
    process.stderr.write("nuzehub service: " + o.error + "\n" + SERVICE_USAGE + "\n");
    return EXIT.usage;
  }
  const c = new Ctx(o, env, out);
  let r;
  try {
    r =
      o.cmd === "install" ? await doInstall(c)
      : o.cmd === "status" ? await doStatus(c)
      : o.cmd === "restart" ? await doRestart(c)
      : o.cmd === "check" ? await doCheck(c)
      : await doRollback(c);
  } catch (e) {
    c.say("STOP: " + (e && e.message ? e.message : String(e)));
    r = { result: "failed", code: EXIT.failed };
  }
  if (o.json) {
    const { code, plist, ...rest } = r;
    out(JSON.stringify({ schema: SCHEMA, command: o.cmd, dry_run: o.dryRun, label: LABEL, legacy_label: LEGACY_LABEL, ...rest, plist_preview: plist, steps: c.steps }));
  }
  return r.code;
}
