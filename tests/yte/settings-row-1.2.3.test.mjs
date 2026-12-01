// 1.2.3: at 375 CSS px, settings keys must not overlap controls and the AUT card title must not clip.
// Fails against a 1.2.2 loopback preview; passes against 1.2.3.
// Usage: NUZEHUB_YTE_URL=http://127.0.0.1:<port>/ npm run test:yte
// (or node --test tests/yte/settings-row-1.2.3.test.mjs). Skips when no URL is set.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_URL;
const THEME = process.env.NUZEHUB_YTE_THEME || "hud";
const CARD_WIDTH = Number(process.env.NUZEHUB_SETTINGS_CARD_WIDTH || 375);
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

function boxesOverlap(a, b) {
  return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
}

export async function measureSettingsCard(page, width = CARD_WIDTH) {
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
    const overlaps = [];
    const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
    const hit = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    for (const li of el.querySelectorAll(".hud-card-body li")) {
      const key = li.querySelector(".hud-label");
      const control = li.querySelector("input, select, textarea, button");
      if (!key || !control) continue;
      const b = control.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(key);
      const textRects = [...range.getClientRects()];
      const layout = key.getBoundingClientRect();
      // Overflowing ink can paint outside the layout box; include scrollWidth as well.
      const overflowBox = {
        left: layout.left,
        top: layout.top,
        right: layout.left + Math.max(layout.width, key.scrollWidth),
        bottom: layout.top + Math.max(layout.height, key.scrollHeight),
        width: Math.max(layout.width, key.scrollWidth),
        height: Math.max(layout.height, key.scrollHeight),
      };
      const rects = [...textRects, overflowBox];
      if (rects.some((a) => hit(a, b))) {
        overlaps.push({
          key: (key.textContent || "").trim(),
          keyBox: box(layout),
          textRects: textRects.map(box),
          overflowBox,
          controlBox: box(b),
          scrollWidth: key.scrollWidth,
          clientWidth: key.clientWidth,
        });
      }
    }
    return {
      cardWidth: el.getBoundingClientRect().width,
      title: (h2 && h2.textContent) || "",
      kicker: (kicker && kicker.textContent) || "",
      clips,
      overlaps,
    };
  });
}

test("settings keys do not overlap controls and the AUT title does not clip at 375px", async (t) => {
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
    const measured = await measureSettingsCard(page, CARD_WIDTH);
    assert.ok(Math.abs(measured.cardWidth - CARD_WIDTH) < 2, `card width ${measured.cardWidth} not ~${CARD_WIDTH}`);
    assert.equal(measured.title.trim(), "AUT");
    assert.equal(measured.kicker.trim().toLowerCase(), "retrieval");
    assert.equal(measured.overlaps.length, 0, `key/control overlap: ${JSON.stringify(measured.overlaps, null, 2)}`);
    const clipped = measured.clips.filter((c) => c.clipped);
    assert.equal(clipped.length, 0, `title clipped (scrollWidth > clientWidth): ${JSON.stringify(clipped, null, 2)}`);
  } finally {
    await browser.close();
  }
});
