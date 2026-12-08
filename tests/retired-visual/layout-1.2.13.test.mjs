// 1.2.13 layout checks at 1024x768, 1280x800 and 1440x900 (extends layout-1.2.12). Each fails on the released 1.2.12
// build (point NUZEHUB_YTE_BASELINE_URL at a 1.2.12 preview to log that) and passes on 1.2.13:
//   ribbon  (fix 1) the Alerts ribbon stays on one row when its alert fits (a short alert at 1280 and 1440) and wraps at
//           a word boundary only when it does not (a long alert at every width): no split word, no ellipsis, no sideways cut.
//   cue     (fix 2) the "Scroll for more" cue sits in a strip below the scroller of News, Brief and Settings: no visible
//           text box overlaps the cue or the strip, at the top and in the middle of the page.
//   news    (fix 2) News at the top shows its first story whole and the second story's title whole (at least 1.5 stories),
//           and its header (title, Refresh, Filters, Article view) is compact (the first story starts within 140 px).
//   tip     (fix 3) every rail tooltip sits right next to its icon (gap 16 px or less, centred on it), has a solid
//           background, covers no HUD panel (the rail itself aside), no Layers row and no globe marker.
//   sitrep  (fix 4) the "Write the brief on your model" button is whole at 1440; at 1024 and 1280 the cyclone and hazard
//           line stays and the button is hidden rather than half cut.
//   share   (fix 5) the disabled "Share brief" button has text contrast of at least 4.5:1 (measured on pixels) and still
//           reads as disabled (dashed border, not just opacity).
// Needs a loopback preview with the synthetic fetch preload (no local model engine): NUZEHUB_YTE_LAYOUT_URL or NUZEHUB_YTE_URL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const BASELINE = process.env.NUZEHUB_YTE_BASELINE_URL || "";
const SIZES = (process.env.NUZEHUB_LAYOUT_SIZES_1213 || "1024x768,1280x800,1440x900")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const ONLY = (process.env.NUZEHUB_LAYOUT_CHECKS_1213 || "ribbon,cue,news,tip,sitrep,share").split(",");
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

function overlap(a, b) {
  return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
}

// ---- fix 1: the Alerts ribbon ------------------------------------------------------------------------------------------------
const SHORT = "Rates held";
const LONG = "Germany and France: the central bank holds rates steady while markets weigh the next move on inflation and growth";
const VERY_LONG = (LONG + " ").repeat(3).trim();

// Runs in the page: the ribbon with every alert's text replaced by `text` (a DOM edit: the layout is what is under test).
function measureRibbon(text) {
  const ribbon = document.querySelector('button[aria-label="Alerts"]');
  if (!ribbon) return { error: "Alerts ribbon not found" };
  let texts = [...ribbon.querySelectorAll("[data-alert-text]")];
  if (!texts.length) texts = [...ribbon.querySelectorAll("span")].filter((s) => s.children.length === 0 && (s.textContent || "").trim().length >= 12);
  if (!texts.length) return { error: "Alerts ribbon has no alert text (need the synthetic alerts)" };
  for (const el of texts) el.textContent = text;
  const vis = (e) => getComputedStyle(e).visibility === "visible";
  const t = texts.find((e) => vis(e)) || texts[0];
  const row = t.parentElement;
  const rr = ribbon.getBoundingClientRect();
  const tr = t.getBoundingClientRect();
  // the other items of the visible alert (label, time, tag, counter)
  // (the counter may sit after the text, so only the label, time and tag set where the first row ends)
  const others = [...row.children].filter((c) => c !== t && !c.matches(".alerts-count") && c.getBoundingClientRect().width > 0).map((c) => c.getBoundingClientRect());
  const headBottom = others.length ? Math.min(...others.map((r) => r.bottom)) : tr.top;
  const node = t.firstChild;
  let split = 0;
  let words = 0;
  if (node && node.nodeType === 3) {
    const re = /\S+/g;
    let m;
    while ((m = re.exec(node.textContent))) {
      const rg = document.createRange();
      rg.setStart(node, m.index);
      rg.setEnd(node, m.index + m[0].length);
      words += 1;
      if (rg.getClientRects().length > 1) split += 1;
    }
  }
  const lh = parseFloat(getComputedStyle(t).lineHeight) || 16;
  return {
    h: Math.round(rr.height),
    ownRow: tr.top >= headBottom - 2,
    lines: Math.round(tr.height / lh),
    split,
    words,
    cutX: t.scrollWidth > t.clientWidth + 1,
    ellipsis: getComputedStyle(t).textOverflow === "ellipsis",
    overflowX: ribbon.scrollWidth > ribbon.clientWidth + 1,
  };
}

