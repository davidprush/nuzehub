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
