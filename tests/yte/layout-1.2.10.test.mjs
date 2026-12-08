// 1.2.10 layout checks at 1024x768, 1280x800, 1440x900 and 1920x1080. Each check fails against the released
// 1.2.9 build (log the 1.2.9 failure) and passes on 1.2.10:
//   1. World Developments cards in Sitrep are not clipped: every item box sits fully inside the panel, titles
//      wrap or whole-word line-clamp (with a tooltip for the full title), never mid-glyph overflow.
//   2. Top-bar breadcrumb: the full crumb (e.g. Ops ▸ Settings) is visible at 1440 and wider; below 1440 it
//      collapses at a segment boundary (last segment), never a mid-word ellipsis such as "Ops ▸ S...".
//      The [data-top-crumb] host box must be at least as wide as the visible segment (scrollWidth vs
//      clientWidth, or the content bounding box); a flexed host that clips "▸ SETTINGS" to "▸ SE" fails.
//   3. Host / desk name in the top bar or status area is not cut: at most two lines, no hidden overflow.
// Needs a loopback preview: NUZEHUB_YTE_LAYOUT_URL or NUZEHUB_YTE_URL (tools/previewrun.zsh with fake-fetch).
// Point NUZEHUB_YTE_BASELINE_URL at a 1.2.9 preview to record the 1.2.9 failure in the same run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const BASELINE = process.env.NUZEHUB_YTE_BASELINE_URL || "";
const SIZES = (process.env.NUZEHUB_LAYOUT_SIZES || "1024x768,1280x800,1440x900,1920x1080")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const ONLY = (process.env.NUZEHUB_LAYOUT_CHECKS || "world,crumb,host").split(",");
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const LONG_NAME = "BotMachine-NuzeHub-Desk-North";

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
  const btn = page.locator(`button[aria-label="${name}"]`).first();
  await btn.waitFor({ state: "attached", timeout: 30000 });
  await btn.evaluate((b) => b.click());
}

