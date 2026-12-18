/**
 * nuzehub service check: a read-only look at why NuzeHub may be unable to read its notes folder on macOS.
 *
 * macOS keeps a privacy (TCC) grant per program: Removable Volumes or Full Disk Access for the node that launchd starts.
 * When Homebrew replaces that node binary its code signature changes, the grant stops applying, and reading the notes
 * folder on an external volume fails with EPERM (scandir). This check reports:
 *   - which node launchd uses (from the LaunchAgent plist and its PATH), its real file and its code-signature identifier,
 *   - whether the notes folder (NUZEHUB_VAULT) is on an external volume,
 *   - whether a test readdir of the folder and of its first level works (as this shell, see the note in the output),
 *   - whether the service log mentions EPERM,
 *   - the exact System Settings step when it does not.
 * It only reads: it never changes a TCC grant or any setting, needs no sudo, and prints no environment value except the
 * notes folder path. MIT, David P. Rush.
 */
import { spawnSync } from "node:child_process";
import * as realFs from "node:fs";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { homedir } from "node:os";

/** B15: "~/x" or "~" -> the running user's home; "~otheruser" and every other value stay as written. */
function expandHome(v) {
  if (v === "~") return homedir();
  if (v.startsWith("~/")) return homedir().replace(/\/+$/, "") + v.slice(1);
  return v;
}

export const CHECK_SCHEMA = "nuzehub-tcc-check/1";
const DEFAULT_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

export const isAccessCode = (e) => Boolean(e) && (e.code === "EPERM" || e.code === "EACCES");

/** { external, volume }: a real path under /Volumes/<name>/ is on an external (or other mounted) volume. */
export function externalVolume(realPath, volumesRoot = "/Volumes") {
  const root = volumesRoot.replace(/\/+$/, "") + "/";
  if (!realPath.startsWith(root)) return { external: false, volume: null };
  const name = realPath.slice(root.length).split("/")[0];
  return name ? { external: true, volume: name } : { external: false, volume: null };
}

/** The first executable named node on a PATH string (what #!/usr/bin/env node finds). */
export function firstNodeOnPath(pathValue, fs = realFs) {
  for (const d of String(pathValue || DEFAULT_PATH).split(delimiter)) {
    if (!d || !d.startsWith("/")) continue;
    const f = join(d, "node");
    try {
      fs.accessSync(f, fs.constants.X_OK);
      return f;
    } catch {
      /* not here */
    }
  }
  return null;
}

/** Which node launchd ends up running, from the plist object (plutil JSON). */
export function nodeFromPlist(plist, fs = realFs) {
  const args = Array.isArray(plist && plist.ProgramArguments) ? plist.ProgramArguments.map(String) : [];
  const envVars = (plist && plist.EnvironmentVariables) || {};
  if (args[0] && basename(args[0]) === "node") return { path: args[0], via: "ProgramArguments[0]", launcher: args.join(" ") };
  const onPath = firstNodeOnPath(envVars.PATH, fs);
  return { path: onPath, via: "first node on the plist PATH (what npm and #!/usr/bin/env node start)", launcher: args.join(" ") };
}

/** Parse the stderr text of codesign -dv --verbose=2. */
export function parseCodesign(text) {
  const line = (k) => {
    const m = new RegExp("^" + k + "=(.*)$", "m").exec(text);
    return m ? m[1].trim() : null;
  };
  const flags = /CodeDirectory .*flags=(0x[0-9a-f]+)\(([^)]*)\)/.exec(text);
  return {
    identifier: line("Identifier"),
    format: line("Format"),
    signature: line("Signature"),
    team_identifier: line("TeamIdentifier"),
    cdhash: line("CDHash"),
    flags: flags ? flags[1] + "(" + flags[2] + ")" : null,
    adhoc: /Signature=adhoc/.test(text) || (flags ? /adhoc/.test(flags[2]) : false),
    authority: [...text.matchAll(/^Authority=(.*)$/gm)].map((m) => m[1].trim()),
  };
}