async function checkRibbon(page, w) {
  const problems = [];
  await rail(page, "Ops");
  await page.waitForTimeout(2000);
  if (w >= 1280) {
    const s = await page.evaluate(measureRibbon, SHORT);
    await page.waitForTimeout(150);
    const s2 = await page.evaluate(() => {
      const r = document.querySelector('button[aria-label="Alerts"]')?.getBoundingClientRect();
      return r ? Math.round(r.height) : 0;
    });
    if (s.error) problems.push(s.error);
    else {
      if (s.ownRow) problems.push(`a short alert ("${SHORT}") still wraps to a second row in the Alerts ribbon`);
      if (s2 > 40) problems.push(`the Alerts ribbon is ${s2} px tall for a short alert, want one row (about 32 px)`);
    }
  }
  for (const [label, text] of [["long", LONG], ["very long", VERY_LONG]]) {
    const l = await page.evaluate(measureRibbon, text);
    if (l.error) {
      problems.push(l.error);
      continue;
    }
    if (label === "long" && !l.ownRow) problems.push("a long alert does not wrap to its own row in the Alerts ribbon");
    if (l.split) problems.push(`a ${label} alert splits ${l.split} word(s) across lines in the Alerts ribbon`);
    if (l.cutX || l.overflowX) problems.push(`a ${label} alert is cut sideways in the Alerts ribbon`);
    if (l.ellipsis) problems.push(`a ${label} alert ends in an ellipsis in the Alerts ribbon`);
    if (l.lines > 2) problems.push(`a ${label} alert takes ${l.lines} lines in the Alerts ribbon, want at most 2`);
  }
  await page.evaluate(() => location.reload()).catch(() => {});
  await page.waitForTimeout(3500);
  await page.evaluate((id) => window.__nuzehubTheme?.(id), THEME);
  return problems;
}

// ---- fix 2: the scroll cue strip, News -------------------------------------------------------------------------------------------
// Runs in the page: text boxes of the open page panel that are visible (clipped to the scroller) and overlap the cue or its strip.
function inspectCue(pos) {
  const panel = [...document.querySelectorAll(".hud-panel")].find((p) => p.querySelector("[data-page-overlay]") && getComputedStyle(p).visibility !== "hidden" && !p.closest("[hidden]") && p.getBoundingClientRect().width > 0);
  if (!panel) return { error: "no page panel is open" };
  const body = panel.querySelector(".hud-scroll--page");
  if (!body) return { error: "page panel has no scroller" };
  body.scrollTop = pos === "mid" ? Math.max(0, (body.scrollHeight - body.clientHeight) / 2) : pos === "end" ? body.scrollHeight : 0;
  const bb = body.getBoundingClientRect();
  const cue = panel.querySelector("[data-scroll-more]");
  const strip = panel.querySelector("[data-scroll-strip]");
  const scrolls = body.scrollHeight > body.clientHeight + 2;
  const out = { label: panel.getAttribute("aria-label"), scrolls, cue: Boolean(cue), strip: Boolean(strip), overlaps: [], stripBelow: true, cueAbsolute: false, scrollerBottom: Math.round(bb.bottom) };
  const boxes = [cue, strip].filter(Boolean).map((e) => e.getBoundingClientRect());
  if (strip) {
    const sr = strip.getBoundingClientRect();
    out.stripBelow = sr.top >= bb.bottom - 1;
    out.stripH = Math.round(sr.height);
  }
  if (cue) out.cueAbsolute = getComputedStyle(cue).position === "absolute" || getComputedStyle(cue).position === "fixed";
  // every text box in the whole panel (header, body), clipped to the scroller when it sits inside the scroller
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!(n.textContent || "").trim()) continue;
    if (cue && cue.contains(n.parentElement)) continue;
    const inBody = body.contains(n.parentElement);
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (!r.width || !r.height) continue;
      let top = r.top;
      let bottom = r.bottom;
      if (inBody) {
        if (r.bottom <= bb.top || r.top >= bb.bottom || r.right <= bb.left || r.left >= bb.right) continue;
        top = Math.max(top, bb.top);
        bottom = Math.min(bottom, bb.bottom);
      }
      for (const b of boxes) {
        if (r.left < b.right - 1 && r.right > b.left + 1 && top < b.bottom - 1 && bottom > b.top + 1) out.overlaps.push((n.textContent || "").trim().slice(0, 28));
      }
    }
  }
  return out;
}

