#!/usr/bin/env node
// Capture the 13 reference desktop views (and optional Transcripts shots) from a loopback preview.
// External requests are aborted, the clock is frozen, and live panels are masked — same idea as qa/s7/desk-shot.mjs.
// Usage: node qa/yte/desk-shot.mjs <url> <out-dir> [--existing] [--transcripts] [--theme hud|github|slate]
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const url = args.find((a) => a.startsWith("http"));
const outDir = args.find((a, i) => i > 0 && !a.startsWith("http") && !a.startsWith("--"));
const existing = args.includes("--existing");
const onlyArg = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const transcripts = args.includes("--transcripts");
const slateShots = args.includes("--slate-shots");
const themeArg = args.includes("--theme") ? args[args.indexOf("--theme") + 1] : null;
if (!url || !outDir || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url)) {
  console.error("usage: node qa/yte/desk-shot.mjs http://127.0.0.1:<port>/ <out-dir> [--existing] [--transcripts] [--theme hud|github|slate]");
  process.exit(1);
}
const baseUrl = url.endsWith("/") ? url : `${url}/`;
const VIEWS = JSON.parse(readFileSync(join(here, "views.json"), "utf8"));
const FIXED = new Date("2026-11-26T17:00:00Z");
mkdirSync(outDir, { recursive: true });

const SHELL = process.env.HOME + "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const browser = await chromium.launch({ executablePath: SHELL, args: ["--use-gl=swiftshader", "--force-device-scale-factor=1"] });

async function openPage(width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    timezoneId: "America/New_York",
    locale: "en-US",
  });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" && baseUrl.startsWith(u.origin)) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  await page.clock.install({ time: FIXED });
  await page.clock.pauseAt(FIXED);
  await page.goto(baseUrl, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  return { context, page };
}

async function applyTheme(page, theme) {
  if (!theme) return;
  await page.waitForFunction(() => typeof window.__nuzehubTheme === "function", { timeout: 15000 }).catch(() => {});
  await page.evaluate((id) => {
    if (typeof window.__nuzehubTheme === "function") window.__nuzehubTheme(id);
    const root = document.documentElement;
    root.dataset.theme = id;
    root.dataset.scheme = "dark";
  }, theme);
  await page.waitForTimeout(400);
}

const VIEW_LABEL = {
  ops: "Ops",
  geo: "Hazards",
  pts: "Points",
  brief: "Brief",
  news: "News",
  markets: "Markets",
  chat: "Chat",
  day: "Day",
  ideas: "Ideas",
  brain: "Brain",
  transcripts: "Transcripts",
  history: "History",
  automate: "Automate",
  settings: "Settings",
};

async function setView(page, view) {
  const label = VIEW_LABEL[view] || view;
  const btn = page.locator(`nav[aria-label="Desk"] button[aria-label="${label}"]`).first();
  if (await btn.count()) await btn.click();
  await page.waitForTimeout(800);
}

function masks(page, view) {
  const list = [
    page.locator('section[aria-label="Watchlist"]'),
    page.locator('section[aria-label="SITREP"]'),
    page.locator('section[aria-label="Intel feed"]'),
    page.locator('button[aria-label="Alerts"]'),
    page.locator('[aria-label="Market tape"]'),
    page.locator("header .hud-chip"),
    page.locator(".tabular-nums"),
  ];
  // Overlay pages keep the live Ops/Map panels around the sheet. Layers is a live HUD
  // panel, same class as Watchlist: mask it on overlays so globe/layer state cannot flake the gate.
  // Leave it unmasked on immersive Ops/Map/Hazards, where Layers is part of the page itself.
  const id = view && view.view;
  if (id && id !== "ops" && id !== "geo" && id !== "pts") {
    list.push(page.locator('section[aria-label="Layers"]'));
  }
  // Markets embeds a live ranked-news list ("News and these prices") that is not covered by
  // the tape / tabular-nums masks and can differ between two previews.
  if (id === "markets") {
    list.push(page.locator('[data-section="news"]'));
  }
  return list;
}

