// 1.2.8 layout checks at 1024x768, 1280x800 and 1440x900 (AirHub is 1024 wide). Each check fails against the released
// 1.2.7 build (see the log in work/ops-nuze-128) and passes on 1.2.8:
//   1. CFG card (Transcripts page): every input/control is reachable in the visible scroll area, fully above the bottom
//      HUD bar, not covered by anything, the page scroll bar is obvious, and SOURCES.ORDER / SOURCES.MANUAL.PATH show
//      their whole value (no one-line input that cuts it).
//   2. Settings modal: the X account label stays on one or two lines, Reset to defaults stays inside its card, and the
//      Appearance radios (Dark theme) are in view without scrolling.
//   3. Sitrep hazards line: no ellipsis and nothing wider than its box; the whole line (summary and top item) shows.
//   4. Day dock Tasks tile: its title is shown whole (wraps) or reachable by tooltip; no one-line ellipsis that hides a word.
// The hazards and tile checks need the synthetic hazard feed: start the preview with tools/previewrun.zsh (fake-fetch
// preload) and pass NUZEHUB_YTE_LAYOUT_URL; without it the test uses NUZEHUB_YTE_URL, and skips when neither is set.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const SIZES = (process.env.NUZEHUB_LAYOUT_SIZES || "1024x768,1280x800,1440x900")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const ONLY = (process.env.NUZEHUB_LAYOUT_CHECKS || "cfg,settings,hazards,tile").split(",");
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

async function openApp(browser, baseUrl, w, h) {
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
  }, THEME);
  return { context, page };
}

async function rail(page, name) {
  const btn = page.locator(`button[aria-label="${name}"]`).first();
  await btn.waitFor({ state: "attached", timeout: 30000 });
  await btn.evaluate((b) => b.click());
}

