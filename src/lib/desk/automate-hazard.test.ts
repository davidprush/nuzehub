import { test } from "node:test";
import assert from "node:assert/strict";
import { readAutomations } from "./automate.ts";

test("hazard automation actions survive the stored-data cleaner with defaults", () => {
  const [rule] = readAutomations([
    {
      name: "Hazard alerts",
      mode: "interval",
      everyMinutes: 15,
      actions: [
        { kind: "hazard-quake", region: "japan" },
        { kind: "hazard-volcano", minMagnitude: 3 },
        { kind: "hazard-storm", minMagnitude: 64 },
        { kind: "bogus" },
      ],
    },
  ]);
  assert.ok(rule);
  assert.equal(rule.actions.length, 3);
  assert.equal(rule.actions[0]!.minMagnitude, 6);
  assert.equal(rule.actions[0]!.region, "japan");
  assert.equal(rule.actions[1]!.minMagnitude, 3);
  assert.equal(rule.actions[2]!.minMagnitude, 64);
  assert.equal(rule.everyMinutes, 15);
});

test("auto-save actions survive the stored-data cleaner with bounded defaults", () => {
  const [rule] = readAutomations([
    {
      name: "Auto-save",
      actions: [
        { kind: "auto-archive" },
        { kind: "auto-archive", minScore: 15.5, para: "inbox", analyzeMissing: true, maxAnalyses: 99, maxSaves: 0 },
        { kind: "auto-archive", para: "nowhere" },
      ],
    },
  ]);
  assert.ok(rule);
  const [plain, custom, bad] = rule.actions;
  assert.deepEqual(
    { minScore: plain!.minScore, para: plain!.para, analyzeMissing: plain!.analyzeMissing, maxAnalyses: plain!.maxAnalyses, maxSaves: plain!.maxSaves },
    { minScore: 12, para: "resources", analyzeMissing: false, maxAnalyses: 3, maxSaves: 10 },
  );
  assert.equal(custom!.minScore, 15.5);
  assert.equal(custom!.para, "inbox");
  assert.equal(custom!.analyzeMissing, true);
  assert.equal(custom!.maxAnalyses, 10);
  assert.equal(custom!.maxSaves, 1);
  assert.equal(bad!.para, "resources");
});
