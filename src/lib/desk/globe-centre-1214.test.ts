import { test } from "node:test";
import assert from "node:assert/strict";
import { globeCentreOffset } from "./globe-centre.ts";

test("globe centre sits midway between the top bar and the Day panel", () => {
  const [x, y] = globeCentreOffset({ height: 900, headerBottom: 40, panelTop: 780 });
  assert.equal(x, 28);
  assert.equal(450 + y, (40 + 780) / 2);
});

test("without a Day panel the band ends above the market tape", () => {
  const [, y] = globeCentreOffset({ height: 800, headerBottom: 40, panelTop: null });
  assert.equal(400 + y, Math.round((40 + 756) / 2));
});

test("a panel top that makes no sense is ignored", () => {
  const [, y] = globeCentreOffset({ height: 768, headerBottom: 40, panelTop: 60 });
  assert.equal(384 + y, Math.round((40 + 724) / 2));
});