test("1.2.8 layout: CFG card, Settings modal, Sitrep hazards line, Day dock tile at 1024, 1280 and 1440", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP layout-1.2.8 (NUZEHUB_YTE_LAYOUT_URL / NUZEHUB_YTE_URL not set)");
    return;
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(PREVIEW)) assert.fail(`layout URL must be a loopback http URL, got ${PREVIEW}`);
  const baseUrl = PREVIEW.endsWith("/") ? PREVIEW : `${PREVIEW}/`;
  const browser = await chromium.launch({ executablePath: SHELL, args: ["--use-gl=swiftshader", "--force-device-scale-factor=1"], ignoreDefaultArgs: ["--hide-scrollbars"] });
  const problems = [];
  const fail = (size, what) => problems.push(`${size}: ${what}`);
  try {
    for (const [w, h] of SIZES) {
      const size = `${w}x${h}`;

      // ---- Ops: hazards line and Tasks tile ----
      if (ONLY.includes("hazards") || ONLY.includes("tile")) {
        const { context, page } = await openApp(browser, baseUrl, w, h);
        await rail(page, "Ops");
        const line = page.locator('button[data-deeplink="geo"][title="Open GEO hazards"]').first();
        await line.waitFor({ state: "attached", timeout: 30000 });
        let loaded = false;
        for (let i = 0; i < 60 && !loaded; i++) {
          loaded = await line.evaluate((b) => !/loading/i.test(b.textContent || "") && /M5\+/.test(b.textContent || ""));
          if (!loaded) await page.waitForTimeout(500);
        }
        if (!loaded) fail(size, "hazards line never loaded the synthetic hazard feed (start the preview with the fake-fetch preload)");
        await page.waitForTimeout(500);
        if (ONLY.includes("hazards")) {
          const hz = await line.evaluate((b) => {
            const bad = [];
            const all = [b, ...b.querySelectorAll("*")];
            for (const el of all) {
              const cs = getComputedStyle(el);
              const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent || "").trim());
              if (hasText && cs.textOverflow === "ellipsis") bad.push(`ellipsis style on <${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 40)}">`);
              if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) bad.push(`<${el.tagName.toLowerCase()}> scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
              if (hasText && /\u2026|\.\.\./.test(el.textContent || "")) bad.push(`text has an ellipsis character: ${(el.textContent || "").slice(0, 40)}`);
            }
            const r = b.getBoundingClientRect();
            const parent = b.parentElement.getBoundingClientRect();
            if (r.right > parent.right + 1) bad.push("line runs past its panel");
            const sum = b.querySelector("[data-hazard-window]");
            return { bad, text: (b.textContent || "").trim(), summaryWhole: !!sum && sum.scrollWidth <= sum.clientWidth + 1 };
          });
          for (const b of hz.bad) fail(size, `hazards line: ${b} ("${hz.text.slice(0, 80)}")`);
          if (!hz.summaryWhole) fail(size, "hazards line: summary not shown whole");
        }
        if (ONLY.includes("tile")) {
          const tile = await page.evaluate(() => {
            const dock = document.querySelector('section[aria-label="Day"]');
            if (!dock) return { error: "no Day dock" };
            const ps = [...dock.querySelectorAll("p")].filter((p) => p.childElementCount === 0 && (p.textContent || "").trim().length > 12);
            const rows = ps.map((p) => {
              const cs = getComputedStyle(p);
              return {
                text: (p.textContent || "").trim(),
                oneLineEllipsis: cs.textOverflow === "ellipsis" && cs.whiteSpace === "nowrap" && p.scrollWidth > p.clientWidth + 1,
                clamped: p.scrollHeight > p.clientHeight + 1,
                tooltip: p.title || "",
                lines: Math.round(p.getBoundingClientRect().height / (parseFloat(cs.lineHeight) || 18)),
              };
            });
            const d = dock.getBoundingClientRect();
            // 1.2.14 (David): the Day dock is one slim row; the Tasks column shows the first open task on one line plus
            // "+N more", with every open task title in its tooltip. The whole title must still be reachable there.
            const col = dock.querySelector('[data-day-col="tasks"]');
            const slim = col ? { tooltip: col.querySelector("[title]")?.getAttribute("title") || "", text: (col.textContent || "").trim() } : null;
            return { rows, slim, dockInside: d.left >= 0 && d.right <= innerWidth && d.bottom <= innerHeight };
          });
          if (tile.error) fail(size, tile.error);
          else {
            const task = tile.rows.find((r) => /topics this desk should favor/.test(r.text));
            if (tile.slim) {
              if (!/topics this desk should favor/.test(tile.slim.tooltip)) fail(size, `Tasks column: the starter task title is not in its tooltip ("${tile.slim.tooltip.slice(0, 80)}")`);
              if (!/topics this desk should favor/.test(tile.slim.text) && !/\+\d+ more/.test(tile.slim.text)) fail(size, `Tasks column: the starter task is neither shown nor counted in "+N more" ("${tile.slim.text.slice(0, 80)}")`);
            } else if (!task) fail(size, `Tasks tile: starter task title not found (${tile.rows.map((r) => r.text).join(" | ").slice(0, 120)})`);
            else {
              if (task.oneLineEllipsis) fail(size, `Tasks tile: title cut to one line with an ellipsis ("${task.text}")`);
              if (task.clamped) fail(size, `Tasks tile: title hidden by the line clamp ("${task.text}")`);
            }
            if (!tile.dockInside) fail(size, "Day dock runs outside the window");
          }
        }
        await context.close();
      }

      // ---- Transcripts: CFG card ----
      if (ONLY.includes("cfg")) {
        const { context, page } = await openApp(browser, baseUrl, w, h);
        await rail(page, "Transcripts");
        await page.locator('.ytt-page [aria-label="rate.timeout_s"]').first().waitFor({ state: "attached", timeout: 20000 });
        await page.waitForTimeout(900);
        const cfg = await page.evaluate(async () => {
          const card = document.querySelector('.ytt-page [aria-label="rate.timeout_s"]').closest(".hud-card");
          const sc = card.closest(".hud-scroll");
          const bars = [...document.querySelectorAll('[data-hud-zone="bottom"]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 1 && r.height > 1);
          const problems = [];
          const rows = [];
          const settle = () => new Promise((res) => setTimeout(res, 60));
          for (const li of card.querySelectorAll("li[data-setting-key]")) {
            const key = li.dataset.settingKey;
            const ctl = li.querySelector("input:not([type=checkbox]), textarea, select") || li.querySelector(".ytt-set-ctl > *");
            if (!ctl) { problems.push(`${key}: no control`); continue; }
            ctl.scrollIntoView({ block: "center" });
            await settle();
            const r = ctl.getBoundingClientRect();
            const s = sc.getBoundingClientRect();
            const barTop = Math.min(innerHeight, ...bars.filter((b) => b.left < r.right && b.right > r.left).map((b) => b.top));
            if (r.top < s.top - 0.5 || r.bottom > s.bottom + 0.5 || r.left < s.left - 0.5 || r.right > s.right + 0.5) problems.push(`${key}: control outside the scroll area when scrolled to it`);
            if (r.bottom > barTop + 0.5) problems.push(`${key}: control under the bottom HUD bar (bottom ${Math.round(r.bottom)} > bar top ${Math.round(barTop)})`);
            const pts = [[r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]];
            const covered = pts.some(([x, y]) => { const hit = document.elementFromPoint(x, y); return !(hit && (hit === ctl || ctl.contains(hit))); });
            if (covered) problems.push(`${key}: control covered by another element`);
            const isArea = ctl.tagName === "TEXTAREA";
            const cut = isArea ? ctl.scrollHeight > ctl.clientHeight + 1 : ctl.tagName === "INPUT" && ctl.scrollWidth > ctl.clientWidth + 1;
            if (cut) problems.push(`${key}: value cut (${isArea ? "height" : "width"} ${isArea ? ctl.scrollHeight + " > " + ctl.clientHeight : ctl.scrollWidth + " > " + ctl.clientWidth})`);
            rows.push({ key, tag: ctl.tagName, value: ctl.value ?? "" });
          }
          sc.scrollTop = sc.scrollHeight;
          await settle();
          const last = card.querySelector("li[data-setting-key]:last-child");
          const lr = last.getBoundingClientRect();
          const sr = sc.getBoundingClientRect();
          if (lr.bottom > sr.bottom + 0.5) problems.push(`last row cut at the end of the scroll (${Math.round(lr.bottom)} > ${Math.round(sr.bottom)})`);
          const scrollable = sc.scrollHeight > sc.clientHeight + 2;
          const barW = sc.offsetWidth - sc.clientWidth;
          if (scrollable && barW < 8) problems.push(`page scrolls but its scroll bar is ${barW}px wide (not obvious)`);
          const order = rows.find((x) => x.key === "sources.order");
          return { problems, rows, order, scrollable, barW };
        });
        for (const p of cfg.problems) fail(size, `CFG: ${p}`);
        if (!cfg.order || !/takeout,manual/.test(cfg.order.value)) fail(size, `CFG: SOURCES.ORDER value not found whole (${JSON.stringify(cfg.order)})`);
        await context.close();
      }

      // ---- Settings modal ----
      if (ONLY.includes("settings")) {
        const { context, page } = await openApp(browser, baseUrl, w, h);
        await rail(page, "Settings");
        await page.locator('[role=radiogroup][aria-label="Dark theme"]').first().waitFor({ state: "attached", timeout: 20000 });
        await page.waitForTimeout(900);
        const st = await page.evaluate(() => {
          const problems = [];
          const sc = document.querySelector('[data-page-overlay="settings"]')?.closest(".hud-scroll");
          if (!sc) return { problems: ["Settings scroll area not found"] };
          sc.scrollTop = 0;
          const sr = sc.getBoundingClientRect();
          const xcard = [...document.querySelectorAll("section.hud-card")].find((c) => /^X account/i.test((c.querySelector("h2")?.textContent || "").trim()));
          if (!xcard) return { problems: ["X account card not found"] };
          const head = xcard.querySelector(".hud-card-head");
          const parts = [xcard.querySelector("h2"), xcard.querySelector(".hud-card-head p.hud-label")].filter(Boolean);
          const tops = new Set();
          for (const el of parts) {
            const range = document.createRange();
            range.selectNodeContents(el);
            for (const rc of range.getClientRects()) if (rc.width > 0.5) tops.add(Math.round(rc.top / 4));
          }
          const lines = tops.size;
          if (lines > 2) problems.push(`X account label takes ${lines} lines (want 1-2): "${parts.map((p) => p.textContent).join(" ")}"`);
          const kick = xcard.querySelector(".hud-card-head p.hud-label");
          if (kick) {
            const lh = parseFloat(getComputedStyle(kick).lineHeight) || 13;
            const kl = Math.round(kick.getBoundingClientRect().height / lh);
            if (kl > 2) problems.push(`X account kicker wraps to ${kl} lines`);
          }
          const reset = [...xcard.querySelectorAll("button")].find((b) => /reset/i.test(b.textContent || ""));
          if (reset) {
            const rr = reset.getBoundingClientRect();
            const cr = head.getBoundingClientRect();
            if (rr.left < cr.left - 0.5 || rr.right > cr.right + 0.5) problems.push("Reset to defaults runs outside its card");
            const rl = Math.round(rr.height / (parseFloat(getComputedStyle(reset).lineHeight) || 16));
            if (rl > 2) problems.push(`Reset to defaults wraps to ${rl} lines`);
          }
          const radios = [...document.querySelectorAll('[role=radiogroup][aria-label="Dark theme"] [role=radio]')];
          if (radios.length < 4) problems.push(`Dark theme radios missing (${radios.length})`);
          const hidden = radios.filter((r) => { const b = r.getBoundingClientRect(); return b.top < sr.top - 0.5 || b.bottom > sr.bottom + 0.5; });
          if (hidden.length) problems.push(`Appearance radios below the fold without scrolling (${hidden.length} of ${radios.length}; first hidden bottom ${Math.round(hidden[0].getBoundingClientRect().bottom)} > ${Math.round(sr.bottom)})`);
          const panel = sc.closest(".hud-panel")?.getBoundingClientRect();
          return { problems, lines, panel: panel && [Math.round(panel.left), Math.round(panel.top), Math.round(panel.width), Math.round(panel.height)] };
        });
        for (const p of st.problems) fail(size, `Settings: ${p}`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(problems, [], `1.2.8 layout problems:\n  ${problems.join("\n  ")}`);
});
