// 1.2.7 items 1-2: the CFG card on the Transcripts page (sources, rate limits) at 260-560 CSS px. Keys never run
// under a control (RATE.BACKOFF_MAX_S keeps its S), the checkbox never overlaps SOURCES.MANUAL.ENABLED, keys break
// only after '.', help text wraps to at most 2 lines at 480 px and up, and SOURCES.ORDER shows its whole value.
// Fails against a 1.2.6 loopback preview; passes against 1.2.7.
// Usage: NUZEHUB_YTE_URL=http://127.0.0.1:<port>/ npm run test:yte
// Skips when no URL is set.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_URL;
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const WIDTHS = (process.env.NUZEHUB_CFG_CARD_WIDTHS || "260,318,375,480,560")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => n > 0);
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

async function measureCfgCard(page, width) {
  const card = page.locator(".ytt-page .hud-card").filter({ has: page.locator('[aria-label="rate.timeout_s"]') }).first();
  await card.scrollIntoViewIfNeeded().catch(() => {});
  await card.waitFor({ timeout: 15000 });
  await card.evaluate((el, w) => {
    el.style.width = `${w}px`;
    el.style.maxWidth = `${w}px`;
    el.style.flex = "0 0 auto";
  }, width);
  await page.waitForTimeout(200);
  return card.evaluate((el) => {
    const head = el.querySelector(".hud-card-head");
    const titleGroup = head && head.querySelector(":scope > div");
    const h2 = head && head.querySelector("h2");
    const kicker = head && head.querySelector("p.hud-label");
    const titleNodes = [head, titleGroup, h2, kicker].filter(Boolean);
    const clips = titleNodes.map((n) => ({
      tag: n.tagName,
      className: String(n.className || ""),
      scrollWidth: n.scrollWidth,
      clientWidth: n.clientWidth,
      clipped: n.scrollWidth > n.clientWidth + 0.5,
      text: (n.textContent || "").trim().slice(0, 80),
    }));
    const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
    const hit = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);

    function textNodes(root) {
      const out = [];
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) out.push(walk.currentNode);
      return out;
    }
    function rangeRects(root, start, end) {
      const nodes = textNodes(root);
      let seen = 0;
      const range = document.createRange();
      let started = false;
      for (const n of nodes) {
        const len = n.data.length;
        if (!started && start <= seen + len) {
          range.setStart(n, Math.max(0, start - seen));
          started = true;
        }
        if (started && end <= seen + len) {
          range.setEnd(n, Math.max(0, end - seen));
          break;
        }
        seen += len;
      }
      return started ? [...range.getClientRects()] : [];
    }

    const overlaps = [];
    const midBreaks = [];
    for (const li of el.querySelectorAll(".hud-card-body li")) {
      const key = li.querySelector(".hud-label");
      const control = li.querySelector("input, select, textarea, button");
      if (!key || !control) continue;
      const b = control.getBoundingClientRect();
      const layout = key.getBoundingClientRect();
      const overflowBox = {
        left: layout.left,
        top: layout.top,
        right: layout.left + Math.max(layout.width, key.scrollWidth),
        bottom: layout.top + Math.max(layout.height, key.scrollHeight),
        width: Math.max(layout.width, key.scrollWidth),
        height: Math.max(layout.height, key.scrollHeight),
      };
      const text = (key.textContent || "").trim();
      const range = document.createRange();
      range.selectNodeContents(key);
      const textRects = [...range.getClientRects()];
      const rects = [...textRects, overflowBox];
      if (rects.some((a) => hit(a, b))) {
        overlaps.push({ key: text, keyBox: box(layout), overflowBox, controlBox: box(b) });
      }
      const raw = key.textContent || "";
      const segs = raw.split(".");
      let offset = 0;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        if (!seg) {
          offset += 1;
          continue;
        }
        const start = raw.indexOf(seg, offset);
        const end = start + seg.length;
        offset = end + 1;
        const segRects = rangeRects(key, start, end).filter((r) => r.width >= 0.5);
        const tops = [...new Set(segRects.map((r) => Math.round(r.top)))];
        const col = key.closest("div") || key;
        const avail = col.clientWidth;
        const probe = document.createElement("span");
        const cs = getComputedStyle(key);
        probe.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;";
        probe.style.font = cs.font;
        probe.style.fontFamily = cs.fontFamily;
        probe.style.fontSize = cs.fontSize;
        probe.style.fontWeight = cs.fontWeight;
        probe.style.letterSpacing = cs.letterSpacing;
        probe.style.textTransform = cs.textTransform;
        probe.textContent = seg;
        key.appendChild(probe);
        const intrinsic = probe.offsetWidth;
        probe.remove();
        // Mid-segment wrap is allowed only as a last-resort fallback when the
        // whole segment cannot fit the key column.
        if (tops.length > 1 && intrinsic <= avail + 0.5) {
          midBreaks.push({ key: raw.trim(), segment: seg, tops, intrinsic, avail, rects: segRects.map(box) });
        }
      }
    }
    const rows = [...el.querySelectorAll(".hud-card-body li[data-setting-key]")].map((li) => {
      const help = li.querySelector(".ytt-set-help");
      const lh = help ? parseFloat(getComputedStyle(help).lineHeight) || 18 : 18;
      const input = li.querySelector("input:not([type=checkbox])");
      const keyText = (li.querySelector(".hud-label")?.textContent || "").trim();
      return {
        key: li.dataset.settingKey,
        keyText,
        helpLines: help ? Math.round(help.getBoundingClientRect().height / lh) : 0,
        inputClipped: input ? input.scrollWidth > input.clientWidth + 1 : false,
        inputValue: input ? input.value : null,
        chips: [...li.querySelectorAll("[data-setting-chips] li")].map((c) => (c.textContent || "").replace(/^\s*\d+\s*/, "").trim()),
        keyInsideRow: (() => { const k = li.querySelector(".hud-label").getBoundingClientRect(); const r = li.getBoundingClientRect(); return k.left >= r.left - 0.5 && k.right <= r.right + 0.5; })(),
      };
    });
    return {
      rows,
      cardWidth: el.getBoundingClientRect().width,
      title: (h2 && h2.textContent) || "",
      kicker: (kicker && kicker.textContent) || "",
      clips,
      overlaps,
      midBreaks,
    };
  });
}

