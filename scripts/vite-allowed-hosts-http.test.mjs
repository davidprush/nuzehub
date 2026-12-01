// Local-only proof: a Vite dev server with the official allowedHosts array accepts
// Host: airhub.local and a sample *.local name, and rejects a non-.local host.
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createServer } from "vite";

const getStatus = (port, host) =>
  new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path: "/", headers: { Host: host } },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      },
    );
    req.on("error", reject);
    req.end();
  });

test("Vite dev server allows airhub.local and a *.local name, rejects a non-.local host", async () => {
  const root = await mkdtemp(join(tmpdir(), "nuze-125-vite-http-"));
  await writeFile(join(root, "index.html"), "<!doctype html><title>ok</title>ok\n");
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: false,
      allowedHosts: ["airhub.local", ".local"],
    },
  });
  try {
    await server.listen();
    const addr = server.httpServer?.address();
    assert.ok(addr && typeof addr === "object" && addr.port, "vite listened on a local port");
    const port = addr.port;
    assert.equal(await getStatus(port, "airhub.local"), 200);
    assert.equal(await getStatus(port, "desk.local"), 200);
    assert.equal(await getStatus(port, "evil.example"), 403);
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});
