/** Stage B7 scheduler child: a separate Node process for the host scheduler tests (browser closed, SIGTERM, SIGKILL, restart).
 *   node --experimental-strip-types child.ts block <dataDir> <nowMs>      start the scheduler; the due run blocks forever after its claim
 *   node --experimental-strip-types child.ts plugin <root> <dataDir> <tickMs>   act like vite preview: an HTTP server + the B7 plugin
 * MIT, David P. Rush <davidprush@gmail.com> */
import { writeSync } from "node:fs";
import { createServer } from "node:http";
import { HostScheduler } from "../../src/lib/youtube/host-scheduler.ts";
// @ts-expect-error JS plugin, as vite.config.ts imports it
import { yttSchedulerPlugin } from "../../scripts/ytt-scheduler-plugin.mjs";

const say = (line: string) => writeSync(1, line + "\n");
const [mode, a, b, c] = process.argv.slice(2);
if (mode === "block") {
  const now = Number(b);
  new HostScheduler({
    dataDir: a,
    env: {},
    now: () => now,
    log: say,
    executor: () => {
      say("claimed");
      return new Promise(() => undefined);
    },
  }).start();
  setInterval(() => undefined, 1 << 30);
} else if (mode === "plugin") {
  const server = createServer((_req, res) => res.end("ok"));
  const plugin = yttSchedulerPlugin({ dataDir: b, tickMs: Number(c), log: say });
  // like vite preview: SIGTERM closes the server (closePreviewServer hooks), then exits
  process.once("SIGTERM", () => {
    server.close();
    plugin.closePreviewServer();
    say("server closed");
    process.exit(0);
  });
  server.listen(0, "127.0.0.1", () => {
    say("listening");
    plugin.configurePreviewServer({ config: { root: a }, httpServer: server });
  });
} else {
  writeSync(2, "unknown mode\n");
  process.exitCode = 2;
}