test("CFG keys never overlap controls, break only on segments, show whole values, and keep help short (1.2.7 items 1-2)", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP cfg-row overlap (NUZEHUB_YTE_URL not set)");
    return;
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(PREVIEW)) {
    assert.fail(`NUZEHUB_YTE_URL must be a loopback http URL, got ${PREVIEW}`);
  }
  const baseUrl = PREVIEW.endsWith("/") ? PREVIEW : `${PREVIEW}/`;
  const browser = await chromium.launch({
    executablePath: SHELL,
    args: ["--use-gl=swiftshader", "--force-device-scale-factor=1"],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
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
      document.documentElement.dataset.theme = id;
      document.documentElement.dataset.scheme = "dark";
    }, THEME);
    const btn = page.locator('nav[aria-label="Desk"] button[aria-label="Transcripts"]').first();
    if (await btn.count()) await btn.click();
    await page.locator(".ytt-page, [data-view='transcripts']").first().waitFor({ timeout: 8000 });
    await page.waitForTimeout(800);
    for (const width of WIDTHS) {
      const measured = await measureCfgCard(page, width);
      assert.ok(Math.abs(measured.cardWidth - width) < 2, `card width ${measured.cardWidth} not ~${width}`);
      assert.equal(measured.title.trim(), "CFG");
      for (const want of ["rate.backoff_max_s", "sources.order", "sources.manual.enabled"]) assert.ok(measured.rows.some((r) => r.key === want), `${width}px row ${want} missing`);
      for (const r of measured.rows) {
        assert.equal(r.keyText.replace(/\s/g, "").toLowerCase(), r.key.toLowerCase(), `${width}px key text lost characters: ${r.keyText}`);
        assert.ok(r.keyInsideRow, `${width}px key ${r.key} runs outside its row`);
        // A list value may scroll inside a very narrow input only when the chips below show it whole, in order.
        if (r.inputClipped) assert.equal(r.chips.join(","), r.inputValue, `${width}px ${r.key} value clipped with no full view: ${r.inputValue}`);
        if (r.key === "sources.order") assert.deepEqual(r.chips, ["takeout", "manual", "opml", "ytsubs", "data-api"], `${width}px sources.order chips`);
        if (width >= 375) assert.equal(r.inputClipped, false, `${width}px ${r.key} value clipped: ${r.inputValue}`);
        if (width >= 480) assert.ok(r.helpLines <= 2, `${width}px ${r.key} help wraps to ${r.helpLines} lines`);
      }
      assert.equal(measured.overlaps.length, 0, `${width}px key/control overlap: ${JSON.stringify(measured.overlaps, null, 2)}`);
      const clipped = measured.clips.filter((c) => c.clipped);
      assert.equal(clipped.length, 0, `${width}px title clipped: ${JSON.stringify(clipped, null, 2)}`);
      assert.equal(measured.midBreaks.length, 0, `${width}px mid-segment break: ${JSON.stringify(measured.midBreaks, null, 2)}`);
    }
  } finally {
    await browser.close();
  }
});
