// 1.2.12 layout checks at 1024x768, 1280x800 and 1440x900 (extends layout-1.2.11). Each fails on the released 1.2.11
// build (point NUZEHUB_YTE_BASELINE_URL at a 1.2.11 preview to log that) and passes on 1.2.12:
//   titles  (fix 2) Ops Sitrep shows 3 whole World Developments items, and no title is cut with an ellipsis at fewer
//           than two lines (1.2.11 clamped titles to one line under 861 px tall: "drought cuts harves...").
//   whole   (fix 1) every displayed Sitrep element, the "Write the brief on your model" button included, sits wholly
//           inside the panel body (1.2.11 left it half cut under World Developments item 03).
//   tip     (fix 3) the HISTORY and BRIEF rail tooltips overlap no HUD panel (1.2.13: the rail itself is not a panel here, the
//           tooltip is now a label chip over its own icon), so no Layers row (1.2.11 covered the E
//           and the row number of "Exchanges").
//   alerts  (fix 4) the Alerts ribbon time carries an ET label ("15:47 ET").
//   settings (fix 7) the Settings modal scrolls with a visible themed scrollbar and a "Scroll for more" cue, stays opaque,
//           and its last Appearance control can be scrolled into view and is not covered.
//   brief   (fix 8) Brief scrolls (scrollbar and cue), no Geopolitics card is clipped, no Natural hazards row is cut.
//   wrap    (fix 9) the Alerts ribbon text is never cut mid-word: it wraps to whole words on a second line.
//   news    (fix 10) News shows at least two stories at the top (the second one at least 60 px), with a visible scrollbar and cue.
// Needs a loopback preview with the synthetic fetch preload: NUZEHUB_YTE_LAYOUT_URL or NUZEHUB_YTE_URL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const BASELINE = process.env.NUZEHUB_YTE_BASELINE_URL || "";
const SIZES = (process.env.NUZEHUB_LAYOUT_SIZES_1212 || "1024x768,1280x800,1440x900")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const ONLY = (process.env.NUZEHUB_LAYOUT_CHECKS_1212 || "titles,whole,tip,alerts,wrap,settings,brief,news").split(",");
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

// Runs in the page. Whole World Developments rows (visible window = box clipped by every overflow ancestor and the
// whole-row clip-path) and the title line counts; plus the whole-element check on every displayed Sitrep child.
function inspectSitrep() {
  const panel = document.querySelector('[aria-label="SITREP"]');
  if (!panel) return { error: "SITREP panel not found" };
  const items = [...panel.querySelectorAll("[data-world-dev-item]")];
  if (!items.length) return { error: "no World Developments items (need the synthetic geo feed)" };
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
    const title = li.querySelector(".sit-title, span[class*=line-clamp]");
    let lines = 0;
    let cut = false;
    let text = "";
    if (title) {
      const lh = parseFloat(getComputedStyle(title).lineHeight) || 18;
      lines = Math.round(title.clientHeight / lh);
      cut = title.scrollHeight > title.clientHeight + 1;
      text = (title.textContent || "").trim().slice(0, 40);
    }
    return { index: i + 1, whole, partial, top: Math.round(r.top), bottom: Math.round(r.bottom), viewBottom: Math.round(v.bottom), lines, cut, text };
  });
  const body = panel.querySelector(".sit-body") || panel.querySelector("header + div");
  const bs = getComputedStyle(body);
  const br = body.getBoundingClientRect();
  const limit = br.bottom - parseFloat(bs.paddingBottom) - parseFloat(bs.borderBottomWidth);
  const children = [...body.children]
    .filter((c) => getComputedStyle(c).display !== "none" && c.getBoundingClientRect().height > 0 && !c.hasAttribute("data-world-dev-box"))
    .map((c) => {
      const r = c.getBoundingClientRect();
      return { text: (c.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom), limit: Math.round(limit), whole: r.bottom <= limit + 1 };
    });
  const wb = panel.querySelector("[data-world-dev-box]"); return { rows, whole: rows.filter((row) => row.whole).length, children, density: body.dataset.sitDensity ?? "", boxH: wb ? Math.round(wb.getBoundingClientRect().height) : 0, boxStyleH: wb ? wb.style.height : "", rowH: rows.map((r) => r.bottom - r.top).join("/") };
}

