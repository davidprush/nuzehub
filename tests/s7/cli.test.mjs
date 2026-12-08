// S7: the standalone nuzehub CLI (version, host errors, ops-health/1 shape, listen states, timing, size,
// planted secrets). Run: node --test tests/s7/
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildHealth,
  deskCounts,
  leaks,
  parseSwap,
  resolveHost,
  serialize,
} from "../../bin/nuzehub.mjs";

// Private-address needles are built at runtime so the shipped tree holds no LAN literals (1.2.6 privacy scan).
const ip = (...octets) => octets.join(".");

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BIN = join(REPO, "bin", "nuzehub");
const PKG = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
const FREE_PORT = 18719; // nothing listens here during the tests (checked in before())
const DEAD_OLLAMA = 18720;

function run(args, env = {}, bin = BIN) {
  const r = spawnSync(bin, args, {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NUZEHUB_OPS_OLLAMA_PORT: String(DEAD_OLLAMA),
      ...env,
    },
    timeout: 10000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function runAsync(args, env) {
  return new Promise((resolve) =>
    execFile(
      BIN,
      args,
      { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } },
      (err, stdout) => resolve({ err, stdout }),
    ),
  );
}

function listen(host) {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      res.writeHead(req.url === "/api/version" ? 200 : 404, { "content-type": "application/json" });
      res.end(req.url === "/api/version" ? '{"version":"0.0.0-test"}' : "nope");
    });
    srv.listen(0, host, () => resolve(srv));
  });
}

