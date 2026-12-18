#!/usr/bin/env node
/**
 * standalone-smoke: clean-machine smoke check of a built NuzeHub checkout (Stage D6; used by CI after npm run build).
 *
 *   node scripts/standalone-smoke.mjs [--port N] [--json]
 *
 * Starts the built desk exactly like "npm run serve" (vite preview through scripts/with-app-env.mjs) but on loopback and a
 * free port, with a throwaway HOME and none of the optional integration settings (no notes folder, Keychain, brain CLI or
 * YouTube engine override). Checks: the page answers 200, the served script is the one in .vercel/output/static, the
 * "nuzehub health --json" web check is ok, on macOS "nuzehub service install --dry-run" plans NuzeHub's own
 * com.nuzehub.server LaunchAgent and writes nothing, and the throwaway HOME ends with no Second Brain traces.
 * Stops the server afterwards. Exit 0 pass, 1 a check failed, 2 not built / could not start.
 * Pure Node, zero dependencies. MIT, David P. Rush.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATIC = join(ROOT, ".vercel", "output", "static");
const OPTIONAL = /^(NUZEHUB_|SB_|SECOND_BRAIN|BRAIN_|OPS_CENTRE)/;
const argv = process.argv.slice(2);
const json = argv.includes("--json");
const say = (m) => {
  if (!json) console.log(m);
};

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
}

async function get(url) {
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    return { status: r.status, text: await r.text() };
  } catch {
    return { status: 0, text: "" };
  }
}

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push(p.slice(base.length + 1));
  }
  return out;
}

async function main() {
  if (!existsSync(STATIC)) {
    console.error("standalone-smoke: no built desk in .vercel/output/static (run npm run build first)");
    return 2;
  }
  const i = argv.indexOf("--port");
  const port = i >= 0 ? Number(argv[i + 1]) : await freePort();
  const home = mkdtempSync(join(tmpdir(), "nuzehub-smoke-home-"));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!OPTIONAL.test(k)) env[k] = v;
  Object.assign(env, { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share") });
  const checks = {};
  const vite = join(ROOT, "node_modules", ".bin", "vite");
  const srv = spawn(process.execPath, ["scripts/with-app-env.mjs", vite, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let log = "";
  srv.stdout.on("data", (d) => (log += d));
  srv.stderr.on("data", (d) => (log += d));
  const base = "http://127.0.0.1:" + port + "/";
  try {
    let page = { status: 0, text: "" };
    for (let n = 0; n < 300 && !(page.status > 0 && page.status < 500); n++) {
      await new Promise((r) => setTimeout(r, 200));
      page = await get(base);
    }
    checks.page_200 = page.status === 200;
    if (!checks.page_200) {
      console.error("standalone-smoke: the desk did not answer on " + base + " (status " + page.status + ")\n" + log.slice(-2000));
      return 2;
    }
    const scripts = [...page.text.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
    const built = new Set(walk(STATIC).map((p) => "/" + p.split("\\").join("/")));
    checks.served_script_is_the_built_desk = scripts.length > 0 && scripts.every((s) => built.has(s));
    const asset = scripts.length ? await get(new URL(scripts[0], base).href) : { status: 0 };
    checks.served_script_200 = asset.status === 200;
    const health = spawnSync(process.execPath, ["bin/nuzehub.mjs", "health", "--json"], {
      cwd: ROOT,
      env: { ...env, NUZEHUB_OPS_HOST: "airhub", NUZEHUB_OPS_PORT: String(port) },
      encoding: "utf8",
      timeout: 60000,
    });
    let hj = {};
    try {
      hj = JSON.parse(health.stdout.trim());
    } catch {
      hj = {};
    }
    checks.health_json_web_ok = health.status === 0 && (hj.checks || []).some((c) => c.id === "web" && c.status === "ok");
    if (process.platform === "darwin") {
      const dry = spawnSync(process.execPath, ["bin/nuzehub.mjs", "service", "install", "--dry-run", "--json"], {
        cwd: ROOT,
        env: { ...env, NUZEHUB_OPS_PORT: String(port) },
        encoding: "utf8",
        timeout: 120000,
      });
      let dj = {};
      try {
        dj = JSON.parse(dry.stdout.trim().split("\n").pop());
      } catch {
        dj = {};
      }
      const prev = String(dj.plist_preview || "");
      checks.service_dry_run_plans_com_nuzehub_server = dry.status === 0 && dj.result === "dry-run" && prev.includes("<string>com.nuzehub.server</string>");
      checks.service_dry_run_wrote_nothing = !existsSync(join(home, "Library", "LaunchAgents")) && !existsSync(join(home, ".local", "share", "nuzehub"));
    }
    const traces = walk(home).filter((p) => /secondbrain|second-brain|SecondBrain/i.test(p));
    checks.no_second_brain_traces_in_home = traces.length === 0 && !existsSync(join(home, "SecondBrain"));
    checks.server_log_has_no_vault_in_use = !/Second Brain vault:|in the notes folder:/.test(log);
  } finally {
    try {
      process.kill(-srv.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
    await new Promise((r) => setTimeout(r, 800));
    try {
      process.kill(-srv.pid, "SIGKILL");
    } catch {
      /* already gone */
    }
    rmSync(home, { recursive: true, force: true });
  }
  const ok = Object.values(checks).every(Boolean);
  if (json) console.log(JSON.stringify({ verdict: ok ? "PASS" : "FAIL", port, checks }));
  else {
    for (const [k, v] of Object.entries(checks)) say((v ? "  ok   " : "  FAIL ") + k);
    say("standalone-smoke: " + (ok ? "PASS" : "FAIL"));
  }
  return ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error("standalone-smoke: " + (e && e.stack ? e.stack : e));
    process.exit(2);
  },
);