function overlap(a, b) {
  return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
}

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
    const panels = [...document.querySelectorAll("[data-hud-zone] .hud-panel, [data-hud-zone].hud-panel")]
      .map((el) => ({ name: el.getAttribute("aria-label") || "panel", ...box(el) }))
      .filter((p) => p.right > p.left && p.bottom > p.top);
    const layers = document.querySelector('[aria-label="Layers"]');
    const rowsBoxes = layers ? [...layers.querySelectorAll("li, button, label")].map(box).filter((p) => p.right > p.left && p.bottom > p.top) : [];
    return { tip: { top: t.top, bottom: t.bottom, left: t.left, right: t.right }, panels, layerRows: rowsBoxes };
  }, name);
}

async function inspectAlerts(page) {
  return page.evaluate(() => {
    const ribbon = document.querySelector('button[aria-label="Alerts"]');
    if (!ribbon) return { error: "Alerts ribbon not found" };
    const times = [...ribbon.querySelectorAll(".hud-num")].map((el) => (el.textContent || "").trim()).filter((s) => /^\d{1,2}:\d{2}/.test(s));
    const quiet = /Quiet/.test(ribbon.textContent || "");
    return { times, quiet };
  });
}

// Runs in the page: the open page panel (Settings, Brief, News, ...), its scroller and the scroll cue.
function inspectPanel() {
  const panel = [...document.querySelectorAll('.hud-panel')].find((p) => p.querySelector('[data-page-overlay]') && getComputedStyle(p).visibility !== 'hidden' && !p.closest('[hidden]') && p.getBoundingClientRect().width > 0);
  if (!panel) return { error: 'no page panel is open' };
  const body = panel.querySelector('.hud-scroll--page');
  if (!body) return { error: 'page panel has no scroller' };
  const cs = getComputedStyle(body);
  const sb = getComputedStyle(body, '::-webkit-scrollbar');
  const pcs = getComputedStyle(panel);
  const bg = pcs.backgroundColor;
  let alpha = 1;
  const slash = bg.indexOf('/');
  if (slash > 0) alpha = parseFloat(bg.slice(slash + 1));
  else if (bg.startsWith('rgba(')) alpha = parseFloat(bg.slice(5, -1).split(',')[3]);
  const r = body.getBoundingClientRect();
  return {
    label: panel.getAttribute('aria-label'),
    scrolls: body.scrollHeight > body.clientHeight + 2,
    overflowY: cs.overflowY,
    sbWidth: parseFloat(sb.width) || 0,
    cue: Boolean(panel.querySelector('[data-scroll-more]')),
    opaque: alpha >= 0.999 && (pcs.backdropFilter === 'none' || pcs.backdropFilter === ''),
    white: bg.replace(/ /g, '') === 'rgb(255,255,255)',
    top: r.top,
    bottom: r.bottom,
    left: r.left,
    right: r.right,
    overX: body.scrollWidth > body.clientWidth + 1,
  };
}

async function scrollPanel(page, where) {
  await page.evaluate((w) => {
    const panel = [...document.querySelectorAll('.hud-panel')].find((p) => p.querySelector('[data-page-overlay]') && getComputedStyle(p).visibility !== 'hidden' && !p.closest('[hidden]') && p.getBoundingClientRect().width > 0);
    const body = panel && panel.querySelector('.hud-scroll--page');
    if (body) body.scrollTop = w === 'end' ? body.scrollHeight : 0;
  }, where);
  await page.waitForTimeout(250);
}

function scrollProblems(name, info, wantCue) {
  const out = [];
  if (info.error) return [name + ': ' + info.error];
  if (info.scrolls && info.overflowY !== 'auto' && info.overflowY !== 'scroll') out.push(name + ' body is taller than its panel and does not scroll (overflow-y ' + info.overflowY + ')');
  if (info.scrolls && info.sbWidth < 8) out.push(name + ' scrollbar is not a visible themed bar (width ' + info.sbWidth + ' px)');
  if (info.scrolls && wantCue && !info.cue) out.push(name + ' shows no scroll cue while more content is below');
  if (info.white) out.push(name + ' panel is #ffffff');
  return out;
}

