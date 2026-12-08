// 1.2.14 layout and render-budget checks at 1024x768, 1280x800 and 1440x900, in HUDdy and HUDdy Slate. Each fails on the
// released 1.2.13 build (point NUZEHUB_YTE_BASELINE_URL at a 1.2.13 preview to log that) and passes on 1.2.14:
//   day     the Day dock is one slim row of three columns (Next event, Focus with 25m and 50m, Tasks), at most
//           DAY_MAX_H px tall; Tasks shows the first open task plus "+N more" for the rest (every open title in its
//           tooltip); the column dividers run the full inner height and there is no other vertical line in the dock.
//   centre  the globe is centred in the band between the top bar and the Day dock (within 3 px), not in the window.
//   glass   nothing on the Ops desk uses backdrop-filter and the WebGL canvas has no CSS filter (WebKit re-blurs and
//           re-filters those on every frame over a live globe).
//   still   with Brief open the globe is stopped, no globe tag is drawn, and the panels paint the blurred globe still.
//   tip     every rail tooltip ends at least 4 px before the left HUD panels (Sitrep, Layers) and their corner ticks.
// Needs a loopback preview with the synthetic fetch preload: NUZEHUB_YTE_LAYOUT_URL or NUZEHUB_YTE_URL.
// MIT License. Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const BASELINE = process.env.NUZEHUB_YTE_BASELINE_URL || "";
const SIZES = (process.env.NUZEHUB_LAYOUT_SIZES_1214 || "1024x768,1280x800,1440x900")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const THEMES = (process.env.NUZEHUB_LAYOUT_THEMES_1214 || "hud,slate").split(",");
const ONLY = (process.env.NUZEHUB_LAYOUT_CHECKS_1214 || "day,centre,glass,still,tip").split(",");
const DAY_MAX_H = 60;
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const DAY = '[data-hud-zone="bottom"] [aria-label="Day"]';

async function openApp(browser, baseUrl, w, h, theme) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, reducedMotion: "reduce", timezoneId: "America/New_York", locale: "en-US" });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" && baseUrl.startsWith(u.origin)) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  await page.waitForFunction(() => typeof window.__nuzehubTheme === "function", { timeout: 15000 }).catch(() => {});
  await page.evaluate((id) => {
    if (typeof window.__nuzehubTheme === "function") window.__nuzehubTheme(id);
  }, theme);
  await rail(page, "Ops");
  await page.waitForTimeout(2500);
  return { context, page };
}

async function rail(page, name) {
  const btn = page.locator(`nav[aria-label="Desk"] button[aria-label="${name}"]`).first();
  await btn.waitFor({ state: "attached", timeout: 30000 });
  await btn.evaluate((b) => b.click());
}

