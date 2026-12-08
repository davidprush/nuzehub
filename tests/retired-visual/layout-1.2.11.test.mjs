// 1.2.11 layout checks at 1024x768, 1280x800 and 1440x900 (extends layout-1.2.10). Each fails on the released
// 1.2.10 build (point NUZEHUB_YTE_BASELINE_URL at a 1.2.10 preview to log that) and passes on 1.2.11:
//   world    (fix 14) Ops Sitrep shows at least 3 WHOLE World Developments items with no scrolling, and no item is
//            half visible (clipped by any overflow ancestor or by the whole-row clip-path).
//   tip      (fix 13) the HISTORY and BRIEF rail tooltips do not cover the Layers panel header.
//   markets  (fix 11) the principal-markets tape has no empty cells, no tile at 0.00 or without a price, and the
//            prev/next arrows sit in a header row above the tiles, not in a side column as tall as the tape.
//   ttkey    (fix 9) Transcripts settings key labels are single-line.
// Needs a loopback preview with the synthetic fetch preload: NUZEHUB_YTE_LAYOUT_URL or NUZEHUB_YTE_URL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const BASELINE = process.env.NUZEHUB_YTE_BASELINE_URL || "";
const SIZES = (process.env.NUZEHUB_LAYOUT_SIZES_1211 || "1024x768,1280x800,1440x900")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const ONLY = (process.env.NUZEHUB_LAYOUT_CHECKS_1211 || "world,tip,markets,ttkey").split(",");
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