async function checkCue(page, name) {
  const problems = [];
  await rail(page, name);
  await page.waitForTimeout(2000);
  for (const pos of ["top", "mid"]) {
    await page.mouse.move(2, 2);
    const c = await page.evaluate(inspectCue, pos);
    await page.waitForTimeout(200);
    if (c.error) {
      problems.push(`${name}: ${c.error}`);
      break;
    }
    if (!c.scrolls) continue;
    if (!c.strip) problems.push(`${name} has no cue strip below its scroller (${pos})`);
    if (c.strip && !c.stripBelow) problems.push(`${name} cue strip is inside the scroller, so it covers its content (${pos})`);
    if (c.cueAbsolute) problems.push(`${name} scroll cue floats over the content (position absolute) (${pos})`);
    if (pos === "top" && !c.cue) problems.push(`${name} shows no "Scroll for more" cue at the top of a scrolling page`);
    if (c.overlaps.length) problems.push(`${name} scroll cue overlaps ${c.overlaps.length} text box(es) at the ${pos} of the page ("${c.overlaps[0]}")`);
  }
  // the end of the page: the cue goes, the strip (and so the scroller height) stays
  const top = await page.evaluate(inspectCue, "top");
  await page.waitForTimeout(400);
  await page.evaluate(inspectCue, "end");
  await page.waitForTimeout(500);
  const end = await page.evaluate(inspectCue, "end");
  if (!top.error && !end.error && top.scrolls) {
    if (end.cue) problems.push(`${name} still shows the scroll cue at the end of the page`);
    if (end.scrollerBottom !== top.scrollerBottom) problems.push(`${name} scroller height changes between the top and the end of the page (${top.scrollerBottom} vs ${end.scrollerBottom})`);
  }
  await page.evaluate(inspectCue, "top");
  await page.waitForTimeout(300);
  return problems;
}

async function checkNews(page) {
  const problems = [];
  await rail(page, "News");
  await page.waitForTimeout(2000);
  const s = await page.evaluate(() => {
    const panel = [...document.querySelectorAll(".hud-panel")].find((p) => p.querySelector("[data-page-overlay]") && getComputedStyle(p).visibility !== "hidden" && !p.closest("[hidden]") && p.getBoundingClientRect().width > 0);
    if (!panel) return { error: "no page panel is open" };
    const body = panel.querySelector(".hud-scroll--page");
    body.scrollTop = 0;
    const b = body.getBoundingClientRect();
    const rows = [...panel.querySelectorAll('[data-nav-target^="news:"]')];
    if (rows.length < 3) return { error: `News lists ${rows.length} stories (need the synthetic feed)` };
    const titleOf = (li) => li.querySelector(".leading-snug") || li.querySelector("a, button");
    const box = (e) => e.getBoundingClientRect();
    const first = box(rows[0]);
    const second = box(rows[1]);
    const t2 = box(titleOf(rows[1]));
    return {
      firstTop: Math.round(first.top - b.top),
      firstH: Math.round(first.height),
      firstWhole: first.top >= b.top - 1 && first.bottom <= b.bottom + 1,
      secondTitleWhole: t2.top >= b.top - 1 && t2.bottom <= b.bottom + 1,
      secondShown: Math.round(Math.min(second.bottom, b.bottom) - second.top),
      secondH: Math.round(second.height),
      visibleH: Math.round(b.bottom - first.top),
      scrollerH: Math.round(b.height),
    };
  });
  if (s.error) return [s.error];
  if (!s.firstWhole) problems.push(`News first story is not whole at the top (${s.firstH} px tall, ${s.visibleH} px visible)`);
  if (!s.secondTitleWhole) problems.push(`News second story's title is not fully visible at the top (story ${s.secondH} px, ${s.secondShown} px shown, scroller ${s.scrollerH} px)`);
  if (s.visibleH < 1.5 * s.firstH) problems.push(`News shows fewer than 1.5 stories at the top (${s.visibleH} px visible, a story is ${s.firstH} px)`);
  if (s.firstTop > 140) problems.push(`News header is ${s.firstTop} px tall before the first story, want 140 px or less`);
  return problems;
}