function inspectWorld() {
  const panel = document.querySelector('[aria-label="SITREP"]');
  if (!panel) return { error: "SITREP panel not found" };
  const label = [...panel.querySelectorAll("p, span, h2")].find((el) => /world developments/i.test(el.textContent || ""));
  if (!label) return { error: "World developments label not found" };
  const list = label.nextElementSibling;
  const items = list && list.tagName === "OL" ? [...list.querySelectorAll(":scope > li")] : [...panel.querySelectorAll("[data-world-dev-item]")];
  if (!items.length) return { error: "no World Developments items (need the synthetic geo feed)" };
  const li_closest = (el) => el.closest("[data-world-dev-box]");
  const pr = panel.getBoundingClientRect();
  const body = panel.querySelector(".hud-scroll, [class*='overflow']") || panel;
  const br = body.getBoundingClientRect();
  const rows = items.map((li, i) => {
    const r = li.getBoundingClientRect();
    const btn = li.querySelector("button, a") || li;
    const titleEl = btn.querySelector(".line-clamp-2, [class*='line-clamp']") || btn;
    const cs = getComputedStyle(titleEl);
    const clamp = (cs.webkitLineClamp && cs.webkitLineClamp !== "none") || /line-clamp/.test(titleEl.className || "");
    const text = (titleEl.textContent || "").replace(/\s+/g, " ").trim();
    const tooltip = btn.getAttribute("title") || titleEl.getAttribute("title") || "";
    const overflowX = titleEl.scrollWidth > titleEl.clientWidth + 1;
    const overflowY = titleEl.scrollHeight > titleEl.clientHeight + 1 && !clamp;
    const midGlyph =
      overflowX && cs.whiteSpace === "nowrap" && cs.textOverflow !== "ellipsis" && !clamp;
    const cp = getComputedStyle(body).clipPath || body.style.clipPath || "";
    const inset = /inset\(\s*0(?:px)?\s+0(?:px)?\s+(\d+(?:\.\d+)?)px/i.exec(cp);
    const cutPx = inset ? Number(inset[1]) : Number(body.dataset.wholeRowsCut || 0) || 0;
    const visTop = br.top;
    // 1.2.12: the list is its own whole-row viewport ([data-world-dev-box]); rows beyond it are scrolled out, not half-cut.
    const viewport = li_closest(items[i]);
    const visBottom = Math.min(br.bottom - cutPx, viewport ? viewport.getBoundingClientRect().bottom : Infinity);
    const intersects = r.bottom > visTop + 1 && r.top < visBottom - 1;
    const inside =
      r.left >= br.left - 1 &&
      r.right <= br.right + 1 &&
      r.top >= visTop - 1 &&
      r.bottom <= visBottom + 1;
    return {
      index: i + 1,
      text: text.slice(0, 120),
      tooltip: tooltip.slice(0, 160),
      clamp,
      overflowX,
      overflowY,
      midGlyph,
      inside,
      intersects,
      box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      panelBottom: Math.round(visBottom),
      itemBottom: Math.round(r.bottom),
    };
  });
  return { count: rows.length, panel: [Math.round(pr.width), Math.round(pr.height)], rows };
}

function inspectCrumb() {
  const bar = document.querySelector('[data-hud-zone="top"]');
  if (!bar) return { error: "top bar not found" };
  const host = bar.querySelector("[data-top-crumb]") || [...bar.querySelectorAll("span")].find((el) => /▸/.test(el.textContent || "") && /ops|settings|brief|news|transcripts|hazards/i.test(el.textContent || ""));
  if (!host) return { error: "breadcrumb not found in the top bar" };
  const wide = host.querySelector("[data-top-crumb-wide]");
  const narrow = host.querySelector("[data-top-crumb-narrow]");
  const visible = (el) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const shown = visible(wide) ? wide : visible(narrow) ? narrow : host;
  const text = (shown.textContent || "").replace(/\s+/g, " ").trim();
  const full = host.getAttribute("data-top-crumb-full") || host.getAttribute("title") || text;
  const cs = getComputedStyle(shown);
  const overflow = shown.scrollWidth > shown.clientWidth + 1;
  const ellipsis = cs.textOverflow === "ellipsis" && overflow;
  const midWord = /▸\s*[A-Za-z]\u2026|▸\s*[A-Za-z]\.\.\.|Ops\s*[▸>]\s*S\u2026|Ops\s*[▸>]\s*S\.\.\./.test(text) || (ellipsis && /▸/.test(text) && !new RegExp(`(?:^|▸\\s*)${full.split("▸").pop().trim()}$`, "i").test(text.replace(/\s+/g, " ")));
  const r = shown.getBoundingClientRect();
  const br = bar.getBoundingClientRect();
  const hostR = host.getBoundingClientRect();
  const hostWidth = host.clientWidth || Math.round(hostR.width);
  const contentWidth = Math.max(shown.scrollWidth, Math.round(r.width));
  const hostOverflow = host.scrollWidth > host.clientWidth + 1;
  const hostClipped = hostOverflow || contentWidth > hostWidth + 1 || r.right > hostR.right + 1 || r.width > hostR.width + 1;
  return {
    text,
    full,
    overflow,
    ellipsis,
    midWord,
    hostOverflow,
    hostClipped,
    hostWidth,
    contentWidth,
    wideVisible: visible(wide),
    narrowVisible: visible(narrow),
    insideBar: r.right <= br.right + 1 && r.left >= br.left - 1,
  };
}

function inspectHost(longName) {
  const named = document.querySelector("[data-desk-name], [data-host-name], [data-hostname]");
  const sitrep = document.querySelector('[aria-label="SITREP"]');
  const bar = document.querySelector('[data-hud-zone="top"]');
  const candidates = [];
  if (named) candidates.push(named);
  if (sitrep) {
    for (const el of sitrep.querySelectorAll("p, span")) {
      if ((el.textContent || "").includes(longName) || (el.getAttribute("data-desk-name") && el.getAttribute("data-desk-name") === longName)) candidates.push(el);
    }
  }
  if (bar) {
    for (const el of bar.querySelectorAll("span, button, p")) {
      const t = (el.textContent || "").trim();
      if (t.includes(longName) || /\.local\b/i.test(t) || /botmachine|airhub|alphapro|airclient/i.test(t)) candidates.push(el);
    }
  }
  const uniq = [...new Set(candidates)];
  if (!uniq.length) return { error: `host/desk name "${longName}" not found in the top bar or Sitrep` };
  const rows = uniq.map((el) => {
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2 || 18;
    const lines = Math.max(1, Math.round(el.getBoundingClientRect().height / lh));
    const overflowX = el.scrollWidth > el.clientWidth + 1;
    const overflowY = el.scrollHeight > el.clientHeight + 1;
    const cut = (cs.whiteSpace === "nowrap" && overflowX) || (overflowX && cs.overflowX === "hidden" && cs.textOverflow === "ellipsis");
    return {
      text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 160),
      lines,
      overflowX,
      overflowY,
      cut,
      tag: el.tagName.toLowerCase(),
    };
  });
  return { rows };
}