function dotenvValue(text, name) {
  const re = new RegExp("^\\s*(?:export\\s+)?" + name + "\\s*=\\s*(.*)$", "m");
  const m = re.exec(text);
  if (!m) return undefined;
  let v = m[1].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  else v = v.replace(/\s+#.*$/, "");
  return v.trim();
}

/** NUZEHUB_VAULT as the running service sees it: plist environment, then this shell, then .env.local and .env in the app folder. */
export function vaultSetting({ plist, env, root, fs = realFs }) {
  const fromPlist = plist && plist.EnvironmentVariables && plist.EnvironmentVariables.NUZEHUB_VAULT;
  if (fromPlist) return { path: expandHome(String(fromPlist).trim()), source: "the LaunchAgent plist" };
  if (env.NUZEHUB_VAULT) return { path: expandHome(String(env.NUZEHUB_VAULT).trim()), source: "this shell's environment" };
  for (const f of [".env.local", ".env"]) {
    try {
      const v = dotenvValue(fs.readFileSync(join(root, f), "utf8"), "NUZEHUB_VAULT");
      if (v) return { path: expandHome(v), source: f };
    } catch {
      /* no such file */
    }
  }
  return { path: null, source: null };
}

function tryDir(fs, p) {
  try {
    return { ok: true, names: fs.readdirSync(p, { withFileTypes: true }) };
  } catch (e) {
    return { ok: false, code: (e && e.code) || "ERROR", access: isAccessCode(e) };
  }
}

/** A test readdir of the folder and of each folder directly inside it. Reads names only, never file contents. */
export function readTest(vault, fs = realFs) {
  const root = tryDir(fs, vault);
  if (!root.ok) return { root: { ok: false, code: root.code }, first_level: { folders: 0, readable: 0, denied: [], other: [] } };
  const folders = root.names.filter((d) => d.isDirectory() && !d.name.startsWith("."));
  const denied = [];
  const other = [];
  let readable = 0;
  for (const d of folders) {
    const r = tryDir(fs, join(vault, d.name));
    if (r.ok) readable += 1;
    else if (r.access) denied.push(d.name + " (" + r.code + ")");
    else other.push(d.name + " (" + r.code + ")");
  }
  return { root: { ok: true, entries: root.names.length }, first_level: { folders: folders.length, readable, denied, other } };
}

/** The last EPERM line near the end of the service log, or null. Reads at most 128 KB from the end. */
export function logEperm(file, fs = realFs) {
  try {
    const size = fs.statSync(file).size;
    const len = Math.min(size, 131072);
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const hits = buf.toString("utf8").split("\n").filter((l) => /EPERM|operation not permitted/i.test(l));
    return hits.length ? hits[hits.length - 1].slice(0, 200) : null;
  } catch {
    return null;
  }
}

export function fixSteps(nodeReal) {
  const target = nodeReal || "the node binary shown above";
  return [
    "1. Open System Settings → Privacy & Security → Full Disk Access (or Files & Folders → Removable Volumes if node is listed there).",
    "2. Turn the switch ON for this exact file (add it with the + button; in the file chooser press Cmd+Shift+G and paste the path): " + target,
    "3. Restart NuzeHub: nuzehub service restart",
    "4. Run nuzehub service check again. This check never changes the setting itself.",
  ];
}

/**
 * Run the check. o: { plistPaths[], vault?, codesign, plutil, root }, deps: { fs, plutilJson(file), run(cmd,args) } for tests.
 * Returns the report object (also what --json prints).
 */
export function runTccCheck(o, env, deps = {}) {
  const fs = deps.fs || realFs;
  const run = deps.run || ((cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 20000 });
    return { code: r.status === null ? 127 : r.status, out: (r.stdout || "") + (r.stderr || "") };
  });
  const plutilJson = deps.plutilJson || ((file) => {
    const r = run(o.plutil, ["-convert", "json", "-o", "-", file]);
    if (r.code !== 0) return null;
    try {
      return JSON.parse(r.out);
    } catch {
      return null;
    }
  });
  const rep = { schema: CHECK_SCHEMA, read_only: true };
  let plist = null;
  rep.plist = null;
  for (const f of o.plistPaths) {
    if (fs.existsSync(f)) {
      plist = plutilJson(f);
      rep.plist = f;
      if (plist) break;
    }
  }
  rep.plist_read = Boolean(plist);
  rep.service_launch = plist ? (Array.isArray(plist.ProgramArguments) ? plist.ProgramArguments.join(" ") : null) : null;
  const node = plist ? nodeFromPlist(plist, fs) : { path: null, via: "no LaunchAgent plist found", launcher: "" };
  rep.node = { path: node.path, via: node.via, realpath: null, code_signature: null };
  if (node.path) {
    try {
      rep.node.realpath = fs.realpathSync(node.path);
    } catch {
      rep.node.realpath = node.path;
    }
    const sig = run(o.codesign, ["-dv", "--verbose=2", rep.node.realpath]);
    rep.node.code_signature = sig.code === 0 || /Identifier=/.test(sig.out) ? parseCodesign(sig.out) : { error: "codesign could not read it (exit " + sig.code + ")" };
  }
  const v = o.vault ? { path: o.vault, source: "--vault" } : vaultSetting({ plist, env, root: o.root, fs });
  rep.vault = { path: v.path, source: v.source, real: null, external: false, volume: null };
  rep.read_test = null;
  if (v.path) {
    try {
      rep.vault.real = fs.realpathSync(v.path);
    } catch {
      rep.vault.real = v.path;
    }
    const ev = externalVolume(rep.vault.real, o.volumesRoot || "/Volumes");
    rep.vault.external = ev.external;
    rep.vault.volume = ev.volume;
    rep.read_test = readTest(v.path, fs);
  }
  const logFile = plist && (plist.StandardErrorPath || plist.StandardOutPath);
  rep.service_log = logFile ? { file: logFile, last_eperm: logEperm(logFile, fs) } : null;
  const t = rep.read_test;
  const blocked = Boolean(t && (!t.root.ok || t.first_level.denied.length > 0));
  rep.blocked = blocked;
  rep.verdict = !v.path ? "no-vault" : !t ? "no-vault" : blocked ? "blocked" : "readable";
  rep.fix = blocked || (rep.service_log && rep.service_log.last_eperm) ? fixSteps(rep.node.realpath) : [];
  return rep;
}