// ---- fix 3: rail tooltips ----------------------------------------------------------------------------------------------------
async function inspectTip(page, name) {
  const btn = page.locator(`nav[aria-label="Desk"] button[aria-label="${name}"]`).first();
  await btn.hover();
  await page.waitForTimeout(300);
  return page.evaluate((label) => {
    const button = document.querySelector(`nav[aria-label="Desk"] button[aria-label="${label}"]`);
    const tip = button && [...button.querySelectorAll("span")].reverse().find((el) => (el.textContent || "").trim().toLowerCase() === label.toLowerCase());
    if (!tip) return { error: `${label} tooltip not found` };
    const t = tip.getBoundingClientRect();
    if (!t.width) return { error: `${label} tooltip not shown on hover` };
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    const b = button.getBoundingClientRect();
    const rail = button.closest('nav[aria-label="Desk"]');
    const panels = [...document.querySelectorAll("[data-hud-zone] .hud-panel, [data-hud-zone].hud-panel")]
      .filter((el) => !rail.contains(el) && !el.contains(rail))
      .map((el) => ({ name: el.getAttribute("aria-label") || "panel", ...box(el) }))
      .filter((p) => p.right > p.left && p.bottom > p.top);
    const layers = document.querySelector('[aria-label="Layers"]');
    const layerRows = layers ? [...layers.querySelectorAll("li, button, label")].map(box).filter((p) => p.right > p.left && p.bottom > p.top) : [];
    // 1.2.14: the tags are drawn on a canvas; the page reports their boxes (window.__nuzehubGlobeTagRects).
    const canvasTags = typeof window.__nuzehubGlobeTagRects === "function" ? window.__nuzehubGlobeTagRects() : [];
    const tags = [...document.querySelectorAll(".globe-tag")].filter((e) => !e.hasAttribute("data-culled") && getComputedStyle(e).display !== "none").map(box).concat(canvasTags).filter((p) => p.right > p.left);
    const bg = getComputedStyle(tip).backgroundColor;
    let alpha = 1;
    const m = /rgba\(([^)]*)\)/.exec(bg);
    if (m) alpha = parseFloat(m[1].split(",")[3]);
    return { tip: box(tip), btn: box(button), panels, layerRows, tags, alpha, bg, gap: Math.max(0, t.left - b.right, b.left - t.right), dy: (t.top + t.bottom) / 2 - (b.top + b.bottom) / 2, width: t.width };
  }, name);
}

async function checkTips(page) {
  const problems = [];
  await rail(page, "Ops");
  await page.waitForTimeout(1500);
  const names = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Desk"] button[aria-label]')].map((b) => b.getAttribute("aria-label")));
  if (names.length < 6) problems.push(`rail tooltips: only ${names.length} rail buttons found`);
  for (const name of names) {
    const t = await inspectTip(page, name);
    if (t.error) {
      problems.push(`rail tooltip: ${t.error}`);
      continue;
    }
    if (t.gap > 16) problems.push(`${name} rail tooltip floats ${Math.round(t.gap)} px from its icon, want 16 px or less`);
    if (Math.abs(t.dy) > 4) problems.push(`${name} rail tooltip is ${Math.round(t.dy)} px off the vertical centre of its icon`);
    if (t.alpha < 0.999) problems.push(`${name} rail tooltip background is not solid (${t.bg})`);
    for (const p of t.panels) if (overlap(t.tip, p)) problems.push(`${name} rail tooltip covers the ${p.name} panel (tip ${Math.round(t.tip.left)}-${Math.round(t.tip.right)} x ${Math.round(t.tip.top)}-${Math.round(t.tip.bottom)})`);
    if (t.layerRows.find((r) => overlap(t.tip, r))) problems.push(`${name} rail tooltip covers a Layers row`);
    if (t.tags.find((r) => overlap(t.tip, r))) problems.push(`${name} rail tooltip covers a globe marker`);
    if (t.tip.left < -0.5) problems.push(`${name} rail tooltip is cut by the window edge`);
  }
  await page.mouse.move(700, 400);
  return problems;
}

