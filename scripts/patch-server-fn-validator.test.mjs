import assert from "node:assert/strict";
import test from "node:test";
import { patchServerFnValidator } from "./patch-server-fn-validator.mjs";

test("a missed server function id is compiled from the source path and retried", async () => {
  const fnId = Buffer.from(
    JSON.stringify({
      file: "/src/lib/host/api.ts?tss-serverfn-split",
      export: "loadInstance_createServerFn_handler",
    }),
    "utf8",
  ).toString("base64url");
  const seen = [];
  let registered = false;
  const plugin = {
    name: "tanstack-start-core:validate-server-fn-id",
    load: {
      async handler(id) {
        seen.push(id);
        if (!registered) throw new Error(`Invalid server function ID: ${fnId}`);
        return "export {}";
      },
    },
  };
  patchServerFnValidator([plugin]);
  const result = await plugin.load.handler.call(
    {
      environment: {
        config: { root: "/app" },
        transformRequest: async (path) => {
          seen.push(path);
          registered = path === "/app/src/lib/host/api.ts";
        },
      },
    },
    `\0virtual:tanstack-start-validate-server-fn-id?id=${fnId}`,
  );
  assert.equal(result, "export {}");
  assert.deepEqual(seen, [
    "/app/src/lib/host/api.ts",
    `\0virtual:tanstack-start-validate-server-fn-id?id=${fnId}`,
  ]);
});