async function checkSettings(page) {
  const problems = [];
  await rail(page, 'Settings');
  await page.waitForTimeout(1800);
  await scrollPanel(page, 'top');
  const info = await page.evaluate(inspectPanel);
  problems.push(...scrollProblems('Settings', info, true));
  if (info.error) return problems;
  if (!info.opaque) problems.push('Settings modal is not opaque');
  const last = await page.evaluate(() => {
    const panel = [...document.querySelectorAll('.hud-panel')].find((p) => p.querySelector('[data-page-overlay]') && getComputedStyle(p).visibility !== 'hidden' && !p.closest('[hidden]') && p.getBoundingClientRect().width > 0);
    const body = panel.querySelector('.hud-scroll--page');
    const head = [...panel.querySelectorAll('h2, h3')].find((h) => (h.textContent || '').trim() === 'Appearance');
    if (!head) return { error: 'Appearance heading not found' };
    let card = head.parentElement;
    for (let i = 0; i < 5 && card && card.querySelectorAll('button, input, select').length < 3; i++) card = card.parentElement;
    const controls = [...card.querySelectorAll('button, input, select, [role=radio]')].filter((c) => c.getBoundingClientRect().height > 0);
    const el = controls[controls.length - 1];
    if (!el) return { error: 'Appearance has no controls' };
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30);
    return { label, visible: r.top >= b.top - 1 && r.bottom <= b.bottom + 1, reachable: Boolean(hit) && (hit === el || el.contains(hit) || hit.contains(el)) };
  });
  if (last.error) problems.push('Settings: ' + last.error);
  else {
    if (!last.visible) problems.push('the last Appearance control (' + last.label + ') cannot be scrolled into view');
    if (!last.reachable) problems.push('the last Appearance control (' + last.label + ') is covered after scrolling to it');
  }
  await scrollPanel(page, 'end');
  const end = await page.evaluate(inspectPanel);
  if (end.cue) problems.push('Settings still shows the scroll cue at the end of the page');
  await scrollPanel(page, 'top');
  return problems;
}

async function checkBrief(page) {
  const problems = [];
  await rail(page, 'Brief');
  await page.waitForTimeout(1800);
  await scrollPanel(page, 'top');
  const info = await page.evaluate(inspectPanel);
  problems.push(...scrollProblems('Brief', info, true));
  if (info.error) return problems;
  if (info.overX) problems.push('Brief page scrolls sideways (a card is wider than the panel)');
  const cards = await page.evaluate(() => {
    const panel = [...document.querySelectorAll('.hud-panel')].find((p) => p.querySelector('[data-page-overlay]') && getComputedStyle(p).visibility !== 'hidden' && !p.closest('[hidden]') && p.getBoundingClientRect().width > 0);
    const body = panel.querySelector('.hud-scroll--page');
    const b = body.getBoundingClientRect();
    const out = { geo: 0, geoBad: [], hazBad: [] };
    const head = [...panel.querySelectorAll('h2, h3')].find((h) => (h.textContent || '').trim() === 'Geopolitics');
    if (head) {
      let box = head.parentElement;
      for (let i = 0; i < 5 && box && box.querySelectorAll('li').length < 1; i++) box = box.parentElement;
      for (const li of box.querySelectorAll('li')) {
        li.scrollIntoView({ block: 'nearest' });
        const r = li.getBoundingClientRect();
        out.geo += 1;
        if (r.top < b.top - 1 || r.bottom > b.bottom + 1) out.geoBad.push('top ' + Math.round(r.top) + ' bottom ' + Math.round(r.bottom) + ' outside ' + Math.round(b.top) + '-' + Math.round(b.bottom));
        if (r.right > b.right + 1 || r.left < b.left - 1 || li.scrollWidth > li.clientWidth + 1) out.geoBad.push('wider than the panel');
      }
    }
    for (const span of panel.querySelectorAll('[data-brief-hazards] button span')) {
      if (span.scrollWidth > span.clientWidth + 1 && getComputedStyle(span).textOverflow === 'ellipsis') out.hazBad.push((span.textContent || '').trim().slice(0, 30));
    }
    body.scrollTop = 0;
    return out;
  });
  if (!cards.geo) problems.push('Brief shows no Geopolitics cards (need the synthetic geo feed)');
  for (const bad of cards.geoBad.slice(0, 3)) problems.push('a Geopolitics card is clipped: ' + bad);
  for (const bad of cards.hazBad.slice(0, 3)) problems.push('a Natural hazards row is cut with an ellipsis: ' + bad);
  return problems;
}