// ---- fix 4: Sitrep button ----------------------------------------------------------------------------------------------------
function inspectSitrepCta() {
  const panel = document.querySelector('[aria-label="SITREP"]');
  if (!panel) return { error: "SITREP panel not found" };
  const body = panel.querySelector(".sit-body");
  if (!body) return { error: "SITREP has no body" };
  const bs = getComputedStyle(body);
  const br = body.getBoundingClientRect();
  const limit = br.bottom - parseFloat(bs.paddingBottom) - parseFloat(bs.borderBottomWidth);
  const cta = [...panel.querySelectorAll("button")].find((b) => /Write the brief on your model/.test(b.textContent || ""));
  const shown = (e) => Boolean(e) && getComputedStyle(e).display !== "none" && e.getBoundingClientRect().height > 0;
  const hz = panel.querySelector(".sit-hz-top");
  const items = [...panel.querySelectorAll("[data-world-dev-item]")];
  const list = panel.querySelector("[data-world-dev-box]");
  const ribbon = document.querySelector('button[aria-label="Alerts"]');
  const out = { diag: `ribbon ${ribbon ? Math.round(ribbon.getBoundingClientRect().height) : 0} px, body ${Math.round(br.height)} px, list ${list ? Math.round(list.getBoundingClientRect().height) : 0} px, button ${cta ? Math.round(cta.getBoundingClientRect().height) : 0} px, display ${cta ? getComputedStyle(cta).display : "-"}, inner ${Math.round(body.clientHeight - parseFloat(bs.paddingTop) - parseFloat(bs.paddingBottom))} px, parts ${[...body.children].filter((c) => getComputedStyle(c).display !== "none").map((c) => String(c.className || c.tagName).split(" ")[0].slice(0, 12) + ":" + c.offsetHeight).join(" ")}`, density: body.dataset.sitDensity ?? "", hasCta: Boolean(cta), ctaShown: shown(cta), hazShown: shown(hz), hazText: hz ? (hz.textContent || "").trim().slice(0, 40) : "", rows: items.length, briefText: Boolean(panel.querySelector("[data-brief-excerpt]")) };
  if (cta && shown(cta)) {
    const r = cta.getBoundingClientRect();
    out.ctaWhole = r.bottom <= limit + 1 && r.top >= br.top - 1 && r.right <= br.right + 1 && r.left >= br.left - 1;
    out.ctaTop = Math.round(r.top);
    out.ctaBottom = Math.round(r.bottom);
    out.limit = Math.round(limit);
    // not covered by the list or any other element
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    out.ctaReachable = Boolean(hit) && (hit === cta || cta.contains(hit));
  }
  return out;
}

async function checkSitrep(page, w) {
  const problems = [];
  await rail(page, "Ops");
  await page.waitForTimeout(1500);
  // layout-1.2.10 sets a very long display name through Settings and leaves it on the shared test server (and the layout
  // tests run in parallel), which wraps the Sitrep greeting to two lines: 22 px the button has no room for. This test
  // measures the default desk, so clear the name through Settings first (synthetic server, nothing of David's).
  for (let tries = 0; tries < 6; tries++) {
    const named = await page.evaluate(() => {
      const e = document.querySelector(`[aria-label="SITREP"] .sit-greet`);
      return Boolean(e) && e.hasAttribute("data-desk-name");
    });
    if (!named) break;
    await rail(page, "Settings");
    const field = page.locator("#display-name").first();
    await field.waitFor({ state: "attached", timeout: 20000 });
    await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await field.fill("");
    await rail(page, "Ops");
    await page.waitForTimeout(1500);
  }
  let s = await page.evaluate(inspectSitrepCta);
  // the panel measures itself a frame after its inputs change, so let it settle
  let steady = 0;
  for (let i = 0; i < 20 && !s.error && steady < 5; i++) {
    await page.waitForTimeout(400);
    const n = await page.evaluate(inspectSitrepCta);
    steady = n.diag === s.diag && n.density === s.density && n.ctaShown === s.ctaShown && n.hazShown === s.hazShown ? steady + 1 : 0;
    s = n;
  }
  if (s.error) return [`Sitrep: ${s.error}`];
  if (s.briefText) return ["Sitrep: a written brief is showing, so the button is gone (need the synthetic run with no local model engine)"];
  if (!s.hasCta) problems.push('Sitrep has no "Write the brief on your model" button');
  if (w >= 1440) {
    if (!s.ctaShown) problems.push(`the "Write the brief on your model" button is hidden at ${w} px wide (density ${s.density}; ${s.diag})`);
    else if (!s.ctaWhole) problems.push(`the "Write the brief on your model" button is not whole (bottom ${s.ctaBottom} > ${s.limit})`);
    else if (!s.ctaReachable) problems.push('the "Write the brief on your model" button is covered by another element');
  } else if (s.ctaShown && !s.ctaWhole) {
    problems.push(`the "Write the brief on your model" button is half cut at ${w} px wide (bottom ${s.ctaBottom} > ${s.limit})`);
  }
  if (!s.hazShown) problems.push(`the cyclone and hazard line is hidden at ${w} px wide (density ${s.density}, button ${s.ctaShown ? "shown" : "hidden"})`);
  if (s.rows < 3) problems.push(`Sitrep lists ${s.rows} World Developments rows (need the synthetic geo feed)`);
  return problems;
}

