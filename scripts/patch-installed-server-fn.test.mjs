import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { patchInstalledServerFnValidator } from "./patch-installed-server-fn.mjs";

test("the installed server-fn validator compiles the source file on a cold id", () => {
  const require = createRequire(import.meta.url);
  const file = join(dirname(require.resolve("@tanstack/start-plugin-core/package.json")), "dist/esm/vite/start-compiler-plugin/plugin.js");
  assert.equal(patchInstalledServerFnValidator(), false);
  const source = readFileSync(file, "utf8");
  const lookup = source.indexOf("await this.environment.transformRequest(`${absPath}?${SERVER_FN_LOOKUP}`);");
  const clean = source.indexOf("await this.environment.transformRequest(absPath);");
  assert.ok(lookup > 0);
  assert.ok(clean > lookup);
});
