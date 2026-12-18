// Stage EPERM: runs the notes-folder access tests (src/lib/host/vault-eperm.test.ts, TypeScript) from the plain npm test list, so
// package.json stays byte-identical to the earlier stages. The TypeScript file is the test; this only runs it and reports.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("notes-folder access (EPERM / EACCES) tests pass: root, subfolder, partial load, other errors unchanged, no vault, messages", () => {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", "src/lib/host/vault-eperm.test.ts"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
  const pass = Number(/^ℹ pass (\d+)/m.exec(r.stdout)?.[1]);
  const fail = Number(/^ℹ fail (\d+)/m.exec(r.stdout)?.[1]);
  assert.equal(r.status, 0, r.stdout.slice(-2000) + r.stderr.slice(-500));
  assert.equal(fail, 0);
  assert.equal(pass, 10);
});