async function checkNews(page) {
  const problems = [];
  await rail(page, 'News');
  await page.waitForTimeout(2000);
  await scrollPanel(page, 'top');
  const info = await page.evaluate(inspectPanel);
  problems.push(...scrollProblems('News', info, true));
  if (info.error) return problems;
  const whole = await page.evaluate(() => {
    const panel = [...document.querySelectorAll('.hud-panel')].find((p) => p.querySelector('[data-page-overlay]') && getComputedStyle(p).visibility !== 'hidden' && !p.closest('[hidden]') && p.getBoundingClientRect().width > 0);
    const b = panel.querySelector('.hud-scroll--page').getBoundingClientRect();
    const rows = [...panel.querySelectorAll('[data-nav-target^="news:"]')];
    const first = rows[0] ? Math.round(rows[0].getBoundingClientRect().height) : 0; const shown = rows.filter((li) => { const r = li.getBoundingClientRect(); return r.top < b.bottom - 60 && r.bottom > b.top; }).length; return { first, shown, panelW: Math.round(b.width), total: rows.length, whole: rows.filter((li) => { const r = li.getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; }).length };
  });
  if (whole.total < 3) problems.push('News lists ' + whole.total + ' stories (need the synthetic feed)');
  else if (whole.shown < 2) problems.push('News shows ' + whole.shown + ' stor' + (whole.shown === 1 ? 'y' : 'ies') + ' at the top (' + whole.whole + ' whole), want at least 2 (first story ' + whole.first + ' px tall, panel ' + whole.panelW + ' px wide)');
  return problems;
}

async function checkWrap(page) {
  await rail(page, 'Ops');
  await page.waitForTimeout(1500);
  const a = await page.evaluate(() => {
    const ribbon = document.querySelector('button[aria-label="Alerts"]');
    if (!ribbon) return { error: 'Alerts ribbon not found' };
    const leaves = [...ribbon.querySelectorAll('span')].filter((s) => s.children.length === 0);
    leaves.sort((x, y) => (y.textContent || '').length - (x.textContent || '').length);
    const t = leaves[0];
    if (!t || (t.textContent || '').length < 12) return { quiet: true };
    return { text: (t.textContent || '').trim().slice(0, 40), cutX: t.scrollWidth > t.clientWidth + 1, cutY: t.scrollHeight > t.clientHeight + 1, ribbonH: Math.round(ribbon.getBoundingClientRect().height), wrap: ribbon.hasAttribute('data-wrap'), sw: t.scrollWidth, cw: t.clientWidth };
  });
  const problems = [];
  if (a.error) problems.push(a.error);
  else if (a.cutX) problems.push('Alerts ribbon text is cut mid-word ("' + a.text + '...", wrap ' + a.wrap + ', ' + a.sw + ' > ' + a.cw + ' px)');
  else if (a.cutY) problems.push('Alerts ribbon text is cut after its second line ("' + a.text + '...")');
  return problems;
}

