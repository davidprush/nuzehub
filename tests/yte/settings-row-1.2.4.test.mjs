// 1.2.4: at 318 and 375 CSS px, AUT retrieval keys must not overlap controls,
// the title must not clip, and a key must not break mid-segment (only after '.').
// Fails against a 1.2.3 loopback preview; passes against 1.2.4.
// Usage: NUZEHUB_YTE_URL=http://127.0.0.1:<port>/ npm run test:yte
// Skips when no URL is set.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_URL;
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const WIDTHS = (process.env.NUZEHUB_SETTINGS_CARD_WIDTHS || "318,375")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => n > 0);
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

export async function measureSettingsCard(page, width) {
  const card = page.locator(".ytt-page .hud-card").filter({ has: page.locator('[aria-label="retrieval.backfill"]') }).first();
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
    return {
      cardWidth: el.getBoundingClientRect().width,
      title: (h2 && h2.textContent) || "",
      kicker: (kicker && kicker.textContent) || "",
      clips,
      overlaps,
      midBreaks,
    };
  });
}

test("AUT retrieval keys wrap on segments, never overlap, and the title does not clip at 318 and 375 px", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP settings-row overlap (NUZEHUB_YTE_URL not set)");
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
      const measured = await measureSettingsCard(page, width);
      assert.ok(Math.abs(measured.cardWidth - width) < 2, `card width ${measured.cardWidth} not ~${width}`);
      assert.equal(measured.title.trim(), "AUT");
      assert.equal(measured.kicker.trim().toLowerCase(), "retrieval");
      assert.equal(measured.overlaps.length, 0, `${width}px key/control overlap: ${JSON.stringify(measured.overlaps, null, 2)}`);
      const clipped = measured.clips.filter((c) => c.clipped);
      assert.equal(clipped.length, 0, `${width}px title clipped: ${JSON.stringify(clipped, null, 2)}`);
      assert.equal(measured.midBreaks.length, 0, `${width}px mid-segment break: ${JSON.stringify(measured.midBreaks, null, 2)}`);
    }
  } finally {
    await browser.close();
  }
});
