import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
// Patches the installed TanStack validator before that package is imported.
import "./scripts/patch-installed-server-fn.mjs";
import "./scripts/patch-request-abort.mjs";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
// @ts-expect-error JS plugin alongside the TS vite config
import { grokPwaPlugin } from "./scripts/grok-pwa-plugin.mjs";
// @ts-expect-error JS plugin alongside the TS vite config
import { yttSchedulerPlugin } from "./scripts/ytt-scheduler-plugin.mjs";
// @ts-expect-error JS plugin alongside the TS vite config
import { appEnvPlugin } from "./scripts/app-env-plugin.mjs";
// @ts-expect-error JS helper alongside the TS vite config
import { announceDesk } from "./scripts/print-desk.mjs";
// @ts-expect-error JS helper alongside the TS vite config
import { patchServerFnValidator } from "./scripts/patch-server-fn-validator.mjs";
import { isMigrationFile } from "./scripts/migration-plan.mjs";

/** The files `src/lib/db.ts` globs — same directory, same non-recursive scope. */
function hasGlobbedMigrations(root: string): boolean {
  try {
    return readdirSync(join(root, "migrations")).some(isMigrationFile);
  } catch {
    return false;
  }
}

/**
 * Finish PGLite bootstrap during dev-server setup (before traffic). Vite awaits
 * async `configureServer` hooks. Production: `src/lib/db` kicks `ensureDbReady`
 * on import.
 *
 * Vite awaiting the hook puts this on time-to-first-render, so an app with no
 * migrations — no schema to apply — skips it entirely rather than paying for a
 * PGLite instance it never queries.
 */
function deskAnnouncePlugin(): Plugin {
  return {
    name: "nuzehub-announce",
    apply: "serve",
    configureServer(server) {
      const http = server.httpServer;
      if (!http) return;
      const print = () => {
        const address = http.address();
        const port = typeof address === "object" && address ? address.port : 8080;
        setTimeout(() => announceDesk(port), 600);
      };
      if (http.listening) print();
      else http.once("listening", print);
    },
  };
}

/**
 * 1.2.11 (B) code split: three-globe and three-render-objects import `three/webgpu` + `three/tsl` statically, which
 * put a 675 kB WebGPU chunk in the client. three-globe uses them only in its heatmaps layer (computeGeoKde) and
 * three-render-objects only with rendererConfig.useWebGPU; NuzeHub uses neither (its "heat" layer is country
 * polygons, rendered with WebGL). Those two imports resolve to an empty stub instead.
 */
function noWebGpuPlugin(): Plugin {
  const ID = "\0nuzehub-no-webgpu";
  return {
    name: "nuzehub-no-webgpu",
    enforce: "pre",
    resolveId(source, importer) {
      if ((source === "three/webgpu" || source === "three/tsl") && importer && /node_modules[\\/](three-globe|three-render-objects)[\\/]/.test(importer)) {
        return source === "three/tsl" ? `${ID}-tsl` : ID;
      }
      return null;
    },
    load(id) {
      if (id === ID) return "export const WebGPURenderer = undefined;\nexport const StorageInstancedBufferAttribute = undefined;\n";
      if (id === `${ID}-tsl`) return "export {};\n";
      return null;
    },
  };
}

function pgliteBootstrapPlugin(): Plugin {
  return {
    name: "app-builder:pglite-bootstrap",
    apply: "serve",
    async configureServer(server) {
      if (!hasGlobbedMigrations(server.config.root)) return;
      try {
        const mod = (await server.ssrLoadModule("/src/lib/db.ts")) as {
          ensureDbReady?: () => Promise<void>;
        };
        if (typeof mod.ensureDbReady === "function") {
          await mod.ensureDbReady();
        }
      } catch (err) {
        console.error("[app-builder] DB bootstrap failed:", err);
        throw err;
      }
    },
  };
}

/**
 * Live-preview OAuth popup — handled HERE so the agent never has to create a
 * `/auth/popup` route (and cannot break it by scaffolding a React page that
 * paints the full app shell in the popup).
 *
 * `signIn` (client.ts) opens `/auth/popup?providerId=…` in a top-level window.
 * This middleware runs before TanStack Start, calls `handleAuthPopupRequest`,
 * and returns the 302 / completion HTML. Deployed apps do not use the popup
 * (full-page OAuth redirect), so `apply: "serve"` is enough.
 */