async function collect(page) {
  const problems = [];
  await rail(page, "Ops");
  await page.waitForTimeout(1500);
  if (ONLY.includes("titles") || ONLY.includes("whole")) {
    // The panel measures itself a frame after its inputs change (feeds, hazards, fonts), so give it a moment to settle.
    let s = await page.evaluate(inspectSitrep);
    for (let i = 0; i < 6 && !s.error; i++) {
      if (s.whole >= 3 && s.rows.every((row) => !row.partial) && s.children.every((c) => c.whole)) break;
      await page.waitForTimeout(500);
      s = await page.evaluate(inspectSitrep);
    }
    if (ONLY.includes('titles') && !s.error) {
      // The panel must come to rest: one density step and one list height, not a flap between steps (reduced motion
      // used to make the fit read stale sizes and cycle through steps).
      const seen = new Set();
      for (let i = 0; i < 8; i++) {
        seen.add(await page.evaluate(() => (document.querySelector('.sit-body')?.dataset.sitDensity ?? '') + '/' + Math.round(document.querySelector('[data-world-dev-box]')?.getBoundingClientRect().height ?? 0)));
        await page.waitForTimeout(250);
      }
      if (seen.size > 1) problems.push(`Sitrep layout does not come to rest (density/list height seen: ${[...seen].join(' ')})`);
    }
    if (s.error) problems.push(`Sitrep: ${s.error}`);
    else {
      if (ONLY.includes("titles")) {
        if (s.whole < 3) problems.push(`World Developments shows ${s.whole} whole item(s), want at least 3 (density ${s.density}, box ${s.boxH} px, set ${s.boxStyleH}, rows ${s.rowH})`);
        for (const row of s.rows) if (row.whole && row.cut && row.lines < 2) problems.push(`World Developments item ${row.index} title is cut after ${row.lines} line(s) with an ellipsis ("${row.text}...")`);
        const wholeRows = s.rows.filter((row) => row.whole);
        if (wholeRows.length && !wholeRows.some((row) => row.lines >= 2)) problems.push("no whole World Developments title wraps to two lines");
        for (const row of s.rows) if (row.partial) problems.push(`World Developments item ${row.index} is half visible (bottom ${row.bottom} > ${row.viewBottom})`);
      }
      if (ONLY.includes("whole")) {
        for (const c of s.children) if (!c.whole) problems.push(`Sitrep element "${c.text}" is cut at the panel bottom (bottom ${c.bottom} > ${c.limit})`);
      }
    }
  }
  if (ONLY.includes("tip")) {
    for (const name of ["History", "Brief"]) {
      const t = await inspectTip(page, name);
      if (t.error) problems.push(`rail tooltip: ${t.error}`);
      else {
        for (const p of t.panels) if (overlap(t.tip, p)) problems.push(`${name.toUpperCase()} rail tooltip covers the ${p.name} panel (tip ${Math.round(t.tip.left)}-${Math.round(t.tip.right)} x ${Math.round(t.tip.top)}-${Math.round(t.tip.bottom)}, panel ${Math.round(p.left)}-${Math.round(p.right)} x ${Math.round(p.top)}-${Math.round(p.bottom)})`);
        const row = t.layerRows.find((r) => overlap(t.tip, r));
        if (row) problems.push(`${name.toUpperCase()} rail tooltip covers a Layers row`);
      }
    }
    await page.mouse.move(700, 400);
  }
  if (ONLY.includes("alerts")) {
    const a = await inspectAlerts(page);
    if (a.error) problems.push(a.error);
    else if (!a.times.length && !a.quiet) problems.push("Alerts ribbon shows neither a time nor the quiet line");
    else for (const time of a.times) if (!/^\d{2}:\d{2} ET$/.test(time)) problems.push(`Alerts ribbon time "${time}" has no ET label`);
  }
  if (ONLY.includes('wrap')) {
    let found = [];
    for (let i = 0; i < 5; i++) {
      found = await checkWrap(page);
      if (!found.length) break;
      await page.waitForTimeout(600);
    }
    problems.push(...found);
    // The ribbon rotates its items every 7 s; its height must not change with them (the panels below would jump).
    const heights = [];
    for (let i = 0; i < 13; i++) {
      heights.push(await page.evaluate(() => Math.round(document.querySelector('button[aria-label="Alerts"]')?.getBoundingClientRect().height ?? 0)));
      await page.waitForTimeout(900);
    }
    // (the first samples still belong to the page settling after a font swap)
    const steady = heights.slice(4);
    if (Math.max(...steady) - Math.min(...steady) > 1) problems.push('Alerts ribbon height changes while it rotates (' + heights.join('/') + ' px)');
  }
  if (ONLY.includes('settings')) problems.push(...(await checkSettings(page)));
  if (ONLY.includes('brief')) problems.push(...(await checkBrief(page)));
  if (ONLY.includes('news')) problems.push(...(await checkNews(page)));
  return problems;
}

test("1.2.12 layout: whole two-line World Developments, whole Sitrep elements, clear rail tooltips, ET Alerts times at 1024, 1280, 1440", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP layout-1.2.12 (NUZEHUB_YTE_LAYOUT_URL / NUZEHUB_YTE_URL not set)");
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
        for (const p of await collect(page)) baselineLog.push(`1.2.11 ${w}x${h}: ${p}`);
        await context.close();
      }
      if (!baselineLog.length) baselineLog.push("1.2.11 baseline produced no findings (unexpected for a clean 1.2.11 preview)");
      // eslint-disable-next-line no-console
      console.log("1.2.11 layout baseline (expected failures):\n  " + baselineLog.join("\n  "));
      process.stdout.write(`\nNUZEHUB_1_2_11_LAYOUT_FAILURES=${baselineLog.length}\n`);
    }
    for (const [w, h] of SIZES) {
      const { context, page } = await openApp(browser, baseUrl, w, h);
      for (const p of await collect(page)) problems.push(`${w}x${h}: ${p}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(problems, [], `1.2.12 layout problems:\n  ${problems.join("\n  ")}`);
});