async function settle(page, view) {
  // Overlay chrome can still say "Pulling your feeds…" / syncing after goto. Wait until the Intel
  // feed has left that state so 1.2.0 vs 1.2.1 is not a load race (the sheet itself is unchanged).
  const feed = page.locator('section[aria-label="Intel feed"]');
  if (await feed.count()) {
    await feed.getByText(/Pulling your feeds|syncing/i).waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
  }
  await page.evaluate(() => {
    document.scrollingElement?.scrollTo(0, 0);
    for (const el of document.querySelectorAll("main, [data-scroll], .hud-sheet, .overflow-y-auto, .overflow-auto")) {
      try { el.scrollTo(0, 0); } catch { /* not a scroller */ }
    }
  });
  // Sections use data-section, not a DOM id. #model/#topics/#hazard-sources never matched, so
  // settings-ai and settings-hazards stayed at the top of the sheet (Appearance swatches).
  const sectionSel = { topics: '[data-section="topics"]', ai: '[data-section="model"]', hazards: '[data-section="hazard-sources"]' }[view.section];
  if (sectionSel) {
    const loc = page.locator(sectionSel).first();
    if (await loc.count()) await loc.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
  }
  // The Intel feed mask is the live box. Wait until that box stops moving so 1.2.0 vs 1.2.1
  // does not fail on a 1-row / 1-px mask-size race (HUD settings-ai / ops-flat).
  if (await feed.count()) {
    let last = "";
    for (let i = 0; i < 12; i++) {
      const box = await feed.boundingBox();
      const key = box ? [box.x, box.y, box.width, box.height].map((n) => Math.round(n)).join(",") : "none";
      if (key === last && key !== "none") break;
      last = key;
      await page.waitForTimeout(250);
    }
  }
}

async function shot(page, path, mask) {
  const opts = { path, animations: "disabled", caret: "hide", timeout: 60000 };
  if (mask) {
    opts.mask = mask;
    opts.maskColor = "#ff00ff";
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.screenshot(opts);
      return;
    } catch (error) {
      if (attempt === 3) throw error;
      opts.animations = "allow";
      await page.waitForTimeout(300);
    }
  }
}

