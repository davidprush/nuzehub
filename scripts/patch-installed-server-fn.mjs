import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const MARK = "await this.environment.transformRequest(absPath);";

/**
 * TanStack Start's dev validator recovers an unknown server-function id by
 * transforming `file?server-fn-module-lookup`. That query is excluded from the
 * compiler, so the id is never registered and every cold call 500s.
 * Compile the plain source path as well. Idempotent.
 * https://github.com/TanStack/router/issues/8447
 */
export function patchInstalledServerFnValidator() {
  const file = pluginFile();
  if (!file) return false;
  const source = readFileSync(file, "utf8");
  if (source.includes(MARK)) return false;
  const needle = "await this.environment.transformRequest(`${absPath}?${SERVER_FN_LOOKUP}`);";
  const next = "if (serverFnsById[fnId]) return `export {}`;";
  const start = source.indexOf(needle);
  const after = start < 0 ? -1 : source.indexOf(next, start + needle.length);
  if (after < 0) return false;
  const lineStart = source.lastIndexOf("\n", after) + 1;
  const indent = source.slice(lineStart, after);
  const insertAt = after + next.length;
  const addition = `\n${indent}await this.environment.transformRequest(absPath);\n${indent}if (serverFnsById[fnId]) return \`export {}\`;`;
  writeFileSync(file, source.slice(0, insertAt) + addition + source.slice(insertAt));
  return true;
}

function pluginFile() {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("@tanstack/start-plugin-core/package.json");
    return join(dirname(pkg), "dist/esm/vite/start-compiler-plugin/plugin.js");
  } catch {
    return null;
  }
}

patchInstalledServerFnValidator();
