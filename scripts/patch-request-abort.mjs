import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const MARK = "code === \"ECONNRESET\" || code === \"EPIPE\" || code === \"ECONNABORTED\" || code === \"ERR_STREAM_PREMATURE_CLOSE\"";
const NARROW = "if (current.name === \"AbortError\" || current.code === \"ABORT_ERR\" || current.code === 20) return true;";
const BROAD = `if (current.name === "AbortError" || current.message === "This operation was aborted" || current.message === "aborted") return true;
\t\tconst code = current.code;
\t\tif (code === "ABORT_ERR" || code === 20 || code === "ECONNRESET" || code === "EPIPE" || code === "ECONNABORTED" || code === "ERR_STREAM_PREMATURE_CLOSE") return true;`;

/**
 * TanStack Start turns a closed connection into an unhandled 500.
 * srvx aborts the request when the response closes early, and h3 then logs
 * `AbortError: This operation was aborted`. A client that already left should
 * get a quiet 499 instead.
 */
export function patchRequestAbort() {
  const file = requestResponseFile();
  if (!file) return false;
  const source = readFileSync(file, "utf8");
  if (source.includes(MARK)) return false;
  if (source.includes(NARROW)) {
    writeFileSync(file, source.replace(NARROW, BROAD));
    return true;
  }
  const needle = "function handleResponseError(error) {\n\tif (error instanceof Response) return error;\n\tif (error instanceof Error) throw error;";
  if (!source.includes(needle)) return false;
  const replacement = `function isRequestAbort(error) {
\tconst seen = new Set();
\tlet current = error;
\twhile (current && typeof current === "object" && !seen.has(current)) {
\t\tseen.add(current);
\t\tif (current.name === "AbortError" || current.message === "This operation was aborted" || current.message === "aborted") return true;
\t\tconst code = current.code;
\t\tif (code === "ABORT_ERR" || code === 20 || code === "ECONNRESET" || code === "EPIPE" || code === "ECONNABORTED" || code === "ERR_STREAM_PREMATURE_CLOSE") return true;
\t\tcurrent = current.cause;
\t}
\treturn false;
}
function handleResponseError(error) {
\tif (error instanceof Response) return error;
\tif (isRequestAbort(error)) return new Response(null, { status: 499 });
\tif (error instanceof Error) throw error;`;
  writeFileSync(file, source.replace(needle, replacement));
  return true;
}

function requestResponseFile() {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("@tanstack/start-server-core/package.json");
    return join(dirname(pkg), "dist/esm/request-response.js");
  } catch {
    return null;
  }
}

patchRequestAbort();