try {
  if (existing) {
    const views = onlyArg ? VIEWS.filter((v) => v.name === onlyArg) : VIEWS;
    if (onlyArg && !views.length) { console.error("unknown --only", onlyArg); process.exit(1); }
    for (const view of views) {
      const { context, page } = await openPage(view.width, view.height);
      await applyTheme(page, themeArg);
      await setView(page, view.view, view);
      if (view.flat) {
        await page.getByRole("button", { name: /^Flat$/i }).first().click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(400);
      }
      if (view.section) {
        // Prefer the section itself. A loose getByText("AI") can hit a header chip instead.
        const sectionSel = { topics: '[data-section="topics"]', ai: '[data-section="model"]', hazards: '[data-section="hazard-sources"]' }[view.section];
        const loc = page.locator(sectionSel).first();
        if (await loc.count()) await loc.scrollIntoViewIfNeeded();
        else {
          const label = view.section === "ai" ? "AI model" : view.section === "hazards" ? "Hazard sources" : "Topics and weight";
          await page.locator(".hud-sheet").getByText(label, { exact: false }).first().click({ timeout: 2000 }).catch(() => {});
        }
        await page.waitForTimeout(300);
      }
      await settle(page, view);
      if (view.hazard) {
        await page.getByText(view.hazard === "storm" ? "Storm" : "Volcano", { exact: false }).first().click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(300);
      }
      await shot(page, join(outDir, `${view.name}.png`), masks(page, view));
      await context.close();
      console.log("wrote", view.name);
    }
  }
  if (slateShots) {
    const theme = "slate";
    {
      const { context, page } = await openPage(1440, 900);
      await applyTheme(page, theme);
      await setView(page, "settings");
      await page.waitForTimeout(500);
      await shot(page, join(outDir, "slate-settings-sheet.png"), masks(page, { view: "settings" }));
      await context.close();
      console.log("wrote slate-settings-sheet");
    }
    {
      const { context, page } = await openPage(1440, 900);
      await applyTheme(page, theme);
      await setView(page, "settings");
      const loc = page.locator('[data-section="appearance"]').first();
      if (await loc.count()) await loc.scrollIntoViewIfNeeded();
      // Keep the Dark theme swatches (including selected HUDdy Slate) in view, but scroll
      // the Light theme row off the bottom so a Primer/white swatch is not in the shot.
      await page.evaluate(() => {
        const light = document.querySelector('[aria-label="Light theme"]');
        const scroller = light && (light.closest(".hud-sheet, [data-scroll], .overflow-y-auto, .overflow-auto") || document.scrollingElement);
        if (!light || !scroller) return;
        const lr = light.getBoundingClientRect();
        const sr = scroller.getBoundingClientRect ? scroller.getBoundingClientRect() : { bottom: window.innerHeight };
        if (lr.top < sr.bottom) scroller.scrollTop += (lr.top - sr.bottom + 40);
      });
      await page.waitForTimeout(400);
      await shot(page, join(outDir, "slate-settings-appearance.png"), masks(page, { view: "settings" }));
      // Official Slate appearance evidence: the selected HUDdy Slate swatch only.
      // The full-page shot may also show the Light-theme (Primer) white chip further
      // down the same section; that chip is not Slate chrome and is kept only as context.
      const swatch = page.getByRole("radio", { name: /HUDdy Slate/i }).first();
      await swatch.scrollIntoViewIfNeeded();
      await swatch.screenshot({ path: join(outDir, "slate-settings-appearance-swatch.png") });
      console.log("wrote slate-settings-appearance-swatch");
      await context.close();
      console.log("wrote slate-settings-appearance");
    }
    for (const item of [
      { name: "transcripts-list-slate", panel: "list", select: true },
      { name: "transcripts-reader-slate", panel: "reader" },
      { name: "transcripts-search-slate", panel: "search" },
    ]) {
      const { context, page } = await openPage(1440, 900);
      await applyTheme(page, theme);
      await setView(page, "transcripts");
      await page.locator(".ytt-row").first().waitFor({ timeout: 8000 });
      if (item.select) await page.locator(".ytt-row").first().click();
      await page.evaluate((panel) => {
        const detail = panel === "search" ? { panel, query: "synthetic" } : { panel };
        window.dispatchEvent(new CustomEvent("nuzehub-ytt-panel", { detail }));
      }, item.panel);
      if (item.panel === "reader") {
        await page.getByRole("link", { name: /Watch on/i }).waitFor({ timeout: 8000 });
        await page.locator("a.ytt-line[href*='&t=']").first().waitFor({ timeout: 8000 });
      } else {
        await page.locator(".ytt-page, [data-view='transcripts']").first().waitFor({ timeout: 8000 });
        await page.waitForTimeout(400);
      }
      await shot(page, join(outDir, `${item.name}.png`));
      await context.close();
      console.log("wrote", item.name);
    }
  }
  if (transcripts) {
    const theme = themeArg || "hud";
    const panels = [
      { name: `transcripts-list-${theme}`, panel: "list" },
      { name: `transcripts-reader-${theme}`, panel: "reader" },
      { name: `transcripts-search-${theme}`, panel: "search" },
      { name: `transcripts-grab-${theme}`, panel: "grab" },
    ];
    for (const item of panels) {
      const { context, page } = await openPage(1440, 900);
      await applyTheme(page, theme);
      await setView(page, "transcripts");
      await page.locator(".ytt-row").first().waitFor({ timeout: 8000 });
      await page.evaluate((panel) => {
        const detail = panel === "search" ? { panel, query: "synthetic" } : { panel };
        window.dispatchEvent(new CustomEvent("nuzehub-ytt-panel", { detail }));
      }, item.panel);
      if (item.panel === "reader") {
        // Do not click .ytt-page chrome: that left the 1.2.0 official reader shots on the list.
        await page.getByRole("link", { name: /Watch on/i }).waitFor({ timeout: 8000 });
        await page.locator("a.ytt-line[href*='&t=']").first().waitFor({ timeout: 8000 });
      } else {
        await page.locator(".ytt-page, [data-view='transcripts']").first().waitFor({ timeout: 8000 });
        await page.waitForTimeout(400);
      }
      await shot(page, join(outDir, `${item.name}.png`));
      await context.close();
      console.log("wrote", item.name);
    }
  }
} finally {
  await browser.close();
}
console.log("ok");