async function collect(page, w) {
  const problems = [];
  await rail(page, "Ops");
  await page.waitForTimeout(800);
  if (ONLY.includes("world")) {
    const world = await page.evaluate(inspectWorld);
    if (world.error) problems.push(`World Developments: ${world.error}`);
    else {
      for (const row of world.rows) {
        if (row.intersects && !row.inside) problems.push(`World Developments item ${String(row.index).padStart(2, "0")} clipped by the panel (bottom ${row.itemBottom} > ${row.panelBottom}): "${row.text}"`);
        if (row.midGlyph || (row.overflowX && !row.clamp)) problems.push(`World Developments item ${String(row.index).padStart(2, "0")} overflows horizontally without a clean clamp: "${row.text}"`);
        if (row.overflowY) problems.push(`World Developments item ${String(row.index).padStart(2, "0")} overflows vertically: "${row.text}"`);
      }
    }
  }
  if (ONLY.includes("host")) {
    // The desk comes from the host instance, which overwrites a localStorage patch on boot.
    // Set the name through Settings (patchPrefs) after boot, then read it on Ops immediately.
    // 1.2.13: on a slow host (background QoS) the boot sync from the host instance can land AFTER the fill and put the old
    // name back, so set the name again (up to 4 times, 8 s each) until Ops shows it. The assertions below are unchanged.
    for (let attempt = 1; attempt <= 4; attempt++) {
      await rail(page, "Settings");
      const field = page.locator("#display-name").first();
      await field.waitFor({ state: "attached", timeout: 20000 });
      await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await field.fill(LONG_NAME);
      await rail(page, "Ops");
      try {
        await page.waitForFunction((name) => {
          const el = document.querySelector("[data-desk-name], [aria-label='SITREP'] p");
          return !!(el && ((el.getAttribute("data-desk-name") === name) || (el.textContent || "").includes(name)));
        }, LONG_NAME, { timeout: 8000 });
        break;
      } catch (error) {
        if (attempt === 4) throw error;
      }
    }
    const host = await page.evaluate(inspectHost, LONG_NAME);
    if (host.error) problems.push(`host name: ${host.error}`);
    else {
      for (const row of host.rows) {
        if (row.cut) problems.push(`host name is cut on one line: "${row.text}"`);
        if (row.lines > 2) problems.push(`host name wraps to ${row.lines} lines (want ≤ 2): "${row.text}"`);
        if (row.overflowY && row.lines !== 2) problems.push(`host name has hidden overflow: "${row.text}"`);
      }
    }
  }
  if (ONLY.includes("crumb")) {
    await rail(page, "Settings");
    await page.locator('[role=radiogroup][aria-label="Dark theme"]').first().waitFor({ state: "attached", timeout: 20000 });
    await page.waitForTimeout(500);
    const crumb = await page.evaluate(inspectCrumb);
    if (crumb.error) problems.push(`breadcrumb: ${crumb.error}`);
    else {
      if (!crumb.insideBar) problems.push(`breadcrumb runs outside the top bar ("${crumb.text}")`);
      if (crumb.midWord || /Ops\s*[▸>]\s*S(…|\.\.\.)/.test(crumb.text)) problems.push(`breadcrumb mid-word ellipsis: "${crumb.text}"`);
      if (crumb.hostOverflow || crumb.hostClipped) {
        problems.push(`breadcrumb host box is narrower than its last-segment content at ${w} (host ${crumb.hostWidth}px, content ${crumb.contentWidth}px, text "${crumb.text}")`);
      }
      if (w >= 1440) {
        const shown = crumb.text.replace(/\s+/g, " ");
        if (!/Ops/i.test(shown) || !/Settings/i.test(shown)) problems.push(`breadcrumb at ${w} is not the full crumb (want Ops ▸ Settings, got "${crumb.text}")`);
        if (crumb.overflow || crumb.ellipsis) problems.push(`breadcrumb at ${w} is truncated ("${crumb.text}")`);
      } else {
        if (/Ops\s*[▸>]\s*S(…|\.\.\.|ettings)/i.test(crumb.text) && /S…|S\.\.\./.test(crumb.text)) {
          problems.push(`breadcrumb below 1440 mid-word ellipsis: "${crumb.text}"`);
        }
        const last = (crumb.text.split(/▸/).pop() || "").trim();
        if (last && /\u2026|\.\.\.$/.test(last) && last.length < 8) problems.push(`breadcrumb collapsed mid-word: "${crumb.text}"`);
      }
    }
  }
  return problems;
}