function authPopupPlugin(): Plugin {
  return {
    name: "app-builder:auth-popup",
    apply: "serve",
    configureServer(server) {
      // Register immediately (not in a returned post-hook) so we run BEFORE
      // TanStack Start / the SPA HTML fallback. A model-authored
      // `src/routes/auth/popup.tsx` React page must never win this path.
      server.middlewares.use(async (req, res, next) => {
        try {
          const rawUrl = req.url ?? "";
          const pathOnly = rawUrl.split("?", 1)[0] ?? "";
          if (pathOnly !== "/auth/popup") {
            next();
            return;
          }
          if ((req.method ?? "GET").toUpperCase() !== "GET") {
            res.statusCode = 405;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            res.end("Method Not Allowed");
            return;
          }

          const host = String(
            req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost:8080",
          );
          const proto = String(
            req.headers["x-forwarded-proto"] ??
              ((req.socket as { encrypted?: boolean } | undefined)?.encrypted ? "https" : "http"),
          );
          const requestHeaders = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (value === undefined) continue;
            if (Array.isArray(value)) {
              for (const v of value) requestHeaders.append(key, v);
            } else {
              requestHeaders.set(key, value);
            }
          }
          // Ensure Host is the public preview host so Better Auth's dynamic
          // baseURL / redirect_uri match the popup origin.
          if (!requestHeaders.has("host")) requestHeaders.set("host", host);

          const request = new Request(`${proto}://${host}${rawUrl}`, {
            method: "GET",
            headers: requestHeaders,
          });

          const mod = (await server.ssrLoadModule("/src/lib/auth/popup.server.ts")) as {
            handleAuthPopupRequest: (req: Request) => Promise<Response>;
          };
          const response = await mod.handleAuthPopupRequest(request);

          res.statusCode = response.status;
          // Preserve multiple Set-Cookie headers (OAuth state + session).
          const setCookies =
            typeof response.headers.getSetCookie === "function"
              ? response.headers.getSetCookie()
              : [];
          response.headers.forEach((value, key) => {
            if (key.toLowerCase() === "set-cookie") return;
            res.setHeader(key, value);
          });
          for (const cookie of setCookies) {
            res.appendHeader("set-cookie", cookie);
          }
          const body = Buffer.from(await response.arrayBuffer());
          res.end(body);
        } catch (err) {
          console.error("[app-builder] /auth/popup handler failed:", err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            res.end("auth popup failed");
          }
        }
      });
    },
  };
}

/** 1.2.14: same names as server.allowedHosts (kept as its own constant so that line stays the only literal one). */
const PREVIEW_ALLOWED_HOSTS = ["airhub.local", ".local"];

// `0.0.0.0:8080` is the live-preview contract — don't change host/port.
// The dev server starts once `src/router.tsx` and `src/routes/` exist — see
// AGENTS.md § "First scaffold".
export default defineConfig(({ command, isPreview }) => ({
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
    allowedHosts: ["airhub.local", ".local"],
    watch: { ignored: ["**/data/**"] },
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
    // 1.2.14: AirHub serves the built bundle (`npm run serve`, vite preview on 0.0.0.0:8080) instead of the dev
    // server, so the LAN names the dev server allows must be allowed here too.
    allowedHosts: PREVIEW_ALLOWED_HOSTS,
  },
  resolve: { tsconfigPaths: true },
  // 1.2.11 (B) code split: the lazy globe chunk was 1.9 MB (three + globe.gl + h3 + d3 in one file). Split the client's
  // vendor code by package so no client chunk is over 500 kB (tests/build/chunks-1.2.11.test.mjs checks the build).
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                { name: "three-core", test: /node_modules[\\/]three[\\/]build[\\/]three\.core/, priority: 40 },
                { name: "three", test: /node_modules[\\/]three[\\/]/, priority: 35 },
                { name: "h3", test: /node_modules[\\/]h3-js[\\/]/, priority: 30 },
                { name: "globe-libs", test: /node_modules[\\/](three-globe|globe\.gl|react-globe\.gl|three-render-objects|kapsule|three-[a-z-]+|frame-ticker|@tweenjs|polished|float-tooltip|accessor-fn|data-bind-mapper|tinycolor2)[\\/]/, priority: 25 },
                { name: "d3", test: /node_modules[\\/](d3-[a-z-]+|delaunator|robust-predicates|earcut|internmap|index-array-by|yaot|lodash-es)[\\/]/, priority: 20 },
                { name: "react-vendor", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 15 },
              ],
            },
          },
        },
      },
    },
  },
  plugins: [
    noWebGpuPlugin(),
    deskAnnouncePlugin(),
    pgliteBootstrapPlugin(),
    // Before tanstackStart so /auth/popup never falls through to the SPA.
    authPopupPlugin(),
    // Dev-only /__app-env, read by scripts/check-auth-invariant.mjs.
    appEnvPlugin(),
    // PWA head + ?install=1 tutorial page; runs before Start/Nitro.
    grokPwaPlugin(),
    // Stage B7: YTT host-side scheduler (shadow mode) in the server process; server hooks only, no bundle change.
    yttSchedulerPlugin(),
    tailwindcss(),
    ...patchServerFnValidator(tanstackStart()),
    ...(command === "build" || isPreview
      ? [
          nitro({
            preset: "vercel",
            // Auto-registers server/middleware/* (the PWA install page +
            // manifest + head-tag middleware). Nitro v3 defaults serverDir to
            // false, so removing this silently unwires /?install=1 on deploys.
            serverDir: "./server",
          }),
        ]
      : []),
    viteReact(),
  ],
}));
