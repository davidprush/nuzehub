#!/usr/bin/env node
/**
 * repo-hygiene: privacy and secret scan of every file git tracks (or would track) in this repo (Stage D6).
 *
 *   node scripts/repo-hygiene.mjs [--root DIR] [--json]
 *
 * Exit 0: zero findings. Exit 1: findings (each printed as file:line, the rule and a redacted match). Exit 2: error
 * (for example git is not installed). The file list comes from git, so .gitignore is honoured exactly: inside a clone it
 * is "git ls-files --cached --others --exclude-standard"; in a plain folder a throwaway index outside the folder is used,
 * so the scan never writes into the tree. Text files are scanned line by line; text entries inside .zip files are scanned
 * too, and so are the strings inside the small SQLite test fixtures; other binary files (images, fonts) are counted and skipped.
 *
 * Rules: private keys, provider API keys and tokens, URLs carrying a key/token query value, bearer tokens, private,
 * CGNAT (Tailscale) and link-local IPv4 addresses, MAC addresses, street addresses, hardcoded home-folder paths of the
 * owner's Macs, and secret-bearing files (.env, *.pem, *.key, SSH keys, data/instance.json, SQLite databases outside fixtures/).
 * Known fakes used by unit tests are listed in ALLOW with the reason; nothing else is ever excused.
 *
 * Pure Node, zero dependencies, never prints a full secret. MIT, David P. Rush.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const HOME_USER = "da" + "vid"; // the owner's macOS account name, split so this file never matches its own rule

export const RULES = [
  { id: "private-key", label: "private key block", re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/ },
  {
    id: "api-key",
    label: "provider API key or token",
    re: /(?<![A-Za-z0-9_-])(?:sk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{20,}|xai-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,}|hf_[A-Za-z0-9]{30,}|glpat-[A-Za-z0-9_-]{20,}|tskey-[A-Za-z0-9-]{20,}|ya29\.[A-Za-z0-9_-]{20,})/,
  },
  { id: "key-url", label: "URL with a key or token value", re: /[?&](?:api[_-]?key|apikey|key|token|access_token|auth|secret|password)=[A-Za-z0-9_.~%+/-]{8,}/i },
  { id: "bearer", label: "bearer token", re: /\bBearer\s+[A-Za-z0-9_.~+/-]{20,}=*/ },
  {
    id: "private-ip",
    label: "private, CGNAT or link-local IPv4 address",
    re: /(?<![\d.])(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|169\.254)\.\d{1,3}\.\d{1,3}(?![\d.]*\d)/,
  },
  { id: "mac-address", label: "MAC address", re: /(?<![0-9A-Fa-f:-])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![0-9A-Fa-f:-])/ },
  {
    id: "street-address",
    label: "street address",
    re: /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Court|Ct|Boulevard|Blvd|Terrace|Circle|Cir|Parkway|Pkwy|Highway|Hwy)\b\.?(?!\w)/,
  },
  { id: "home-path", label: "hardcoded home folder of the owner's Macs", re: new RegExp("/(?:Users|home)/" + HOME_USER + "(?![A-Za-z0-9_])", "i") },
];

