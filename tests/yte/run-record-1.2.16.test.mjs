// MIT License. Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
// 1.2.16 regression, in a real browser against the BUILT bundle: Second Brain's status carries `last_run` as an object
// (keys id, kind, dry_run, started, finished, channels, found, queued, errors). NuzeHub 1.2.15 drew it as a React child, the
// whole desk showed "Something went wrong" on the Transcripts page, and because the desk reopens the last page, on / too.
// Each case starts its own `vite preview` with a fake `brain` (tests/yte/fixtures/fake-brain-1216.mjs) that sends last_run in
// one shape: the new shape (the row), the old shape (a timestamp string), none, and junk. Needs `npm run build` first;
// without a build the cases print SKIP. Loopback only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { chromium } from "playwright";

// NUZEHUB_RUNREC_ROOT points the same cases at another built tree (the 1.2.15 baseline must fail them).
const HERE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROOT = process.env.NUZEHUB_RUNREC_ROOT || HERE;
const BRAIN = join(HERE, "tests", "yte", "fixtures", "fake-brain-1216.mjs");
const SHELL =
  process.env.NUZEHUB_CHROMIUM ||
  process.env.HOME + "/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const BUILT = existsSync(join(ROOT, ".vercel", "output", "static"));
const SHOTS = process.env.NUZEHUB_RUNREC_SHOTS || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function startServer(mode, extra = {}) {
  const port = await freePort();
  const home = mkdtempSync(join(tmpdir(), "nuzehub-runrec-"));
  const env = {
    PATH: `${dirname(process.execPath)}:/usr/sbin:/usr/bin:/bin`,
    HOME: home,
    NUZEHUB_HOME: home,
    NUZEHUB_BRAIN: BRAIN,
    FAKE_BRAIN_LAST_RUN: mode,
    NUZEHUB_FAKE_NO_LLM: "1",
    TERM: "dumb",
    LANG: "en_US.UTF-8",
    TZ: "America/New_York",
    ...extra,
  };
  if (process.env.NUZEHUB_FAKE_FETCH) env.NODE_OPTIONS = `--import=${process.env.NUZEHUB_FAKE_FETCH}`;
  const child = spawn(process.execPath, ["scripts/with-app-env.mjs", "./node_modules/.bin/vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: ROOT,
    env,
    detached: true,
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 600; i++) {
    try {
      const r = await fetch(base, { signal: AbortSignal.timeout(2000) });
      await r.arrayBuffer();
      if (r.status < 500) break;
    } catch {
      /* not yet */
    }
    await sleep(100);
  }
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* gone */
    }
    rmSync(home, { recursive: true, force: true });
  };
  return { base, stop };
}

const browsers = [];
const servers = [];
after(async () => {
  for (const b of browsers) await b.close().catch(() => {});
  for (const s of servers) s.stop();
});

/** Open the desk at base with an optional pre-seeded desk state, run fn(page, helpers), always close the context. */
async function withPage(base, { seed, init, width = 1440, height = 900 } = {}, fn) {
  const browser = await chromium.launch({ executablePath: SHELL, args: ["--no-sandbox", "--use-gl=swiftshader"] });
  browsers.push(browser);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, timezoneId: "America/New_York", locale: "en-US", colorScheme: "dark", reducedMotion: "reduce" });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    return u.hostname === "127.0.0.1" || u.protocol === "data:" || u.protocol === "blob:" ? route.continue() : route.abort();
  });
  if (seed) await context.addInitScript((value) => { if (!localStorage.getItem("nuzehub")) localStorage.setItem("nuzehub", value); }, JSON.stringify(seed));
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  const text = () => page.evaluate(() => document.body.innerText);
  const rail = (name) => page.evaluate((b) => document.querySelector(`nav[aria-label="Desk"] button[aria-label="${b}"]`)?.click(), name);
  try {
    await fn(page, { text, rail, errors });
  } finally {
    await context.close();
  }
}

async function settle(page) {
  await page.waitForTimeout(3500);
}