async function checkDay(page) {
  const problems = [];
  const d = await page.evaluate((sel) => {
    const dock = document.querySelector(sel);
    if (!dock) return { error: "no Day dock" };
    const r = dock.getBoundingClientRect();
    const cols = ["event", "focus", "tasks"].map((id) => {
      const c = dock.querySelector(`[data-day-col="${id}"]`);
      if (!c) return null;
      const b = c.getBoundingClientRect();
      const cs = getComputedStyle(c);
      return { id, top: b.top, bottom: b.bottom, left: b.left, right: b.right, borderLeft: parseFloat(cs.borderLeftWidth) || 0 };
    });
    const ds = getComputedStyle(dock);
    const innerTop = r.top + (parseFloat(ds.borderTopWidth) || 0);
    const innerBottom = r.bottom - (parseFloat(ds.borderBottomWidth) || 0);
    const stray = [];
    for (const e of dock.querySelectorAll("*")) {
      if (e.matches("[data-day-col]")) continue;
      const cs = getComputedStyle(e);
      const b = e.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      for (const side of ["Left", "Right"]) {
        const boxed = (parseFloat(cs.borderTopWidth) || 0) > 0 && (parseFloat(cs.borderBottomWidth) || 0) > 0;
        if (!boxed && (parseFloat(cs[`border${side}Width`]) || 0) > 0 && cs[`border${side}Style`] !== "none" && b.height > 10) stray.push(`${e.tagName.toLowerCase()} ${side.toLowerCase()} border at x=${Math.round(side === "Left" ? b.left : b.right)}`);
      }
    }
    const focusButtons = [...dock.querySelectorAll('[data-day-col="focus"] button')].map((b) => (b.textContent || "").trim().toLowerCase());
    const tasks = dock.querySelector('[data-day-col="tasks"]');
    const tip = tasks?.querySelector("[title]")?.getAttribute("title") || "";
    const more = tasks?.querySelector("[data-day-more]")?.textContent || "";
    const count = /(\d+)\s*\/\s*(\d+)/.exec(tasks?.textContent || "");
    const innerRight = r.right - (parseFloat(ds.borderRightWidth) || 0);
    const spill = [];
    for (const e of dock.querySelectorAll("*")) {
      const b = e.getBoundingClientRect();
      if (b.width && b.height && b.right > innerRight + 0.5) spill.push(`${e.tagName.toLowerCase()} ${(e.textContent || "").trim().slice(0, 16)} ends ${Math.round(b.right - innerRight)} px past the right edge`);
    }
    for (const c of dock.querySelectorAll("[data-day-col]")) {
      const cr = c.getBoundingClientRect();
      for (const e of c.querySelectorAll("*")) {
        const b = e.getBoundingClientRect();
        if (b.width && b.height && b.right > cr.right + 0.5) spill.push(`${e.tagName.toLowerCase()} ${(e.textContent || "").trim().slice(0, 16)} runs ${Math.round(b.right - cr.right)} px past the ${c.getAttribute("data-day-col")} column`);
      }
    }
    const firstEl = tasks?.querySelector("[title]");
    const firstW = firstEl ? firstEl.getBoundingClientRect().width : 0;
    return { spill, firstW, height: r.height, innerTop, innerBottom, right: r.right, cols, stray, focusButtons, tip, more, done: count ? +count[1] : null, total: count ? +count[2] : null };
  }, DAY);
  if (d.error) return [d.error];
  if (d.height > DAY_MAX_H) problems.push(`Day dock is ${Math.round(d.height)} px tall, want ${DAY_MAX_H} px or less (one slim row)`);
  if (d.cols.some((c) => !c)) return [...problems, "Day dock has no Next event / Focus / Tasks columns"];
  const [ev, fo, ta] = d.cols;
  if (!(ev.right <= fo.left + 1 && fo.right <= ta.left + 1)) problems.push("Day columns are not side by side in one row");
  for (const c of d.cols) if (Math.abs(c.top - ev.top) > 1) problems.push(`Day column ${c.id} is not on the same row`);
  for (const c of [fo, ta]) {
    if (c.borderLeft < 1) problems.push(`Day column ${c.id} has no divider`);
    if (c.top > d.innerTop + 1 || c.bottom < d.innerBottom - 1) problems.push(`Day divider before ${c.id} stops short (${Math.round(c.top - d.innerTop)} px from the top, ${Math.round(d.innerBottom - c.bottom)} px from the bottom)`);
  }
  if (d.spill.length) problems.push(`Day dock content spills past its right edge: ${d.spill.slice(0, 3).join("; ")}`);
  if (d.firstW && d.firstW < 80) problems.push(`the first task has only ${Math.round(d.firstW)} px, want 80 px or more`);
  if (d.stray.length) problems.push(`stray vertical lines in the Day dock: ${d.stray.join("; ")}`);
  if (!(d.focusButtons.includes("25m") && d.focusButtons.includes("50m"))) problems.push(`Focus has no 25m / 50m buttons (${d.focusButtons.join(", ")})`);
  if (d.total !== null && d.done !== null) {
    const open = d.total - d.done;
    if (open > 1 && !new RegExp(`\\+${open - 1} more`).test(d.more)) problems.push(`Tasks shows ${d.done}/${d.total} but not "+${open - 1} more" (${d.more || "nothing"})`);
    if (open > 0 && d.tip.split("\n").filter(Boolean).length !== open) problems.push(`Tasks tooltip lists ${d.tip.split("\n").filter(Boolean).length} titles, want ${open}`);
  }
  return problems;
}

async function checkCentre(page) {
  const c = await page.evaluate((sel) => {
    const canvas = document.querySelector(".globe-stage-canvas canvas");
    const top = document.querySelector("[data-desk-topbar]") || document.querySelector("header");
    const dock = document.querySelector(sel);
    if (!canvas || !dock) return { error: "no globe canvas or Day dock" };
    const r = canvas.getBoundingClientRect();
    const off = window.__nuzehubGlobeOffset || [28, 0];
    const y = r.top + r.height / 2 + off[1];
    const band = (top.getBoundingClientRect().bottom + dock.getBoundingClientRect().top) / 2;
    return { y, band };
  }, DAY);
  if (c.error) return [c.error];
  return Math.abs(c.y - c.band) > 3 ? [`globe centre is ${Math.round(c.y - c.band)} px off the band between the top bar and the Day dock`] : [];
}

async function checkGlass(page) {
  const g = await page.evaluate(() => {
    const blurred = [];
    for (const e of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(e);
      const bf = `${cs.backdropFilter || ""} ${cs.webkitBackdropFilter || ""}`.trim();
      if (bf && !/^(none\s*)+$/.test(bf)) blurred.push(`${e.tagName.toLowerCase()}.${String(e.className).split(" ").slice(0, 2).join(".")} ${bf}`);
    }
    const canvas = document.querySelector(".globe-stage-canvas canvas");
    return { blurred: blurred.slice(0, 6), count: blurred.length, filter: canvas ? getComputedStyle(canvas).filter : "no canvas" };
  });
  const problems = [];
  if (g.count) problems.push(`${g.count} elements use backdrop-filter on the Ops desk (${g.blurred.join("; ")})`);
  if (g.filter !== "none") problems.push(`the globe canvas has a CSS filter (${g.filter})`);
  return problems;
}

