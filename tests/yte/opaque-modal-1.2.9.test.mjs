// 1.2.9: the Settings modal panel is fully opaque, so page text cannot show through it. The check
// injects a high-contrast striped probe behind the panel and samples pixels in the modal body (left,
// centre, right — the right side is where Intel Feed headlines showed through at 1024 in 1.2.8).
// It runs at 1024x768, 1280x800 and 1440x900 in all 11 themes. It fails against the released 1.2.8
// build (HUD and Slate glass panels) and passes on 1.2.9. Needs a loopback preview:
// NUZEHUB_YTE_LAYOUT_URL or NUZEHUB_YTE_URL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const PREVIEW = process.env.NUZEHUB_YTE_LAYOUT_URL || process.env.NUZEHUB_YTE_URL;
const SIZES = (process.env.NUZEHUB_LAYOUT_SIZES || "1024x768,1280x800,1440x900")
  .split(",")
  .map((s) => s.trim().split("x").map(Number))
  .filter(([w, h]) => w > 0 && h > 0);
const THEMES = (process.env.NUZEHUB_YTE_THEMES || "hud,slate,godseye,github,github-dim,neon,graphite,midnight,primer,frost,daylight,linen").split(",");
const LABEL = {
  hud: ["dark", "HUDdy"],
  slate: ["dark", "HUDdy Slate"],
  godseye: ["dark", "God's Eye HUD"],
  github: ["dark", "GitHub Dark"],
  "github-dim": ["dark", "GitHub Dim"],
  neon: ["dark", "Neon"],
  graphite: ["dark", "Graphite"],
  midnight: ["dark", "Midnight"],
  primer: ["light", "GitHub Light"],
  frost: ["light", "Frost"],
  daylight: ["light", "Daylight"],
  linen: ["light", "Linen"],
};
// Each theme's --surface-solid (none is #ffffff). Used to wait until the theme has actually settled
// and to compare gutter samples; reading the variable later can still see the previous theme.
const SOLIDS = {
  hud: "#0d192c",
  slate: "#090e18",
  godseye: "#0a1322",
  github: "#161b22",
  "github-dim": "#2d333b",
  neon: "#101a33",
  graphite: "#2c2c2e",
  midnight: "#0d1118",
  primer: "#fbfcfd",
  frost: "#fbfbfd",
  daylight: "#f7faff",
  linen: "#fffdf8",
};
const hex = (c) => {
  const m = String(c || "").trim().match(/^#([0-9a-f]{6})$/i);
  return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : null;
};
const SHELL =

  process.env.HOME +
  "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";
// Probe stripes (not used by any theme surface): magenta, lime, yellow, black.
const _STRIPES = [
  [255, 0, 255],
  [0, 255, 0],
  [255, 255, 0],
  [0, 0, 0],
];

test("1.2.9 Settings modal is opaque at 1024, 1280 and 1440 in every theme", async (t) => {
  if (!PREVIEW) {
    t.skip("SKIP opaque-modal-1.2.9 (NUZEHUB_YTE_LAYOUT_URL / NUZEHUB_YTE_URL not set)");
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
  try {
    for (const [w, h] of SIZES) {
      const size = `${w}x${h}`;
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
        if (u.protocol === "data:" || u.protocol === "blob:") return route.continue();
        return route.abort();
      });
      const page = await context.newPage();
      await page.goto(baseUrl, { waitUntil: "load" });
      await page.waitForTimeout(1500);
      await page.waitForFunction(() => typeof window.__nuzehubTheme === "function", { timeout: 15000 }).catch(() => {});
      const settingsBtn = page.locator('button[aria-label="Settings"]').first();
      await settingsBtn.waitFor({ state: "attached", timeout: 30000 });
      const settingsOpen = () => page.locator('[data-page-overlay="settings"]').first();
      const openSettings = async () => {
        if (await settingsOpen().count()) return;
        await settingsBtn.evaluate((b) => b.click());
        await settingsOpen().waitFor({ state: "attached", timeout: 20000 });
      };
      for (const theme of THEMES) {
        const [scheme, label] = LABEL[theme] || ["dark", theme];
        // Open Settings only if it is not already open: clicking the rail button again can toggle it closed.
        // Do not call window.__nuzehubTheme: that hook only stamps hud, github and slate, and would leave
        // every other theme to a race with the radios (graphite and primer at 1024 were the usual misses).
        await openSettings();
        await page.waitForTimeout(200);
        const applied = await page.evaluate(
          async ([id, scheme, grp, lab]) => {
            const appearance = document.querySelector('[role=radiogroup][aria-label="Appearance"]');
            const mode = appearance && [...appearance.querySelectorAll("[role=radio]")].find((x) => (scheme === "light" ? /light/i : /dark/i).test(x.textContent || ""));
            if (mode) { mode.scrollIntoView({ block: "center" }); mode.click(); }
            for (let i = 0; i < 40 && document.documentElement.dataset.scheme !== scheme; i++) {
              await new Promise((r) => setTimeout(r, 50));
            }
            const g = document.querySelector(`[role=radiogroup][aria-label="${grp}"]`);
            const b = g && [...g.querySelectorAll("[role=radio]")].find((x) => x.textContent.trim() === lab);
            if (b) { b.scrollIntoView({ block: "center" }); b.click(); }
            for (let i = 0; i < 200 && (document.documentElement.dataset.theme !== id || document.documentElement.dataset.scheme !== scheme); i++) {
              await new Promise((r) => setTimeout(r, 50));
            }
            return document.documentElement.dataset.theme + "/" + document.documentElement.dataset.scheme;
          },
          [theme, scheme, scheme === "dark" ? "Dark theme" : "Light theme", label],
        );
        const wantSolid = SOLIDS[theme];
        const wantRgb = hex(wantSolid);
        // Poll for the computed panel colour. Do not wait long when it never matches: 1.2.8 HUD/Slate
        // glass never equals --surface-solid, and that mismatch is what the sample checks are for.
        let settled = false;
        for (let i = 0; i < 160 && !settled; i++) {
          settled = await page.evaluate(([id, rgb]) => {
            if (document.documentElement.dataset.theme !== id) return false;
            const panel = document.querySelector('[data-page-overlay="settings"]')?.closest(".hud-panel");
            if (!panel || !rgb) return false;
            const bg = getComputedStyle(panel).backgroundColor;
            const m = String(bg).match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
            if (!m) return false;
            return Number(m[1]) === rgb[0] && Number(m[2]) === rgb[1] && Number(m[3]) === rgb[2];
          }, [theme, wantRgb]);
          if (!settled) await page.waitForTimeout(50);
        }
        if (settled) {
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          await page.waitForTimeout(200);
        } else {
          await page.waitForTimeout(150);
        }
        if (applied !== `${theme}/${scheme}`) problems.push(`${size} ${theme}: applied theme is ${applied || "(none)"}`);
        await page.evaluate(() => {
          document.querySelector("[data-opaque-probe]")?.remove();
          const overlay = document.querySelector('[data-page-overlay="settings"]');
          const panel = overlay?.closest(".hud-panel");
          if (!panel || !panel.parentElement) return;
          const el = document.createElement("div");
          el.setAttribute("data-opaque-probe", "");
          el.setAttribute("aria-hidden", "true");
          // Sit in the same stacking context as the modal (MAIN is z-10). z-16 is above the scrim (15) and below the panel (20).
          el.style.cssText =
            "position:fixed;inset:0;z-index:16;pointer-events:none;background:repeating-linear-gradient(90deg,#000 0 16px,#ff00ff 16px 32px,#00ff00 32px 48px,#ffff00 48px 64px)";
          panel.parentElement.insertBefore(el, panel);
        });
        await page.waitForTimeout(80);
        let result;
        const maxShots = settled ? 12 : 1;
        for (let shotTry = 0; shotTry < maxShots; shotTry++) {
        const shot = await page.screenshot({ type: "png" });
        result = await page.evaluate(async (b64) => {
          const overlay = document.querySelector('[data-page-overlay="settings"]');
          const panel = overlay?.closest(".hud-panel");
          const body = overlay?.closest(".hud-scroll") || overlay?.parentElement;
          const scrim = document.querySelector("[data-hud-scrim]");
          if (!panel || !body) return { error: "no settings panel" };
          const leaky = [];
          const layers = [panel, panel.querySelector(".hud-head"), body, ...panel.querySelectorAll(".hud-card, .hud-card-head, .hud-card-body")];
          for (const el of layers) {
            if (!el) continue;
            const cs = getComputedStyle(el);
            const bf = `${cs.backdropFilter || ""} ${cs.webkitBackdropFilter || ""}`;
            if (/blur\(|opacity\(|saturate\(/.test(bf) && !/^\s*(none\s*)+$/i.test(bf.trim() || "none")) {
              leaky.push(`${el.className} backdrop-filter=${bf.trim()}`);
            }
          }
          const pcs = getComputedStyle(panel);
          const bg = pcs.backgroundColor;
          const op = Number(pcs.opacity);
          const canvas = document.createElement("canvas");
          canvas.width = innerWidth;
          canvas.height = innerHeight;
          const cx = canvas.getContext("2d", { willReadFrequently: true });
          cx.drawImage(await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob()), 0, 0);
          const pr = panel.getBoundingClientRect();
          const br = body.getBoundingClientRect();
          const sampleBox = (x, y, side) => {
            const s = 14;
            const sx = Math.max(0, Math.min(innerWidth - s, Math.round(x - s / 2)));
            const sy = Math.max(0, Math.min(innerHeight - s, Math.round(y - s / 2)));
            const d = cx.getImageData(sx, sy, s, s).data;
            let n = 0, r = 0, g = 0, b = 0, maxDev = 0;
            const first = [d[0], d[1], d[2]];
            for (let i = 0; i < d.length; i += 4) {
              r += d[i];
              g += d[i + 1];
              b += d[i + 2];
              n++;
              maxDev = Math.max(maxDev, Math.abs(d[i] - first[0]) + Math.abs(d[i + 1] - first[1]) + Math.abs(d[i + 2] - first[2]));
            }
            const mean = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
            const stripeHit = (pix) => {
              const stripes = [
                [255, 0, 255],
                [0, 255, 0],
                [255, 255, 0],
              ];
              // black is only a hit on light surfaces (mean luma > 160) or when a neighbour is a bright stripe
              for (const c of stripes) {
                if (Math.abs(pix[0] - c[0]) + Math.abs(pix[1] - c[1]) + Math.abs(pix[2] - c[2]) < 80) return c;
              }
              return null;
            };
            let stripe = null;
            for (let i = 0; i < d.length; i += 4) {
              stripe = stripeHit([d[i], d[i + 1], d[i + 2]]);
              if (stripe) break;
            }
            return { side, mean, maxDev, stripe, at: [sx, sy] };
          };
          const midY = br.top + 8; // top padding of the body, not into a card
          const samples = [
            sampleBox(br.left + 8, midY, "left"),
            sampleBox(br.left + br.width / 2, midY, "centre"),
            sampleBox(br.right - 22, midY, "right"), // inward of a 10 px scrollbar, still in padding
            sampleBox(br.right - 22, br.top + br.height * 0.45, "right-mid"),
          ];
          const solid = getComputedStyle(document.documentElement).getPropertyValue("--surface-solid").trim();
          return {
            theme: document.documentElement.dataset.theme,
            panel: [Math.round(pr.left), Math.round(pr.top), Math.round(pr.width), Math.round(pr.height)],
            bg,
            opacity: op,
            backdrop: `${pcs.backdropFilter} | ${pcs.webkitBackdropFilter}`,
            leaky,
            solid,
            samples,
            scrim: !!scrim,
            whiteSolid: /^#fff(?:fff)?$/i.test(solid) || solid.replace(/\s/g, "") === "rgb(255,255,255)",
          };
        }, shot.toString("base64"));
          const off = (() => {
            if (!result || result.error || !wantRgb) return false;
            return (result.samples || []).some((s) => {
              if (s.side === "centre" || s.stripe) return false;
              const dev = Math.abs(s.mean[0] - wantRgb[0]) + Math.abs(s.mean[1] - wantRgb[1]) + Math.abs(s.mean[2] - wantRgb[2]);
              return dev > 48;
            });
          })();
          if (off && shotTry < maxShots - 1) {
            await page.waitForTimeout(250);
            continue;
          }
          break;
        }
        await page.evaluate(() => document.querySelector("[data-opaque-probe]")?.remove());
        const tag = `${size} ${theme}`;
        if (result.error) {
          problems.push(`${tag}: ${result.error}`);
          continue;
        }
        if (result.whiteSolid) problems.push(`${tag}: --surface-solid is #ffffff`);
        if (!result.scrim) problems.push(`${tag}: settings scrim missing`);
        if (result.opacity < 0.99) problems.push(`${tag}: panel opacity ${result.opacity}`);
        if (/blur\(/.test(result.backdrop || "")) problems.push(`${tag}: panel has backdrop-filter (${result.backdrop})`);
        if (result.leaky?.length) problems.push(`${tag}: nested layer filter: ${result.leaky.join("; ")}`);
        const solid = hex(wantSolid) || hex(result.solid);
        for (const s of result.samples) {
          if (s.stripe) problems.push(`${tag}: ${s.side} bleed-through (stripe ${s.stripe.join(",")} at ${s.at}, mean ${s.mean.join(",")})`);
          else if ((s.side === "left" || s.side === "right" || s.side === "right-mid") && s.maxDev > 90) problems.push(`${tag}: ${s.side} sample variance too high for an opaque panel (maxDev ${s.maxDev}, mean ${s.mean.join(",")})`);
          else if (solid && s.side !== "centre") {
            const dev = Math.abs(s.mean[0] - solid[0]) + Math.abs(s.mean[1] - solid[1]) + Math.abs(s.mean[2] - solid[2]);
            if (dev > 48) problems.push(`${tag}: ${s.side} mean ${s.mean.join(",")} is off the panel colour ${solid.join(",")} (dev ${dev})`);
          }
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(problems, []);
});