const fullPageError = (t) => /Something went wrong/.test(t);

for (const [mode, expect] of [
  ["object", { attr: "dry-run", has: ["Sync", "dry run", "Dec 5, 4:14 PM ET", "12 channels", "38 found", "5 queued", "1 error"] }],
  ["string", { attr: "run", has: ["finished Dec 5, 4:14 PM ET"], not: ["dry run", "channels"] }],
  ["null", { attr: "none", has: ["No run yet"] }],
  ["garbage", { attr: "run", has: [] }],
  ["nested", { attr: "dry-run", has: ["12 channels"] }],
]) {
  test(`run record shape "${mode}": the Transcripts page and / (reopened from the saved view) draw, with a readable summary`, { timeout: 180000 }, async (t) => {
    if (!BUILT) return t.skip("SKIP run-record-1.2.16: no build (run npm run build)");
    const server = await startServer(mode);
    servers.push(server);
    await withPage(server.base, {}, async (page, { text, rail, errors }) => {
      await page.goto(server.base, { waitUntil: "load" });
      await settle(page);
      assert.equal(fullPageError(await text()), false, "the desk opens");
      await rail("Transcripts");
      await settle(page);
      let body = await text();
      assert.equal(fullPageError(body), false, `YTT page crashed: ${body.slice(0, 200)}`);
      assert.equal(/Objects are not valid as a React child/.test(body), false);
      assert.equal(body.includes("[object Object]"), false, "no stringified object on the page");
      const last = page.locator("[data-ytt-last-run]");
      assert.equal(await last.count(), 1, "one Last run block");
      assert.equal(await last.getAttribute("data-ytt-last-run"), expect.attr);
      const lastText = (await last.innerText()).replace(/\s+/g, " ");
      for (const s of expect.has) assert.ok(lastText.toLowerCase().includes(s.toLowerCase()), `Last run says "${s}": ${lastText}`);
      for (const s of expect.not || []) assert.equal(lastText.toLowerCase().includes(s.toLowerCase()), false, `Last run does not say "${s}": ${lastText}`);
      assert.equal((await page.locator("[data-ytt-dry-run]").count()) > 0, expect.attr === "dry-run");
      assert.equal(await page.locator("[data-panel-error]").count(), 0, "no panel error card");
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: join(SHOTS, `run-record-${mode}-ytt.png`) });
      }
      // The desk reopens the saved view: reload / and the Transcripts page must come back, not the error page.
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("nuzehub") || "{}").state?.view);
      assert.equal(saved, "transcripts", "the page is saved as the desk view");
      await page.reload({ waitUntil: "load" });
      await settle(page);
      body = await text();
      assert.equal(fullPageError(body), false, `/ crashed after reload: ${body.slice(0, 200)}`);
      assert.equal(await page.locator("[data-ytt-last-run]").count(), 1, "the Transcripts page is back on /");
      assert.deepEqual(errors, [], "no uncaught page errors");
    });
  });
}

test("persisted desk state: a saved view of Transcripts in the version 12 shape opens / straight onto the page (new run shape)", { timeout: 180000 }, async (t) => {
  if (!BUILT) return t.skip("SKIP run-record-1.2.16: no build (run npm run build)");
  const server = await startServer("object");
  servers.push(server);
  await withPage(server.base, { seed: { state: { view: "transcripts" }, version: 12 } }, async (page, { text }) => {
    await page.goto(server.base, { waitUntil: "load" });
    await settle(page);
    const body = await text();
    assert.equal(fullPageError(body), false, body.slice(0, 200));
    assert.equal(await page.locator("[data-ytt-last-run=\"dry-run\"]").count(), 1);
  });
});

test("persisted desk state: the older saved view id \"map\" and an unknown id both open the desk", { timeout: 180000 }, async (t) => {
  if (!BUILT) return t.skip("SKIP run-record-1.2.16: no build (run npm run build)");
  const server = await startServer("object");
  servers.push(server);
  for (const view of ["map", "no-such-page"]) {
    await withPage(server.base, { seed: { state: { view }, version: 12 } }, async (page, { text }) => {
      await page.goto(server.base, { waitUntil: "load" });
      await settle(page);
      assert.equal(fullPageError(await text()), false, `view ${view}`);
    });
  }
});

