// 1.2.7 items 1-2, natural layout: the Transcripts page splits into two columns only when its own container is wide
// enough (container query), not when the viewport is >= 1024 px. Before the fix the CFG card was 2 px wide at
// 1024x768, 30 px at 1152, 158 px at 1280 and 244 px at 1366 because the page sits in a narrow column between the HUD
// panels. Here the CFG card must be at least min(300 px, page width) wide at every laptop size, keys stay inside their
// rows, controls never overlap keys and SOURCES.ORDER is readable in full.
// Fails against the 21415e99 candidate and 1.2.6 previews; passes against 1.2.7.
// Usage: NUZEHUB_YTE_URL=http://127.0.0.1:<port>/ npm run test:yte (skips when no URL is set).
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_URL;
const SIZES = (process.env.NUZEHUB_CFG_PAGE_SIZES || "1024x768,1152x720,1280x800,1366x768,1440x900")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const SHELL =
  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";

test("CFG card keeps a usable width on the Transcripts page at 1024-1440 (1.2.7 items 1-2, natural layout)", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP cfg-page width (NUZEHUB_YTE_URL not set)");
    return;
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(PREVIEW)) assert.fail(`NUZEHUB_YTE_URL must be a loopback http URL, got ${PREVIEW}`);
  const baseUrl = PREVIEW.endsWith("/") ? PREVIEW : `${PREVIEW}/`;
  const browser = await chromium.launch({ executablePath: SHELL, args: ["--use-gl=swiftshader", "--force-device-scale-factor=1"] });
  try {
    for (const [w, h] of SIZES) {
      const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, reducedMotion: "reduce", timezoneId: "America/New_York", locale: "en-US" });
      await context.route("**/*", (route) => {
        const u = new URL(route.request().url());
        if (u.hostname === "127.0.0.1" && baseUrl.startsWith(u.origin)) return route.continue();
        return route.abort();
      });
      const page = await context.newPage();
      await page.goto(baseUrl, { waitUntil: "load" });
      await page.waitForTimeout(2500);
      const btn = page.locator('button[aria-label="Transcripts"]').first();
      await btn.waitFor({ state: "attached", timeout: 30000 });
      await btn.evaluate((b) => b.click());
      await page.locator('.ytt-page [aria-label="rate.timeout_s"]').first().waitFor({ state: "attached", timeout: 15000 });
      await page.waitForTimeout(800);
      const m = await page.evaluate(() => {
        const card = document.querySelector('.ytt-page [aria-label="rate.timeout_s"]').closest(".hud-card");
        const pageEl = card.closest(".ytt-page");
        const hit = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
        const rows = [...card.querySelectorAll("li[data-setting-key]")].map((li) => {
          const r = li.getBoundingClientRect();
          const key = li.querySelector(".hud-label").getBoundingClientRect();
          const ctl = li.querySelector(".ytt-set-ctl")?.getBoundingClientRect();
          const input = li.querySelector("input:not([type=checkbox])");
          return {
            key: li.dataset.settingKey,
            keyText: (li.querySelector(".hud-label").textContent || "").trim(),
            keyInside: key.left >= r.left - 0.5 && key.right <= r.right + 0.5,
            overlap: ctl ? hit(key, ctl) : false,
            inputClipped: input ? input.scrollWidth > input.clientWidth + 1 : false,
            inputValue: input ? input.value : null,
            chips: [...li.querySelectorAll("[data-setting-chips] li")].map((c) => (c.textContent || "").replace(/^\s*\d+\s*/, "").trim()),
          };
        });
        return { card: card.getBoundingClientRect().width, page: pageEl.getBoundingClientRect().width, rows };
      });
      const want = Math.min(300, m.page) - 2;
      assert.ok(m.card >= want, `${w}x${h}: CFG card is ${Math.round(m.card)} px wide in a ${Math.round(m.page)} px page (want >= ${Math.round(want)})`);
      assert.ok(m.rows.length >= 3, `${w}x${h}: CFG rows missing`);
      for (const r of m.rows) {
        assert.equal(r.keyText.replace(/\s/g, "").toLowerCase(), r.key.toLowerCase(), `${w}x${h}: key text lost characters: ${r.keyText}`);
        assert.ok(r.keyInside, `${w}x${h}: key ${r.key} runs outside its row`);
        assert.equal(r.overlap, false, `${w}x${h}: key ${r.key} overlaps its control`);
        if (r.inputClipped) assert.equal(r.chips.join(","), r.inputValue, `${w}x${h}: ${r.key} value clipped with no full view`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
