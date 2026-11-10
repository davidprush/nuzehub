// Renders public/favicon.svg and public/icons/maskable.svg to every PNG size (headless Chromium). Run: node scripts/make-icons.mjs, then build favicon.ico from icon-512.png.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const fav = readFileSync("public/favicon.svg", "utf8");
const mask = readFileSync("public/icons/maskable.svg", "utf8");
const browser = await chromium.launch();
const jobs = [
  [fav, 16, "public/icons/favicon-16.png"], [fav, 32, "public/icons/favicon-32.png"], [fav, 48, "public/icons/favicon-48.png"],
  [fav.replace('rx="16"', 'rx="0"'), 180, "public/icons/apple-touch-icon.png"], [fav.replace('rx="16"', 'rx="0"'), 180, "public/__grok/icon-180.png"], [fav, 192, "public/icons/icon-192.png"],
  [fav, 512, "public/icons/icon-512.png"], [mask, 512, "public/icons/maskable-512.png"], [mask, 192, "public/icons/maskable-192.png"],
];
for (const [svg, size, out] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const sized = svg.replace("<svg ", `<svg width="${size}" height="${size}" `);
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
}
await browser.close();
