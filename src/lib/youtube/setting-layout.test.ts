import { test } from "node:test";
import assert from "node:assert/strict";
import { settingDisplayValue, settingKeySegments, settingRowWide } from "./setting-layout.ts";
import { defaultSettings } from "./snapshot-core.ts";

// 1.2.7 items 1-2: CFG Sources rows.
test("items 1-2: list and long values get a full-width control, flags and short numbers stay compact", () => {
  const rows = defaultSettings();
  const byKey = (key: string) => {
    const row = rows.find((item) => item.key === key);
    assert.ok(row, `fixture row ${key}`);
    return row;
  };
  assert.equal(settingRowWide(byKey("sources.order")), true);
  assert.equal(settingDisplayValue(byKey("sources.order")), "takeout,manual,opml,ytsubs,data-api");
  assert.equal(settingRowWide(byKey("sources.manual.path")), true);
  assert.equal(settingRowWide(byKey("sources.manual.enabled")), false);
  assert.equal(settingRowWide(byKey("rate.backoff_max_s")), false);
  assert.equal(settingRowWide(byKey("rate.timeout_s")), false);
  assert.equal(settingRowWide(byKey("retrieval.languages")), true);
  assert.equal(settingRowWide({ key: "x.y", type: "str", value: "a much longer free text value" }), true);
});

test("items 1-2: keys break only after a dot and keep every character", () => {
  assert.deepEqual(settingKeySegments("rate.backoff_max_s"), ["rate.", "backoff_max_s"]);
  assert.deepEqual(settingKeySegments("sources.manual.enabled"), ["sources.", "manual.", "enabled"]);
  assert.equal(settingKeySegments("sources.data-api.enabled").join(""), "sources.data-api.enabled");
});
