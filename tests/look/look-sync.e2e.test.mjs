// Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
// SPDX-License-Identifier: MIT
//
// NuzeHub 1.2.6 (F3) in a real browser: two windows share one host desk.
// The most recent explicit look choice must win, including a theme written
// straight to localStorage (what NuzeHub.app does), which 1.2.5 reverted about
// 2 s after load. Loopback only: run against a dev or preview server.
//   NUZEHUB_LOOK_URL=http://127.0.0.1:<port>/ node --test tests/look/look-sync.e2e.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const URL_ = process.env.NUZEHUB_LOOK_URL || "";
const EXE = process.env.NUZEHUB_CHROMIUM || undefined;

async function pick(page, group, label) {
  // 1.2.7: a cold dev server can reload the page once (Vite "optimized dependencies changed"); wait for the rail.
  await page.waitForSelector('button[aria-label="Settings"]', { state: "attached", timeout: 60_000 });
  await page.evaluate(() => document.querySelector('button[aria-label="Settings"]').click());
  await page.waitForTimeout(800);
  const ok = await page.evaluate(([g, l]) => {
    const root = document.querySelector(`[role=radiogroup][aria-label="${g}"]`);
    const b = root && [...root.querySelectorAll("[role=radio]")].find((x) => x.textContent.trim() === l);
    if (!b) return false;
    b.click();
    return true;
  }, [group, label]);
  assert.ok(ok, `could not pick ${label}`);
}
const themeOf = (page) => page.evaluate(() => document.documentElement.dataset.theme);
// Adoption through the host needs the 400 ms push debounce plus a 2 s heartbeat; poll (up to 15 s) so a loaded machine is not a false failure.
async function settle(page, want, ms = 15000) {
  const end = Date.now() + ms;
  let got = await themeOf(page);
  while (got !== want && Date.now() < end) {
    await page.waitForTimeout(250);
    got = await themeOf(page);
  }
  return got;
}

test("most recent explicit look choice wins across windows and over the host copy", { timeout: 240_000 }, async () => {
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(URL_), "set NUZEHUB_LOOK_URL to a loopback dev or preview server");
  const browser = await chromium.launch({ executablePath: EXE, args: ["--no-sandbox"] });
  try {
    const a = await (await browser.newContext()).newPage();
    const b = await (await browser.newContext()).newPage();
    await a.goto(URL_, { waitUntil: "load" });
    await b.goto(URL_, { waitUntil: "load" });
    await a.waitForTimeout(4000);
    await b.waitForTimeout(500);

    await pick(a, "Dark theme", "HUDdy Slate");
    await a.waitForTimeout(5000);
    assert.equal(await themeOf(a), "slate", "A keeps its own pick after 2+ heartbeats");
    assert.equal(await settle(b, "slate"), "slate", "B adopts A's newer pick");

    await pick(b, "Dark theme", "Neon");
    await b.waitForTimeout(5000);
    assert.equal(await themeOf(b), "neon");
    assert.equal(await settle(a, "neon"), "neon", "A adopts B's newer pick");

    // NuzeHub.app path: write state.darkTheme into the persisted blob, then reload.
    await a.evaluate(() => {
      const obj = JSON.parse(localStorage.getItem("nuzehub"));
      obj.state.darkTheme = "github";
      localStorage.setItem("nuzehub", JSON.stringify(obj));
    });
    await a.reload({ waitUntil: "load" });
    await a.waitForTimeout(7000);
    // 1.2.7: a cold dev server can still be hydrating or reloading at 7 s; poll for the pick, then require it to hold
    // for 3 s more (a revert by the older host copy would flip it back within one 2 s heartbeat).
    assert.equal(await settle(a, "github"), "github", "the localStorage choice is not reverted by the older host copy");
    for (let i = 0; i < 3; i++) {
      await a.waitForTimeout(1000);
      assert.equal(await themeOf(a), "github", "the localStorage choice holds after load");
    }
    await b.waitForTimeout(1000);
    assert.equal(await settle(b, "github"), "github", "and it reaches the other window through the host");
  } finally {
    await browser.close();
  }
});
