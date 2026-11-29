import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));

function py(script) {
  const result = spawnSync("python3", [join(here, script)], { encoding: "utf8" });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result;
}

test("existing 13 desktop views: content right of the rail is unchanged", () => {
  if (!process.env.NUZEHUB_YTE_BEFORE || !process.env.NUZEHUB_YTE_AFTER) {
    console.log("SKIP pixel-diff (capture dirs not set)");
    return;
  }
  const result = py("pixel-diff.py");
  assert.equal(result.status, 0);
});

test("new Transcripts shots: no #ffffff and dark-on-accent selection", () => {
  if (!process.env.NUZEHUB_YTE_SHOTS) {
    console.log("SKIP color-check (NUZEHUB_YTE_SHOTS not set)");
    return;
  }
  const result = py("color-check.py");
  assert.equal(result.status, 0);
});