async function checkStill(page) {
  await rail(page, "Brief");
  await page.waitForTimeout(1800);
  const s = await page.evaluate(() => ({
    still: document.documentElement.hasAttribute("data-globe-still"),
    tags: typeof window.__nuzehubGlobeTags === "function" ? window.__nuzehubGlobeTags().length : [...document.querySelectorAll(".globe-tag")].filter((e) => e.getBoundingClientRect().width && getComputedStyle(e).visibility !== "hidden").length,
    bg: (() => { const p = document.querySelector('[data-hud-zone] .hud-panel'); return p ? getComputedStyle(p).backgroundImage : ""; })(),
  }));
  await rail(page, "Ops");
  await page.waitForTimeout(800);
  const problems = [];
  if (!s.still) problems.push("Brief open: the globe still is not shown");
  if (s.tags) problems.push(`Brief open: ${s.tags} globe tags still drawn behind the glass`);
  if (!/url\(/.test(s.bg)) problems.push("Brief open: the HUD panels do not paint the blurred globe still");
  return problems;
}

async function checkTips(page) {
  const problems = [];
  const names = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Desk"] button[aria-label]')].map((b) => b.getAttribute("aria-label")));
  for (const name of names) {
    await page.locator(`nav[aria-label="Desk"] button[aria-label="${name}"]`).first().hover().catch(() => {});
    await page.waitForTimeout(120);
    const m = await page.evaluate((l) => {
      const tip = document.querySelector(`nav[aria-label="Desk"] button[aria-label="${l}"] [data-rail-tip]`);
      if (!tip || !tip.getBoundingClientRect().width) return null;
      const t = tip.getBoundingClientRect();
      const panels = [...document.querySelectorAll('[data-hud-zone="left"] .hud-panel')].filter((p) => !p.closest("nav")).map((p) => p.getBoundingClientRect()).filter((r) => r.width && r.bottom > t.top && r.top < t.bottom);
      return panels.length ? Math.min(...panels.map((r) => r.left - 1 - t.right)) : null;
    }, name);
    if (m !== null && m < 4) problems.push(`${name} rail tooltip ends ${Math.round(m * 10) / 10} px from the left panels' chrome, want 4 px or more`);
  }
  await page.mouse.move(700, 400);
  return problems;
}

async function collect(page) {
  const problems = [];
  if (ONLY.includes("day")) problems.push(...(await checkDay(page)));
  if (ONLY.includes("centre")) problems.push(...(await checkCentre(page)));
  if (ONLY.includes("glass")) problems.push(...(await checkGlass(page)));
  if (ONLY.includes("tip")) problems.push(...(await checkTips(page)));
  if (ONLY.includes("still")) problems.push(...(await checkStill(page)));
  return problems;
}

test("1.2.14 layout: slim one-row Day dock, globe centred in its band, no blur over the globe, still behind pages, rail tips clear of panels", { timeout: 600000 }, async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP layout-1.2.14 (NUZEHUB_YTE_LAYOUT_URL / NUZEHUB_YTE_URL not set)");
    return;
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(PREVIEW)) assert.fail(`layout URL must be a loopback http URL, got ${PREVIEW}`);
  const baseUrl = PREVIEW.endsWith("/") ? PREVIEW : `${PREVIEW}/`;
  const browser = await chromium.launch({ executablePath: SHELL, args: ["--use-gl=swiftshader", "--force-device-scale-factor=1"] });
  const problems = [];
  const baselineLog = [];
  try {
    if (BASELINE) {
      if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(BASELINE)) assert.fail(`baseline URL must be a loopback http URL, got ${BASELINE}`);
      const base = BASELINE.endsWith("/") ? BASELINE : `${BASELINE}/`;
      for (const theme of THEMES)
        for (const [w, h] of SIZES) {
          const { context, page } = await openApp(browser, base, w, h, theme);
          for (const p of await collect(page)) baselineLog.push(`1.2.13 ${w}x${h} ${theme}: ${p}`);
          await context.close();
        }
      // eslint-disable-next-line no-console
      console.log("1.2.13 layout baseline (expected failures):\n  " + (baselineLog.join("\n  ") || "none (unexpected)"));
      process.stdout.write(`\nNUZEHUB_1_2_13_LAYOUT_1214_FAILURES=${baselineLog.length}\n`);
    }
    for (const theme of THEMES)
      for (const [w, h] of SIZES) {
        const { context, page } = await openApp(browser, baseUrl, w, h, theme);
        for (const p of await collect(page)) problems.push(`${w}x${h} ${theme}: ${p}`);
        await context.close();
      }
  } finally {
    await browser.close();
  }
  assert.deepEqual(problems, [], `1.2.14 layout problems:\n  ${problems.join("\n  ")}`);
});