test("a panel that fails to draw shows its own card: Sync and health fails, Channels, the rail and the rest of the page keep working", { timeout: 180000 }, async (t) => {
  if (!BUILT) return t.skip("SKIP run-record-1.2.16: no build (run npm run build)");
  const server = await startServer("object");
  servers.push(server);
  // The run time is the only caller of toLocaleString with a short month and a numeric hour on this page; make it throw.
  const init = () => {
    const orig = Date.prototype.toLocaleString;
    Date.prototype.toLocaleString = function (loc, opts) {
      if (opts && opts.month === "short" && opts.hour === "numeric") throw new Error("injected render failure");
      return orig.call(this, loc, opts);
    };
  };
  await withPage(server.base, { init }, async (page, { text, rail }) => {
    await page.goto(server.base, { waitUntil: "load" });
    await settle(page);
    await rail("Transcripts");
    await settle(page);
    const body = await text();
    assert.equal(fullPageError(body), false, "the whole desk did not fall over");
    const card = page.locator('[data-panel-error="Sync and health"]');
    assert.equal(await card.count(), 1, "Sync and health shows its own card");
    assert.ok(/could not be shown/i.test(await card.innerText()));
    assert.ok((await card.locator("[data-panel-error-message]").innerText()).includes("injected render failure"));
    assert.equal(await page.locator("[data-ytt-last-run]").count(), 0);
    assert.equal(await page.locator('[data-panel-error="Transcripts"]').count(), 0, "the page itself still draws");
    assert.ok(/channels/i.test(body) && /AUT/i.test(body) && /CFG/i.test(body), "the other panels are drawn");
    assert.ok((await page.locator('nav[aria-label="Desk"] button').count()) > 5, "the rail is there");
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, "panel-error-card-sync.png") });
    }
    await rail("Ops");
    await page.waitForTimeout(1500);
    assert.equal(fullPageError(await text()), false);
  });
});

test("a page that fails to draw shows its own card with Try again and Back to Ops, and the desk stays up", { timeout: 180000 }, async (t) => {
  if (!BUILT) return t.skip("SKIP run-record-1.2.16: no build (run npm run build)");
  const server = await startServer("object", { FAKE_BRAIN_ITEMS: "2" });
  servers.push(server);
  // Two items published 2099-01-0N make the Transcripts list sort compare them; make only that comparison throw.
  const init = () => {
    const orig = String.prototype.localeCompare;
    String.prototype.localeCompare = function (...args) {
      if (String(this).startsWith("2099-01-")) throw new Error("injected page failure");
      return orig.apply(this, args);
    };
  };
  await withPage(server.base, { init }, async (page, { text, rail }) => {
    await page.goto(server.base, { waitUntil: "load" });
    await settle(page);
    await rail("Transcripts");
    await settle(page);
    assert.equal(fullPageError(await text()), false, "the whole desk did not fall over");
    const card = page.locator('[data-panel-error="Transcripts"]');
    assert.equal(await card.count(), 1, "the Transcripts page shows its own card");
    assert.ok((await card.locator("[data-panel-error-message]").innerText()).includes("injected page failure"));
    assert.ok((await page.getByRole("button", { name: "Try again" }).count()) >= 1);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, "page-error-card-transcripts.png") });
    }
    await page.getByRole("button", { name: "Back to Ops" }).click();
    await page.waitForTimeout(1800);
    assert.equal(await card.isVisible().catch(() => false), false, "Back to Ops leaves the failed page");
    assert.equal(fullPageError(await text()), false);
    assert.ok(/SITREP/.test(await text()), "the Ops desk is showing");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("nuzehub") || "{}").state?.view);
    assert.equal(saved, "ops", "the saved view is Ops again");
  });
});