/** Secret-bearing file names that must never be tracked (path relative to the repo root, "/" separators). */
export const FILE_RULES = [
  { id: "env-file", label: ".env file with real settings", test: (p) => /(^|\/)\.env(\.[^/]*)?$/.test(p) && !/(^|\/)\.env\.example$/.test(p) },
  { id: "key-file", label: "key or certificate file", test: (p) => /\.(pem|key|p12|pfx)$/i.test(p) || /(^|\/)id_(rsa|ed25519|ecdsa|dsa)[^/]*$/.test(p) },
  { id: "instance-file", label: "runtime data/instance.json (host key, seats, saved API keys)", test: (p) => /^data\/instance(\.[^/]*)?\.json$/.test(p) && p !== "data/instance.example.json" },
  { id: "database-file", label: "SQLite database outside fixtures/", test: (p) => /\.sqlite\d?(-wal|-shm)?$|\.db$/i.test(p) && !/^fixtures\//.test(p) },
];

/** Known, deliberate fakes in unit tests (and the historical patches that added them). Exact value, exact files. */
export const ALLOW = [
  { rule: "api-key", value: "sk-test-" + "SECRET-1234567890", files: ["src/lib/desk/cloud-llm.test.ts", "history/nuzehub-cloud-models.patch", "history/nuzehub-hud.patch"], reason: "fake OpenAI-style key in the cloud-model routing unit test" },
  { rule: "api-key", value: "sk-ant-" + "invalid-test-key", files: ["src/lib/desk/cloud-llm.test.ts", "history/nuzehub-cloud-models.patch", "history/nuzehub-hud.patch"], reason: "fake Anthropic key in the 401 classification unit test" },
  { rule: "key-url", value: "?key=" + "AIzaSyA1234567890123456789012345", files: ["src/lib/youtube/cooldown.test.ts"], reason: "fake key the redaction unit test proves is scrubbed" },
  { rule: "key-url", value: "&access_token=" + "ya29.abcDEF-123", files: ["src/lib/youtube/cooldown.test.ts"], reason: "fake OAuth token the redaction unit test proves is scrubbed" },
  { rule: "private-ip", value: "172.17." + "154.217", files: ["inkdesk.zip!inkdesk/scripts/grok-pwa-plugin.test.mjs"], reason: "Docker bridge example host in the legacy inkdesk scaffold's unit test" },
  { rule: "key-url", value: "?key=" + "SECRET123", files: ["src/lib/youtube/rss-discovery.test.ts"], reason: "fake key the redaction unit test proves is scrubbed" },
  { rule: "home-path", value: "/Users/" + HOME_USER, files: ["scripts/nuzehub-service.test.mjs"], reason: "test title of the D4 case that asserts the plist has no such path" },
];

const MAX_TEXT_BYTES = 8 * 1024 * 1024;

/** A match with the middle hidden, so a real secret is never echoed in full. */
export function redact(s) {
  const t = String(s);
  return t.length <= 10 ? t.slice(0, 3) + "…" : t.slice(0, 6) + "…" + t.slice(-2);
}

function allowed(rule, value, file) {
  return ALLOW.find((a) => a.rule === rule && a.value === value && a.files.includes(file)) || null;
}

/** Findings in one text: [{ rule, label, file, line, match }] plus the allowed ones separately. */
export function scanText(text, file = "<text>") {
  const findings = [];
  const excused = [];
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    for (const r of RULES) {
      const re = new RegExp(r.re.source, r.re.flags.includes("g") ? r.re.flags : r.re.flags + "g");
      for (const m of line.matchAll(re)) {
        const hit = { rule: r.id, label: r.label, file, line: i + 1, match: m[0] };
        const a = allowed(r.id, m[0], file);
        if (a) excused.push({ ...hit, reason: a.reason });
        else findings.push(hit);
      }
    }
  }
  return { findings, excused };
}

/** File-name findings for one repo-relative path. */
export function scanPath(p) {
  return FILE_RULES.filter((r) => r.test(p)).map((r) => ({ rule: r.id, label: r.label, file: p, line: 0, match: p }));
}

export function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

/** Entries of a .zip buffer: [{ name, data }] (stored and deflated entries; others are reported with data null). */
export function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip file (no end of central directory)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad zip central directory");
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const loc = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    p += 46 + nlen + xlen + clen;
    if (name.endsWith("/")) continue;
    const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
    const raw = buf.subarray(start, start + csize);
    let data = null;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    out.push({ name, data });
  }
  return out;
}