async function openApp(browser, baseUrl, w, h) {
  const context = await browser.newContext({
    viewport: { width: w, height: h },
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
  await page.goto(baseUrl, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  await page.waitForFunction(() => typeof window.__nuzehubTheme === "function", { timeout: 15000 }).catch(() => {});
  await page.evaluate((id) => {
    if (typeof window.__nuzehubTheme === "function") window.__nuzehubTheme(id);
  }, THEME);
  return { context, page };
}

async function rail(page, name) {
  const btn = page.locator(`nav[aria-label="Desk"] button[aria-label="${name}"]`).first();
  await btn.waitFor({ state: "attached", timeout: 30000 });
  await btn.evaluate((b) => b.click());
}

function inspectWorld() {
  const panel = document.querySelector('[aria-label="SITREP"]');
  if (!panel) return { error: "SITREP panel not found" };
  const items = [...panel.querySelectorAll("[data-world-dev-item]")];
  if (!items.length) return { error: "no World Developments items (need the synthetic geo feed)" };
  // Visible window of an element = its box intersected with every clipping ancestor up to the panel (overflow
  // other than visible, minus a bottom inset clip-path such as the whole-row clip).
  function view(el) {
    let top = -Infinity;
    let bottom = Infinity;
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const cs = getComputedStyle(node);
      const clips = cs.overflowY !== "visible" || cs.overflow !== "visible";
      const inset = /inset\(\s*0(?:px)?\s+0(?:px)?\s+(\d+(?:\.\d+)?)px/i.exec(cs.clipPath || "");
      if (clips || inset) {
        const r = node.getBoundingClientRect();
        top = Math.max(top, r.top + node.clientTop);
        bottom = Math.min(bottom, r.top + node.clientTop + node.clientHeight - (inset ? Number(inset[1]) : 0));
      }
      if (node === panel) break;
    }
    return { top, bottom };
  }
  const rows = items.map((li, i) => {
    const r = li.getBoundingClientRect();
    const v = view(li);
    const whole = r.height > 0 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
    const partial = !whole && r.bottom > v.top + 1 && r.top < v.bottom - 1;
    return { index: i + 1, whole, partial, top: Math.round(r.top), bottom: Math.round(r.bottom), viewBottom: Math.round(v.bottom) };
  });
  return { rows, whole: rows.filter((row) => row.whole).length };
}

function overlap(a, b) {
  return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
}

async function inspectTip(page, name) {
  const btn = page.locator(`nav[aria-label="Desk"] button[aria-label="${name}"]`).first();
  await btn.hover();
  await page.waitForTimeout(250);
  return page.evaluate((label) => {
    const button = document.querySelector(`nav[aria-label="Desk"] button[aria-label="${label}"]`);
    const tip = button && ([...button.querySelectorAll("span")].reverse().find((el) => (el.textContent || "").trim().toLowerCase() === label.toLowerCase()));
    const head = document.querySelector('[aria-label="Layers"] .hud-head');
    if (!tip) return { error: `${label} tooltip not found` };
    if (!head) return { error: "Layers panel header not found" };
    const t = tip.getBoundingClientRect();
    const h = head.getBoundingClientRect();
    if (!t.width) return { error: `${label} tooltip not shown on hover` };
    return { tip: { top: t.top, bottom: t.bottom, left: t.left, right: t.right }, head: { top: h.top, bottom: h.bottom, left: h.left, right: h.right } };
  }, name);
}

function inspectMarkets() {
  const nav = document.querySelector('nav[aria-label="Principal markets"]');
  if (!nav) return { error: "principal markets tape not found" };
  const list = nav.querySelector("ul");
  const tiles = [...list.querySelectorAll(":scope > li")];
  if (!tiles.length) return { error: "no market tiles" };
  const lr = list.getBoundingClientRect();
  const boxes = tiles.map((li) => li.getBoundingClientRect());
  const rowsByTop = new Map();
  for (const b of boxes) {
    const key = Math.round(b.top);
    rowsByTop.set(key, (rowsByTop.get(key) || 0) + b.width);
  }
  const gaps = [...rowsByTop.entries()].map(([top, width]) => ({ top, empty: Math.round(lr.width - width) })).filter((row) => row.empty > 4);
  const zero = tiles
    .map((li) => (li.innerText || "").replace(/\s+/g, " ").trim())
    .filter((text) => /(^|\s)(—|--)(\s|$)/.test(text) || /(^|\s)0\.00(?!%)(\s|$)/.test(text));
  const prev = document.querySelector('button[aria-label="Previous market"]');
  const arrow = prev ? prev.getBoundingClientRect() : null;
  const sideColumn = !!arrow && arrow.height >= Math.min(...boxes.map((b) => b.height)) - 2 && arrow.width <= 34;
  return { tiles: tiles.length, gaps, zero, sideColumn, arrow: arrow && [Math.round(arrow.width), Math.round(arrow.height)] };
}

function inspectTtKeys() {
  const keys = [...document.querySelectorAll(".ytt-set-key .hud-label")];
  if (!keys.length) return { error: "Transcripts settings keys not found" };
  return {
    multi: keys
      .map((el) => {
        const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
        return { text: (el.textContent || "").trim().slice(0, 40), lines: Math.round(el.getBoundingClientRect().height / lh) };
      })
      .filter((row) => row.text && row.lines > 1),
  };
}

async function collect(page) {
  const problems = [];
  await rail(page, "Ops");
  await page.waitForTimeout(1200);
  if (ONLY.includes("world")) {
    const world = await page.evaluate(inspectWorld);
    if (world.error) problems.push(`World Developments: ${world.error}`);
    else {
      if (world.whole < 3) problems.push(`World Developments shows ${world.whole} whole item(s), want at least 3`);
      for (const row of world.rows) if (row.partial) problems.push(`World Developments item ${row.index} is half visible (bottom ${row.bottom} > ${row.viewBottom})`);
    }
  }
  if (ONLY.includes("tip")) {
    for (const name of ["History", "Brief"]) {
      const tip = await inspectTip(page, name);
      if (tip.error) problems.push(`rail tooltip: ${tip.error}`);
      else if (overlap(tip.tip, tip.head)) problems.push(`${name.toUpperCase()} rail tooltip covers the Layers header`);
    }
    await page.mouse.move(700, 400);
  }
  if (ONLY.includes("markets")) {
    await rail(page, "Markets");
    await page.waitForTimeout(3500);
    const m = await page.evaluate(inspectMarkets);
    if (m.error) problems.push(`Markets: ${m.error}`);
    else {
      for (const g of m.gaps) problems.push(`Markets tape row at y=${g.top} leaves ${g.empty}px of empty cells`);
      for (const z of m.zero) problems.push(`Markets tape shows a tile without a current price: "${z.slice(0, 60)}"`);
      if (m.sideColumn) problems.push(`Markets arrows sit in a cramped side column (${m.arrow.join("x")} px)`);
    }
  }
  if (ONLY.includes("ttkey")) {
    await rail(page, "Transcripts");
    await page.waitForTimeout(1500);
    const k = await page.evaluate(inspectTtKeys);
    if (!k.error) for (const row of k.multi) problems.push(`Transcripts key "${row.text}" wraps to ${row.lines} lines`);
  }
  return problems;
}

test("1.2.11 layout: World Developments (3 whole), rail tooltips, Markets tape, Transcripts keys at 1024, 1280, 1440", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP layout-1.2.11 (NUZEHUB_YTE_LAYOUT_URL / NUZEHUB_YTE_URL not set)");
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
      for (const [w, h] of SIZES) {
        const { context, page } = await openApp(browser, base, w, h);
        for (const p of await collect(page)) baselineLog.push(`1.2.10 ${w}x${h}: ${p}`);
        await context.close();
      }
      if (!baselineLog.length) baselineLog.push("1.2.10 baseline produced no findings (unexpected for a clean 1.2.10 preview)");
      // eslint-disable-next-line no-console
      console.log("1.2.10 layout baseline (expected failures):\n  " + baselineLog.join("\n  "));
      process.stdout.write(`\nNUZEHUB_1_2_10_LAYOUT_FAILURES=${baselineLog.length}\n`);
    }
    for (const [w, h] of SIZES) {
      const { context, page } = await openApp(browser, baseUrl, w, h);
      for (const p of await collect(page)) problems.push(`${w}x${h}: ${p}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(problems, [], `1.2.11 layout problems:\n  ${problems.join("\n  ")}`);
});