test("1.2.10 layout: World Developments cards, top-bar crumb, host name at 1024, 1280, 1440 and 1920", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP layout-1.2.10 (NUZEHUB_YTE_LAYOUT_URL / NUZEHUB_YTE_URL not set)");
    return;
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(PREVIEW)) assert.fail(`layout URL must be a loopback http URL, got ${PREVIEW}`);
  const baseUrl = PREVIEW.endsWith("/") ? PREVIEW : `${PREVIEW}/`;
  const browser = await chromium.launch({
    executablePath: SHELL,
    args: ["--use-gl=swiftshader", "--force-device-scale-factor=1"],
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  const problems = [];
  const baselineLog = [];
  try {
    if (BASELINE) {
      if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(BASELINE)) assert.fail(`baseline URL must be a loopback http URL, got ${BASELINE}`);
      const base = BASELINE.endsWith("/") ? BASELINE : `${BASELINE}/`;
      for (const [w, h] of SIZES) {
        const { context, page } = await openApp(browser, base, w, h);
        const found = await collect(page, w);
        for (const p of found) baselineLog.push(`1.2.9 ${w}x${h}: ${p}`);
        await context.close();
      }
      if (!baselineLog.length) baselineLog.push("1.2.9 baseline produced no findings (unexpected if this is a clean 1.2.9 preview)");
      // eslint-disable-next-line no-console
      console.log("1.2.9 layout baseline (expected failures):\n  " + baselineLog.join("\n  "));
    }
    for (const [w, h] of SIZES) {
      const size = `${w}x${h}`;
      const { context, page } = await openApp(browser, baseUrl, w, h);
      const found = await collect(page, w);
      for (const p of found) problems.push(`${size}: ${p}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  if (BASELINE && baselineLog.length) {
    // Persist the 1.2.9 failure log next to the test output for the evidence folder when the suite captures stdout.
    process.stdout.write(`\nNUZEHUB_1_2_9_LAYOUT_FAILURES=${baselineLog.length}\n`);
  }
  assert.deepEqual(problems, [], `1.2.10 layout problems:\n  ${problems.join("\n  ")}`);
});
