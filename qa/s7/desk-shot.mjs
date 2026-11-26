#!/usr/bin/env node
// S7 zero-visual check: headless screenshots of the built desk, served by `vite preview` on loopback.
// Every request that is not to the loopback preview is aborted and the page clock is frozen, so two captures
// of the same build are pixel-identical. Live panels the preview server fills itself (not blockable from the page:
// Watchlist, SITREP, the Alerts line, the Market tape and the header status chips) are masked with a solid box. Usage: node qa/s7/desk-shot.mjs <url> <out-prefix>
import { chromium } from "playwright";

const [url, prefix] = process.argv.slice(2);
if (!url || !prefix || !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url)) {
  console.error("usage: node qa/s7/desk-shot.mjs http://127.0.0.1:<port>/ <out-prefix>");
  process.exit(1);
}
const FIXED = new Date("2026-11-26T17:00:00Z");
const SIZES = [
  { name: "desktop-1600x1000", width: 1600, height: 1000 },
  { name: "desktop-1280x800", width: 1280, height: 800 },
];
const browser = await chromium.launch({
  args: ["--use-gl=swiftshader", "--force-device-scale-factor=1"],
});
try {
  for (const size of SIZES) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
      timezoneId: "America/New_York",
      locale: "en-US",
    });
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === "127.0.0.1" && url.startsWith(u.origin)) return route.continue();
      return route.abort();
    });
    const page = await context.newPage();
    await page.clock.install({ time: FIXED });
    await page.clock.pauseAt(FIXED);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForTimeout(4000);
    const mask = [
      page.locator('section[aria-label="Watchlist"]'),
      page.locator('section[aria-label="SITREP"]'),
      page.locator('button[aria-label="Alerts"]'),
      page.locator('[aria-label="Market tape"]'),
      page.locator("header .hud-chip"),
    ];
    await page.screenshot({
      path: `${prefix}-${size.name}.png`,
      animations: "disabled",
      caret: "hide",
      mask,
      maskColor: "#ff00ff",
    });
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("ok");