/** The repo's file list from git (tracked plus untracked-but-not-ignored), relative paths with "/" separators. */
export function listRepoFiles(root, git = "git") {
  const abs = realpathSync(resolve(root));
  let top = "";
  try {
    top = execFileSync(git, ["-C", abs, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    top = "";
  }
  if (top && realpathSync(top) === abs) {
    const out = execFileSync(git, ["-C", abs, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { maxBuffer: 64 << 20 });
    return { how: "git ls-files (repo)", files: [...new Set(out.toString("utf8").split("\0").filter(Boolean))].sort() };
  }
  const gd = mkdtempSync(join(tmpdir(), "repo-hygiene-"));
  try {
    execFileSync(git, ["--git-dir=" + join(gd, "g"), "init", "-q"], { stdio: "ignore" });
    const out = execFileSync(git, ["--git-dir=" + join(gd, "g"), "--work-tree=" + abs, "ls-files", "-z", "--others", "--exclude-standard"], { cwd: abs, maxBuffer: 64 << 20 });
    return { how: "git ls-files (throwaway index outside the folder)", files: out.toString("utf8").split("\0").filter(Boolean).sort() };
  } finally {
    rmSync(gd, { recursive: true, force: true });
  }
}

/** Scan a repo: { root, how, files, text_files, binary_files, zip_entries, findings, excused }. */
export function scanRepo(root, opts = {}) {
  const { how, files } = listRepoFiles(root, opts.git);
  const res = { root: resolve(root), how, files: files.length, text_files: 0, binary_files: 0, sqlite_files_scanned: 0, zip_entries: 0, zip_binary_entries: 0, findings: [], excused: [] };
  const add = (r) => {
    res.findings.push(...r.findings);
    res.excused.push(...r.excused);
  };
  for (const f of files) {
    res.findings.push(...scanPath(f));
    const full = join(root, f);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue; // listed but deleted in the working tree
    }
    if (!st.isFile()) continue;
    const buf = readFileSync(full);
    if (/\.zip$/i.test(f)) {
      for (const e of zipEntries(buf)) {
        const name = f + "!" + e.name;
        res.findings.push(...scanPath(e.name).map((x) => ({ ...x, file: name })));
        if (!e.data || isBinary(e.data) || e.data.length > MAX_TEXT_BYTES) {
          res.zip_binary_entries++;
          continue;
        }
        res.zip_entries++;
        add(scanText(e.data.toString("utf8"), name));
      }
      continue;
    }
    if (/\.(sqlite\d?|db)$/i.test(f) && buf.length <= MAX_TEXT_BYTES) {
      // test-fixture databases: every string inside them is scanned (byte for byte as Latin-1)
      res.sqlite_files_scanned++;
      add(scanText(buf.toString("latin1"), f));
      continue;
    }
    if (isBinary(buf) || buf.length > MAX_TEXT_BYTES) {
      res.binary_files++;
      continue;
    }
    res.text_files++;
    add(scanText(buf.toString("utf8"), f));
  }
  return res;
}

function main(argv) {
  const json = argv.includes("--json");
  const i = argv.indexOf("--root");
  const root = i >= 0 ? argv[i + 1] : join(dirname(fileURLToPath(import.meta.url)), "..");
  let res;
  try {
    res = scanRepo(root);
  } catch (e) {
    console.error("repo-hygiene: " + (e && e.message ? e.message : e));
    return 2;
  }
  const pub = (h) => ({ rule: h.rule, file: h.file, line: h.line, match: redact(h.match), ...(h.reason ? { reason: h.reason } : {}) });
  if (json) {
    console.log(JSON.stringify({ ...res, root: undefined, findings: res.findings.map(pub), excused: res.excused.map(pub), verdict: res.findings.length ? "FAIL" : "PASS" }));
  } else {
    console.log("repo-hygiene: " + res.files + " files (" + res.how + "): " + res.text_files + " text, " + res.sqlite_files_scanned + " SQLite fixtures, " + res.binary_files + " binary, " + res.zip_entries + " zip text entries");
    for (const h of res.excused) console.log("  allowed  " + h.file + ":" + h.line + "  " + h.rule + "  " + redact(h.match) + "  (" + h.reason + ")");
    for (const h of res.findings) console.log("  FINDING  " + h.file + ":" + h.line + "  " + h.rule + "  " + redact(h.match) + "  (" + h.label + ")");
    console.log(res.findings.length ? "repo-hygiene: FAIL, " + res.findings.length + " finding(s)" : "repo-hygiene: PASS, 0 findings");
  }
  return res.findings.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
