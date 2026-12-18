#!/usr/bin/env node
/**
 * nuzehub: the standalone NuzeHub command for Ops Centre (S7, versioned with the desk).
 *
 *   nuzehub --version        -> "nuzehub 1.2.2"
 *   nuzehub health           -> one human line
 *   nuzehub health --json    -> one ops-health/1 object (< 4 KB; with the YouTube status fields of Stage E1, see
 *                               docs/STATUS-INTERFACE.md and bin/nuzehub-youtube.mjs)
 *   nuzehub service ...      -> NuzeHub's own LaunchAgent com.nuzehub.server (bin/nuzehub-service.mjs, Stage D4)
 *
 * Pure Node with zero dependencies: it never imports ops-core or ops-agent, never opens a listening socket,
 * never reads .env files and never prints a key, token, address or local path. It only reads counts from
 * data/instance.json and probes 127.0.0.1 (the web desk and Ollama; LM Studio is never probed, so a missing
 * LM Studio is never an error).
 *
 * Host id: NUZEHUB_OPS_HOST (airhub | alphapro | airclient), else the same line in ~/.config/nuzehub/ops.env.
 * Unset or invalid: exit 2 with empty stdout.
 */
import { execFile } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { homedir, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION = "1.3.5";
export const APP = "nuzehub";
export const HOSTS = ["airhub", "alphapro", "airclient"];
export const MAX_BYTES = 4096;
export const EXIT_HOST = 2;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DESK_MAX_BYTES = 32 * 1024 * 1024;
const WEB_TIMEOUT_MS = 700;
const LAN_TIMEOUT_MS = 300;
const OLLAMA_TIMEOUT_MS = 500;

/** A port from the environment (test hook), or the default. */
export function portFrom(value, fallback) {
  if (typeof value !== "string" || !/^\d{1,5}$/.test(value)) return fallback;
  const n = Number(value);
  return n >= 1 && n <= 65535 ? n : fallback;
}

/** The Ops Centre host id, or null when unset or not one of HOSTS. Never falls back from a bad env value. */
export function resolveHost(env = process.env, configText = undefined) {
  const raw = env.NUZEHUB_OPS_HOST;
  if (raw !== undefined && raw !== "") return HOSTS.includes(raw.trim()) ? raw.trim() : null;
  let text = configText;
  if (text === undefined) {
    try {
      text = readFileSync(join(homedir(), ".config", "nuzehub", "ops.env"), "utf8");
    } catch {
      return null;
    }
  }
  let value = null;
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?NUZEHUB_OPS_HOST\s*=\s*["']?([A-Za-z0-9-]*)["']?\s*$/.exec(line);
    if (m) value = m[1];
  }
  return value && HOSTS.includes(value) ? value : null;
}

/** GET one path; resolves { connected, status } and never rejects. The body is never read. */
export function httpProbe(host, port, path, timeoutMs) {
  return new Promise((resolve) => {
    let connected = false;
    let done = false;
    const finish = (status) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.destroy();
      resolve({ connected, status });
    };
    const req = request({
      host,
      port,
      path,
      method: "GET",
      agent: false,
      headers: { connection: "close" },
    });
    const timer = setTimeout(() => finish(0), timeoutMs);
    req.on("socket", (socket) => socket.on("connect", () => (connected = true)));
    req.on("response", (res) => {
      res.resume();
      finish(res.statusCode || 0);
    });
    req.on("error", () => finish(0));
    req.end();
  });
}

/** TCP connect only; resolves true when something accepts. */
export function tcpProbe(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const finish = (ok) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

/** This Mac's own non-loopback IPv4 addresses (used only to test whether the desk listens beyond loopback). */
export function ownLanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) if (a && a.family === "IPv4" && !a.internal) out.push(a.address);
  }
  return out;
}

/** Swap used in MB from `sysctl -n vm.swapusage`, or null when unknown (never invented). */
export function parseSwap(text) {
  const m = /used\s*=\s*([0-9]+(?:\.[0-9]+)?)([KMG])/.exec(String(text || ""));
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "G" ? n * 1024 : m[2] === "K" ? n / 1024 : n;
}

function readSwap() {
  return new Promise((resolve) => {
    execFile("/usr/sbin/sysctl", ["-n", "vm.swapusage"], { timeout: 500 }, (err, stdout) =>
      resolve(err ? null : parseSwap(stdout)),
    );
  });
}

export function swapGuard(mb) {
  if (mb === null) return null;
  if (mb >= 1024) return "stop";
  if (mb >= 512) return "warn";
  return "ok";
}

