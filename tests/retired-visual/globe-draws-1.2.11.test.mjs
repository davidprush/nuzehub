// 1.2.11 speed: the globe issues ZERO WebGL draw calls over 2 s while the Settings modal covers it, and still draws
// on the Ops desk (the idle spin keeps going). 1.2.10 fails: its render loop never paused (30k-48k draws per 2 s
// under Settings). Point NUZEHUB_YTE_BASELINE_URL at a 1.2.10 preview to log NUZEHUB_1_2_10_GLOBE_DRAWS_UNDER_SETTINGS.
// Needs a loopback preview with the synthetic fetch preload: NUZEHUB_YTE_LAYOUT_URL or NUZEHUB_YTE_URL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const BASELINE = process.env.NUZEHUB_YTE_BASELINE_URL || "";
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

function hookDraws() {
  window.__draws = 0;
  const names = ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements", "multiDrawArraysWEBGL", "multiDrawElementsWEBGL"];
  for (const proto of [globalThis.WebGLRenderingContext?.prototype, globalThis.WebGL2RenderingContext?.prototype]) {
    if (!proto) continue;
    for (const name of names) {
      const orig = proto[name];
      if (typeof orig !== "function") continue;
      proto[name] = function (...args) {
        window.__draws++;
        return orig.apply(this, args);
      };
    }
  }
  const getExt = globalThis.WebGLRenderingContext?.prototype.getExtension;
  if (getExt) {
    WebGLRenderingContext.prototype.getExtension = function (name) {
      const ext = getExt.call(this, name);
      if (ext && name === "ANGLE_instanced_arrays" && !ext.__hooked) {
        for (const fn of ["drawArraysInstancedANGLE", "drawElementsInstancedANGLE"]) {
          const orig = ext[fn].bind(ext);
          ext[fn] = (...args) => {
            window.__draws++;
            return orig(...args);
          };
        }
        ext.__hooked = true;
      }
      return ext;
    };
  }
}

async function measure(baseUrl) {
  const browser = await chromium.launch({ executablePath: SHELL, args: ["--no-sandbox", "--use-gl=swiftshader"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: "America/New_York", locale: "en-US" });
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === "127.0.0.1" && baseUrl.startsWith(u.origin)) return route.continue();
      return route.abort();
    });
    await context.addInitScript(hookDraws);
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: "load" });
    await page.locator(".globe-stage-canvas.opacity-100 canvas[data-engine]").waitFor({ state: "attached", timeout: 90000 });
    await page.waitForTimeout(3000);
    const count = async () => {
      await page.evaluate(() => (window.__draws = 0));
      await page.waitForTimeout(2000);
      return page.evaluate(() => window.__draws);
    };
    const ops = await count();
    await page.locator('nav[aria-label="Desk"] button[aria-label="Settings"]').first().evaluate((b) => b.click());
    await page.locator('[data-page-overlay="settings"]').waitFor({ state: "attached", timeout: 15000 });
    await page.waitForTimeout(1000);
    const settings = await count();
    return { ops, settings };
  } finally {
    await browser.close();
  }
}

test("1.2.11 globe: 0 WebGL draws in 2 s under Settings, still drawing on Ops", { timeout: 240000 }, async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP globe-draws-1.2.11: NUZEHUB_YTE_URL not set");
    return;
  }
  if (BASELINE) {
    try {
      const before = await measure(BASELINE);
      console.log(`NUZEHUB_1_2_10_GLOBE_DRAWS_UNDER_SETTINGS=${before.settings} (ops ${before.ops})${before.settings > 0 ? " FAILS as expected" : ""}`);
    } catch (error) {
      console.log(`NUZEHUB_1_2_10_GLOBE_DRAWS_UNDER_SETTINGS=error ${String(error).slice(0, 160)}`);
    }
  }
  const after = await measure(PREVIEW);
  console.log(`NUZEHUB_1_2_11_GLOBE_DRAWS ops=${after.ops} settings=${after.settings}`);
  assert.ok(after.ops > 0, "the globe should still draw (spin) on the Ops desk");
  assert.equal(after.settings, 0, `WebGL draws under Settings over 2 s: ${after.settings}`);
});