export function describe(rep) {
  const L = [];
  L.push("NuzeHub notes-folder access check (read-only: changes nothing, needs no sudo)");
  L.push("  LaunchAgent plist: " + (rep.plist ? rep.plist + (rep.plist_read ? "" : " (could not be read)") : "none found"));
  if (rep.service_launch) L.push("  launchd runs: " + rep.service_launch);
  L.push("  node launchd uses: " + (rep.node.path || "not found") + "  [" + rep.node.via + "]");
  if (rep.node.realpath) L.push("  node real file: " + rep.node.realpath);
  const s = rep.node.code_signature;
  if (s && !s.error) L.push("  code signature: identifier=" + (s.identifier || "?") + ", " + (s.adhoc ? "ad-hoc" : "team=" + (s.team_identifier || "?")) + (s.flags ? ", flags=" + s.flags : "") + (s.cdhash ? ", cdhash=" + s.cdhash : ""));
  else if (s) L.push("  code signature: " + s.error);
  if (!rep.vault.path) {
    L.push("  notes folder: NUZEHUB_VAULT is not set (NuzeHub keeps notes in data/instance.json; nothing to check)");
    return L;
  }
  L.push("  notes folder: " + rep.vault.path + "  (from " + rep.vault.source + ")");
  L.push("  on an external volume: " + (rep.vault.external ? "yes (/Volumes/" + rep.vault.volume + ")" : "no"));
  const t = rep.read_test;
  L.push("  readdir of the folder: " + (t.root.ok ? "ok (" + t.root.entries + " entries)" : "DENIED/failed (" + t.root.code + ")"));
  const f = t.first_level;
  L.push("  readdir of the first level: " + f.readable + " of " + f.folders + " folders readable" + (f.denied.length ? "; denied: " + f.denied.join(", ") : "") + (f.other.length ? "; other errors: " + f.other.join(", ") : ""));
  if (rep.service_log) L.push("  service log (" + rep.service_log.file + "): " + (rep.service_log.last_eperm ? "last EPERM line: " + rep.service_log.last_eperm : "no EPERM lines in the last 128 KB"));
  L.push("  note: the read test runs as this terminal, not as launchd. A pass here does not prove launchd's node is allowed; the service log line above and the NuzeHub page itself are the proof.");
  L.push("RESULT: " + (rep.verdict === "blocked" ? "BLOCKED: macOS refused to list the notes folder" : rep.verdict === "readable" ? "READABLE from this shell" + (rep.service_log && rep.service_log.last_eperm ? " (but the service log shows EPERM)" : "") : "nothing to check"));
  if (rep.fix.length) {
    L.push("What to do (in System Settings, by you):");
    for (const x of rep.fix) L.push("  " + x);
  }
  return L;
}
