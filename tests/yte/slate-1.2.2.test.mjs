// S24 Part B: HUDdy Slate is opt-in in Server 1.2.2. These assertions fail on the
// vendored 1.2.1 theme.ts and pass on 1.2.2. Tokens come from huddy-theme 0.2.0.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DARK_THEMES, isThemeId, THEME_COLOR } from "../../src/lib/desk/theme.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const FF = "#" + "ffffff";
const read = (p) => readFileSync(join(ROOT, p), "utf8");

describe("1.2.2 HUDdy Slate (opt-in)", () => {
  test("(base) 1.2.1 theme.ts has no slate id", () => {
    const old = read("tests/yte/fixtures/v1.2.1/theme.ts");
    assert.equal(old.includes('"slate"'), false);
    assert.match(old, /"hud" \| "github"/);
  });

  test("slate is an opt-in dark theme; default id is still hud", () => {
    assert.equal(isThemeId("slate"), true);
    assert.equal(isThemeId("hud"), true);
    assert.deepEqual(
      DARK_THEMES.find((t) => t.id === "slate"),
      { id: "slate", label: "HUDdy Slate" },
    );
    assert.equal(DARK_THEMES[0].id, "hud");
    assert.equal(THEME_COLOR.slate, "#06090f"); // official web-frame token
    assert.equal(THEME_COLOR.hud, "#03060b");
  });

  test("vendored 0.2.0 Slate tokens have no white ink and use #78c8dc / #090e18", () => {
    const css = read("src/lib/desk/huddy-slate/huddy-slate.css");
    const json = read("src/lib/desk/huddy-slate/tokens-slate.json");
    for (const body of [css, json]) {
      assert.equal(body.toLowerCase().includes(FF), false);
      assert.match(body, /#78c8dc/);
      assert.match(body, /#090e18/);
      assert.match(body, /#d9e4f1/);
    }
    assert.match(css, /\[data-theme="slate"\]/);
    assert.match(css, /--color-accent-fg: #090e18/);
    assert.match(css, /--glass: rgba\(9, 14, 24, 0\.55\)/);
  });

  test("styles.css maps official Slate tokens and Transcripts on-accent ink", () => {
    const css = read("src/styles.css");
    const start = css.indexOf('html[data-theme="slate"] {');
    assert.ok(start >= 0, "missing slate theme block");
    const head = css.slice(start, css.indexOf("}", start) + 1);
    assert.equal(head.toLowerCase().includes(FF), false);
    assert.match(head, /--color-bg: #06090f/);
    assert.match(head, /--surface-solid: #090e18/);
    assert.match(head, /--color-fg: #d9e4f1/);
    assert.match(head, /--ink-high: #e2ebf6/);
    assert.match(head, /--color-accent: #78c8dc/);
    assert.match(head, /--color-accent-fg: #090e18/);
    assert.match(css, /html\[data-theme="slate"\] \.ytt-page \{\s*--ytt-on-accent: #090e18;/);
    // Default HUDdy and GitHub Dark Transcripts ink is unchanged.
    assert.match(css, /html\[data-theme="hud"\] \.ytt-page \{\s*--ytt-on-accent: #021018;/);
    assert.match(css, /html\[data-theme="github"\] \.ytt-page \{\s*--ytt-on-accent: #0d1117;/);
  });
});