// ---- fix 5: the disabled Share brief button --------------------------------------------------------------------------------
async function checkShare(page) {
  const problems = [];
  await rail(page, "Brief");
  await page.waitForTimeout(2000);
  const info = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => /Share brief/.test(x.textContent || ""));
    if (!b) return null;
    b.scrollIntoView({ block: "center" });
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    return { disabled: b.disabled, opacity: cs.opacity, border: cs.borderTopStyle, rect: { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) } };
  });
  if (!info) return ["Share brief button not found on the Brief page"];
  if (!info.disabled) return ["Share brief is enabled (need the synthetic run with no written brief)"];
  await page.mouse.move(2, 2);
  await page.waitForTimeout(300);
  const buf = await page.screenshot({ clip: info.rect });
  const px = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const lum = (r, g2, b2) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g2) + 0.0722 * f(b2);
    };
    // background: the commonest colour inside the button (4 px border skipped); text: the pixel furthest in contrast from it
    const counts = new Map();
    for (let y = 4; y < c.height - 4; y++) for (let x = 4; x < c.width - 4; x++) {
      const i = (y * c.width + x) * 4;
      const k = d[i] + "," + d[i + 1] + "," + d[i + 2];
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const bg = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
    const lb = lum(...bg);
    let best = 1;
    for (let y = 4; y < c.height - 4; y++) for (let x = 4; x < c.width - 4; x++) {
      const i = (y * c.width + x) * 4;
      const l = lum(d[i], d[i + 1], d[i + 2]);
      best = Math.max(best, (Math.max(l, lb) + 0.05) / (Math.min(l, lb) + 0.05));
    }
    return Math.round(best * 100) / 100;
  }, buf.toString("base64"));
  if (px < 4.5) problems.push(`the disabled Share brief text has ${px}:1 contrast, want 4.5:1 or better`);
  if (info.border !== "dashed") problems.push(`the disabled Share brief button does not read as disabled by shape (border ${info.border}, want dashed; opacity ${info.opacity})`);
  return problems;
}

async function collect(page, w) {
  const problems = [];
  if (ONLY.includes("ribbon")) problems.push(...(await checkRibbon(page, w)));
  if (ONLY.includes("sitrep")) problems.push(...(await checkSitrep(page, w)));
  if (ONLY.includes("tip")) problems.push(...(await checkTips(page)));
  if (ONLY.includes("cue")) for (const name of ["News", "Brief", "Settings"]) problems.push(...(await checkCue(page, name)));
  if (ONLY.includes("news")) problems.push(...(await checkNews(page)));
  if (ONLY.includes("share")) problems.push(...(await checkShare(page)));
  return problems;
}

test("1.2.13 layout: one-row Alerts ribbon, cue strip clear of text, tooltips beside icons, whole Sitrep button, readable Share brief at 1024, 1280, 1440", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP layout-1.2.13 (NUZEHUB_YTE_LAYOUT_URL / NUZEHUB_YTE_URL not set)");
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
        for (const p of await collect(page, w)) baselineLog.push(`1.2.12 ${w}x${h} ${THEME}: ${p}`);
        await context.close();
      }
      if (!baselineLog.length) baselineLog.push("1.2.12 baseline produced no findings (unexpected for a clean 1.2.12 preview)");
      // eslint-disable-next-line no-console
      console.log("1.2.12 layout baseline (expected failures):\n  " + baselineLog.join("\n  "));
      process.stdout.write(`\nNUZEHUB_1_2_12_LAYOUT_FAILURES=${baselineLog.length}\n`);
    }
    for (const [w, h] of SIZES) {
      const { context, page } = await openApp(browser, baseUrl, w, h);
      for (const p of await collect(page, w)) problems.push(`${w}x${h}: ${p}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(problems, [], `1.2.13 layout problems:\n  ${problems.join("\n  ")}`);
});