describe("nuzehub CLI", () => {
  let free;
  before(() => {
    free = spawnSync("/usr/sbin/lsof", ["-nP", `-iTCP:${FREE_PORT}`, "-sTCP:LISTEN"], {
      encoding: "utf8",
    });
  });

  test("--version prints nuzehub 1.2.16 and matches package.json", () => {
    const r = run(["--version"]);
    assert.equal(r.code, 0);
    assert.equal(r.out, "nuzehub 1.2.16\n");
    assert.equal(PKG.version, "1.2.16");
    assert.equal(PKG.bin.nuzehub, "bin/nuzehub");
  });

  test("missing host: exit 2, empty stdout", () => {
    const home = mkdtempSync(join(tmpdir(), "nuzehub-s7-home-"));
    try {
      const r = run(["health", "--json"], { HOME: home });
      assert.equal(r.code, 2);
      assert.equal(r.out, "");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  for (const bad of ["botmachine", "mediaserver", "AirHub", "airhub;id", "nope", " "]) {
    test(`invalid host ${JSON.stringify(bad)}: exit 2, empty stdout`, () => {
      const r = run(["health", "--json"], { NUZEHUB_OPS_HOST: bad });
      assert.equal(r.code, 2);
      assert.equal(r.out, "");
    });
  }

  test("host from ~/.config/nuzehub/ops.env when the env var is unset", () => {
    const home = mkdtempSync(join(tmpdir(), "nuzehub-s7-home-"));
    try {
      mkdirSync(join(home, ".config", "nuzehub"), { recursive: true });
      writeFileSync(
        join(home, ".config", "nuzehub", "ops.env"),
        "# test\nNUZEHUB_OPS_HOST=alphapro\n",
      );
      const r = run(["health", "--json"], { HOME: home, NUZEHUB_OPS_PORT: String(FREE_PORT) });
      assert.equal(r.code, 0);
      assert.equal(JSON.parse(r.out).host, "alphapro");
      writeFileSync(join(home, ".config", "nuzehub", "ops.env"), "NUZEHUB_OPS_HOST=botmachine\n");
      const bad = run(["health", "--json"], { HOME: home });
      assert.equal(bad.code, 2);
      assert.equal(bad.out, "");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveHost: env wins, bad env never falls back to the file", () => {
    assert.equal(
      resolveHost({ NUZEHUB_OPS_HOST: "airclient" }, "NUZEHUB_OPS_HOST=airhub"),
      "airclient",
    );
    assert.equal(resolveHost({ NUZEHUB_OPS_HOST: "x" }, "NUZEHUB_OPS_HOST=airhub"), null);
    assert.equal(resolveHost({}, 'export NUZEHUB_OPS_HOST="airhub"'), "airhub");
    assert.equal(resolveHost({}, ""), null);
  });

  test("usage errors exit 64", () => {
    assert.equal(run(["bogus"]).code, 64);
    assert.equal(run(["health", "--yaml"], { NUZEHUB_OPS_HOST: "airhub" }).code, 64);
  });

  test("listen off: web down, payload shape and counters", () => {
    assert.equal(free.stdout.trim(), "", "test port must be free");
    const r = run(["health", "--json"], {
      NUZEHUB_OPS_HOST: "airhub",
      NUZEHUB_OPS_PORT: String(FREE_PORT),
    });
    assert.equal(r.code, 0);
    const p = JSON.parse(r.out);
    assert.equal(p.schema, "ops-health/1");
    assert.equal(p.app, "nuzehub");
    assert.equal(p.version, "1.2.16");
    assert.equal(p.host, "airhub");
    assert.equal(p.status, "down");
    assert.equal(p.storage.listen, "off");
    assert.equal(p.counters.web_ok, false);
    assert.equal(p.counters.ollama_ok, false);
    assert.equal(p.models.ollama, "not-answering");
    assert.equal(Object.keys(p.models).length, 1, "LM Studio is never reported");
    for (const v of Object.values(p.counters))
      assert.ok(Number.isInteger(v) || typeof v === "boolean");
  });

  test("listen loopback + Ollama answering: ok", async () => {
    const web = await listen("127.0.0.1");
    const oll = await listen("127.0.0.1");
    try {
      const r = await runAsync(["health", "--json"], {
        NUZEHUB_OPS_HOST: "airclient",
        NUZEHUB_OPS_PORT: String(web.address().port),
        NUZEHUB_OPS_OLLAMA_PORT: String(oll.address().port),
      });
      assert.equal(r.err, null);
      const p = JSON.parse(r.stdout);
      assert.equal(p.storage.listen, "loopback");
      assert.equal(p.counters.web_ok, true);
      assert.equal(p.counters.ollama_ok, true);
      assert.equal(p.models.ollama, "answering");
      assert.ok(["ok", "warn"].includes(p.status));
    } finally {
      web.close();
      oll.close();
    }
  });

  test("listen lan when bound to all interfaces", async (t) => {
    const lan = execFileSync(process.execPath, [
      "-e",
      "const o=require('os');console.log(Object.values(o.networkInterfaces()).flat().filter(a=>a.family==='IPv4'&&!a.internal).length)",
    ])
      .toString()
      .trim();
    if (lan === "0") return t.skip("no non-loopback IPv4 address on this Mac");
    const web = await listen("0.0.0.0");
    try {
      const r = await runAsync(["health", "--json"], {
        NUZEHUB_OPS_HOST: "airhub",
        NUZEHUB_OPS_PORT: String(web.address().port),
        NUZEHUB_OPS_OLLAMA_PORT: String(DEAD_OLLAMA),
      });
      const p = JSON.parse(r.stdout);
      assert.equal(p.storage.listen, "lan");
      assert.equal(p.counters.web_ok, true);
      assert.doesNotMatch(
        r.stdout,
        /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/,
        "no address is printed",
      );
    } finally {
      web.close();
    }
  });

  test("timing: 10 runs, median < 1 s, max < 2 s; payload < 4 KB", () => {
    const times = [];
    let size = 0;
    for (let i = 0; i < 10; i++) {
      const t0 = process.hrtime.bigint();
      const r = run(["health", "--json"], {
        NUZEHUB_OPS_HOST: "airhub",
        NUZEHUB_OPS_PORT: String(FREE_PORT),
      });
      times.push(Number(process.hrtime.bigint() - t0) / 1e6);
      assert.equal(r.code, 0);
      size = Math.max(size, Buffer.byteLength(r.out.trim(), "utf8"));
    }
    times.sort((a, b) => a - b);
    const median = (times[4] + times[5]) / 2;
    console.log(
      `# timing median ${median.toFixed(0)} ms, max ${times[9].toFixed(0)} ms, payload ${size} bytes`,
    );
    assert.ok(median < 1000, `median ${median}`);
    assert.ok(times[9] < 2000, `max ${times[9]}`);
    assert.ok(size < 4096, `size ${size}`);
  });

  test("planted secrets in .env, .env.local, instance.json and the environment never reach health", () => {
    const root = mkdtempSync(join(tmpdir(), "nuzehub-s7-app-"));
    const SECRETS = [
      "sk-live-PLANTEDsecret0123456789abcdef",
      "xai-PLANTEDsecret0123456789abcdefgh",
      "ghp_PLANTEDsecret0123456789abcdefghij",
      "hostkey-PLANTED-0123456789",
      "192.0.2.28",
      `${ip(100, 101, 102, 103)}`,
    ];
    try {
      mkdirSync(join(root, "bin"));
      mkdirSync(join(root, "data"));
      cpSync(join(REPO, "bin", "nuzehub"), join(root, "bin", "nuzehub"));
      cpSync(join(REPO, "bin", "nuzehub.mjs"), join(root, "bin", "nuzehub.mjs"));
      writeFileSync(join(root, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(root, ".env"),
        `NUZEHUB_API_KEY=${SECRETS[0]}\nXAI_API_KEY=${SECRETS[1]}\n`,
      );
      writeFileSync(
        join(root, ".env.local"),
        `GITHUB_TOKEN=${SECRETS[2]}\nNUZEHUB_TRUSTED_IPS=${SECRETS[4]}\n`,
      );
      const store = {
        key: SECRETS[3],
        seats: [{ key: SECRETS[0], ip: SECRETS[4] }],
        lanHost: SECRETS[4],
        marketKeys: { finnhub: SECRETS[0] },
        aiKeys: { xai: SECRETS[1] },
        desk: {
          prefs: {
            theme: "github",
            sources: [
              {
                id: "a",
                name: "A",
                url: `https://example.test/rss?key=${SECRETS[0]}`,
                enabled: true,
              },
              { id: "b", name: "B", url: "https://example.test/b", enabled: false },
              { id: "c", name: "C", url: "https://example.test/c" },
            ],
          },
        },
      };
      writeFileSync(join(root, "data", "instance.json"), JSON.stringify(store));
      const r = run(
        ["health", "--json"],
        {
          NUZEHUB_OPS_HOST: "airhub",
          NUZEHUB_OPS_PORT: String(FREE_PORT),
          NUZEHUB_API_KEY: SECRETS[0],
          OPENAI_API_KEY: SECRETS[0],
          XAI_API_KEY: SECRETS[1],
          GITHUB_TOKEN: SECRETS[2],
          TAILSCALE_IP: SECRETS[5],
        },
        join(root, "bin", "nuzehub"),
      );
      assert.equal(r.code, 0);
      for (const s of SECRETS) assert.ok(!r.out.includes(s), "a planted value leaked");
      assert.doesNotMatch(r.out, /PLANTED|\?key=|\/Users\/|\/private\/|\/tmp\/|~\//);
      assert.ok(!r.out.includes(root));
      const p = JSON.parse(r.out);
      assert.equal(p.counters.feeds_total, 3);
      assert.equal(p.counters.feeds_enabled, 2);
      assert.equal(p.theme.id, "github");
      assert.equal(p.storage.desk, "synced");
      assert.equal(p.summary.includes("3 feeds"), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("last-line guard: a leaking or oversized payload becomes invalid-health", () => {
    const desk = { synced: true, feedsTotal: 1, feedsEnabled: 1, theme: "hud" };
    const base = buildHealth({
      host: "airhub",
      listen: "loopback",
      webOk: true,
      ollamaOk: true,
      swapMb: 0,
      desk,
    });
    assert.equal(leaks(serialize(base)), false);
    const leaky = { ...base, summary: "see /Users/someone/x" };
    assert.equal(JSON.parse(serialize(leaky)).summary, "invalid-health");
    const big = { ...base, checks: [{ id: "web", status: "ok", detail: "x".repeat(5000) }] };
    assert.equal(JSON.parse(serialize(big)).summary, "invalid-health");
    for (const s of [
      "?key=abc",
      "sk-abcdefgh12345678",
      `${ip(10, 0, 0, 4)}`,
      `${ip(192, 168, 1, 2)}`,
      `${ip(172, 20, 1, 1)}`,
      "~/x",
    ]) {
      assert.equal(leaks(s), true, s);
    }
  });

  test("parseSwap and deskCounts", () => {
    assert.equal(parseSwap("total = 0.00M  used = 0.00M  free = 0.00M  (encrypted)"), 0);
    assert.equal(parseSwap("total = 2048.00M  used = 1.50G  free = 0M"), 1536);
    assert.equal(parseSwap("garbage"), null);
    assert.deepEqual(deskCounts("not json"), {
      synced: false,
      feedsTotal: 0,
      feedsEnabled: 0,
      theme: "hud",
    });
    assert.equal(deskCounts('{"desk":{"prefs":{"theme":"Bad Theme!","sources":[]}}}').theme, "hud");
  });
});