/** Counts (and the theme id) from the synced desk. Keys, addresses and texts are never kept. */
export function deskCounts(text) {
  const out = { synced: false, feedsTotal: 0, feedsEnabled: 0, theme: "hud" };
  let store;
  try {
    store = JSON.parse(text);
  } catch {
    return out;
  }
  const desk = store && typeof store === "object" ? store.desk : null;
  if (!desk || typeof desk !== "object") return out;
  out.synced = true;
  const prefs = desk.prefs && typeof desk.prefs === "object" ? desk.prefs : desk;
  const sources = Array.isArray(prefs.sources) ? prefs.sources : [];
  out.feedsTotal = sources.length;
  out.feedsEnabled = sources.filter(
    (s) => s && typeof s === "object" && s.enabled !== false,
  ).length;
  if (typeof prefs.theme === "string" && /^[a-z0-9-]{1,64}$/.test(prefs.theme))
    out.theme = prefs.theme;
  return out;
}

function readDesk(root) {
  const file = join(root, "data", "instance.json");
  try {
    if (statSync(file).size > DESK_MAX_BYTES) return { ...deskCounts("{}"), synced: false };
    return deskCounts(readFileSync(file, "utf8"));
  } catch {
    return deskCounts("{}");
  }
}

const LEAK_PATTERNS = [
  /\?key=/i,
  /\b(?:sk|pk|rk|xai|ghp|gho|ghs|hf|glpat)[-_][A-Za-z0-9_-]{8,}/,
  /\b(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/,
  /\b(?:192\.168|169\.254)\.\d{1,3}\.\d{1,3}\b/,
  /\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/,
  /\b(?:fd|fc)[0-9a-f]{2}:[0-9a-f:]+/i,
  /\/(?:Users|home|Volumes|private|tmp|var|opt)\//,
  /~\//,
  /\b[A-Za-z0-9+/_-]{32,}\b/,
];

/** True when the serialized payload looks like it carries a secret, an address or a path. */
export function leaks(text) {
  return LEAK_PATTERNS.some((re) => re.test(text));
}

function unknownPayload(host, reason) {
  return {
    schema: "ops-health/1",
    app: APP,
    version: VERSION,
    host,
    checked_at: new Date().toISOString(),
    status: "unknown",
    summary: "invalid-health",
    theme: { id: "unknown", source: "unknown" },
    resources: { swap_used_mb: null, swap_guard: null, rss_mb: null },
    checks: [{ id: "invalid-health", status: "unknown", detail: reason }],
  };
}

const RANK = { down: 3, warn: 2, ok: 1, unknown: 0 };

/** Build the ops-health/1 object from probe results (pure; no I/O). */
export function buildHealth({ host, listen, webOk, ollamaOk, swapMb, desk, youtube, now = new Date() }) {
  const guard = swapGuard(swapMb);
  const checks = [
    {
      id: "web",
      status: webOk ? "ok" : "down",
      detail:
        listen === "off" ? "not listening" : webOk ? `answering on ${listen}` : "not answering",
    },
    {
      id: "ollama",
      status: ollamaOk ? "ok" : "warn",
      detail: ollamaOk ? "answering" : "not answering",
    },
    { id: "swap", status: guard === null ? "unknown" : guard === "ok" ? "ok" : "warn" },
    { id: "desk", status: "ok", detail: desk.synced ? "synced" : "not synced yet" },
  ];
  let status = "unknown";
  for (const c of checks) if (RANK[c.status] > RANK[status]) status = c.status;
  const summary =
    `web ${webOk ? "answering" : "down"} (${listen}), ${desk.feedsTotal} feeds, Ollama ${
      ollamaOk ? "answering" : "not answering"
    }`.slice(0, 80);
  const payload = {
    schema: "ops-health/1",
    app: APP,
    version: VERSION,
    host,
    checked_at: now.toISOString(),
    status,
    summary,
    theme: { id: desk.theme, source: `${APP} ${VERSION}` },
    resources: {
      swap_used_mb: swapMb === null ? null : Math.round(swapMb * 100) / 100,
      swap_guard: guard,
      rss_mb: null,
    },
    models: { ollama: ollamaOk ? "answering" : "not-answering" },
    checks,
    counters: {
      feeds: desk.feedsTotal,
      feeds_total: desk.feedsTotal,
      feeds_enabled: desk.feedsEnabled,
      web_ok: webOk,
      ollama_ok: ollamaOk,
      listening: listen !== "off",
    },
    storage: { listen, desk: desk.synced ? "synced" : "not-synced" },
  };
  // Stage E1: the YouTube status fields (counters yt_*, storage yt_*, and the ops-health/1 last_run). Additive only: every
  // field above is exactly as before, and nothing here changes status, summary or the checks.
  if (youtube) {
    Object.assign(payload.counters, youtube.counters);
    Object.assign(payload.storage, youtube.storage);
    if (youtube.last_run) payload.last_run = youtube.last_run;
  }
  return payload;
}

/** Serialize with the last-line guards: size under 4 KB and nothing secret-, address- or path-like. */
export function serialize(payload) {
  const text = JSON.stringify(payload);
  if (Buffer.byteLength(text, "utf8") >= MAX_BYTES)
    return JSON.stringify(unknownPayload(payload.host, "oversized"));
  if (leaks(text)) return JSON.stringify(unknownPayload(payload.host, "redacted"));
  return text;
}

/** The YouTube status fields (Stage E1), or undefined when the module is missing or fails: health then reports as before. */
async function readYoutubeFields(root, env) {
  try {
    const mod = await import("./nuzehub-youtube.mjs");
    return mod.youtubeFields(await mod.readYoutube(root, env));
  } catch {
    return undefined;
  }
}

/** Probe the desk and Ollama on this Mac (loopback only, plus this Mac's own addresses for the listen state). */
export async function collect(host, env = process.env, root = ROOT) {
  const webPort = portFrom(env.NUZEHUB_OPS_PORT, 8080);
  const ollamaPort = portFrom(env.NUZEHUB_OPS_OLLAMA_PORT, 11434);
  const lanAddrs = ownLanAddresses();
  const [web, lanHits, ollama, swapMb] = await Promise.all([
    httpProbe("127.0.0.1", webPort, "/favicon.ico", WEB_TIMEOUT_MS),
    Promise.all(lanAddrs.map((a) => tcpProbe(a, webPort, LAN_TIMEOUT_MS))),
    httpProbe("127.0.0.1", ollamaPort, "/api/version", OLLAMA_TIMEOUT_MS),
    readSwap(),
  ]);
  const lanOpen = lanHits.some(Boolean);
  const listen = lanOpen ? "lan" : web.connected ? "loopback" : "off";
  let webOk = web.status >= 200 && web.status < 500;
  if (!web.connected && lanOpen) {
    const i = lanHits.indexOf(true);
    const viaLan = await httpProbe(lanAddrs[i], webPort, "/favicon.ico", WEB_TIMEOUT_MS);
    webOk = viaLan.status >= 200 && viaLan.status < 500;
  }
  return buildHealth({
    host,
    listen,
    webOk,
    ollamaOk: ollama.status === 200,
    swapMb,
    desk: readDesk(root),
    youtube: await readYoutubeFields(root, env),
  });
}

const USAGE = "usage: nuzehub --version | nuzehub health [--json] | nuzehub service install|rollback|uninstall|status|restart|check";

export async function main(argv = process.argv.slice(2), env = process.env) {
  const out = (s) => process.stdout.write(`${s}\n`);
  if (argv.length === 1 && (argv[0] === "--version" || argv[0] === "-V")) {
    out(`nuzehub ${VERSION}`);
    return 0;
  }
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    out(USAGE);
    return 0;
  }
  if (argv[0] === "service") {
    const { serviceMain } = await import("./nuzehub-service.mjs");
    return serviceMain(argv.slice(1), env);
  }
  if (argv[0] !== "health" || argv.length > 2 || (argv.length === 2 && argv[1] !== "--json")) {
    process.stderr.write(`${USAGE}\n`);
    return 64;
  }
  const host = resolveHost(env);
  if (!host) {
    process.stderr.write(
      "nuzehub: set NUZEHUB_OPS_HOST to airhub, alphapro or airclient (or put it in the NuzeHub ops.env)\n",
    );
    return EXIT_HOST;
  }
  const payload = await collect(host, env);
  if (argv[1] === "--json") {
    out(serialize(payload));
  } else {
    const c = payload.counters;
    out(
      `nuzehub ${VERSION} on ${host}: ${payload.status} · web ${c.web_ok ? "answering" : "down"} (${
        payload.storage.listen
      }) · ${c.feeds_total} feeds (${c.feeds_enabled} on) · Ollama ${c.ollama_ok ? "answering" : "not answering"}`,
    );
  }
  return 0;
}

const invoked = process.argv[1] ? fileURLToPath(import.meta.url) === process.argv[1] : false;
if (invoked || process.env.NUZEHUB_CLI_ENTRY === "1") {
  main().then((code) => {
    process.exitCode = code;
  });
}
