/**
 * Modular Plan Stage B7: starts YTT's host-side scheduler inside NuzeHub's Node server process (vite preview, which AirHub's
 * LaunchAgent runs as npm run serve, and the dev server), and stops it when the server closes. Server hooks only: the client
 * bundle and the built server functions are not changed by this plugin.
 *
 * The scheduler module is loaded at run time from src/lib/youtube/host-scheduler.ts (Node runs TypeScript directly from 23.6;
 * NuzeHub's Macs run Node 26). If it cannot load, one log line says so and the desk runs exactly as before.
 * Shadow mode is the default; NUZEHUB_YTT_SCHEDULER=off switches it off. MIT, David P. Rush <davidprush@gmail.com>
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** @param {{ tickMs?: number, dataDir?: string, log?: (line: string) => void }} [options] tests only; NuzeHub passes none */
export function yttSchedulerPlugin(options = {}) {
  /** @type {{ stop(): void } | null} */
  let scheduler = null;
  let stopped = false;
  const log = options.log ?? ((line) => console.log(line));
  const stop = () => {
    stopped = true;
    const s = scheduler;
    scheduler = null;
    s?.stop();
  };
  const start = async (root, httpServer) => {
    if (scheduler || stopped) return;
    httpServer?.once?.("close", stop);
    try {
      const mod = await import(pathToFileURL(join(root, "src", "lib", "youtube", "host-scheduler.ts")).href);
      if (stopped) return;
      scheduler = mod.startHostScheduler({ dataDir: options.dataDir ?? join(process.cwd(), "data"), tickMs: options.tickMs, log });
    } catch (err) {
      log("[nuzehub] YTT scheduler: not started (" + String(err?.message || err).split("\n")[0].slice(0, 160) + "); the desk runs as before");
    }
  };
  return {
    name: "nuzehub-ytt-scheduler",
    configurePreviewServer(server) {
      void start(server.config.root, server.httpServer);
    },
    closePreviewServer() {
      stop();
    },
    configureServer(server) {
      void start(server.config.root, server.httpServer);
    },
  };
}
