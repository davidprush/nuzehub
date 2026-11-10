import { resolve } from "node:path";

/**
 * TanStack Start 1.171 rejects a server-function call when the dev server has
 * not compiled that file yet. Its recovery transform uses `?server-fn-module-lookup`,
 * and that query is excluded from the compiler, so the id stays unknown.
 * After that miss, compile the plain source path and ask again.
 * https://github.com/TanStack/router/issues/8447
 */
export function patchServerFnValidator(plugins) {
  for (const plugin of flattenPlugins(plugins)) {
    const load = plugin?.load;
    if (plugin?.name !== "tanstack-start-core:validate-server-fn-id" || typeof load?.handler !== "function") continue;
    const original = load.handler;
    load.handler = async function (id) {
      try {
        await compileServerFnSource(this, functionId(id));
      } catch {
        // Fall through. The installed validator has its own recovery.
      }
      return original.call(this, id);
    };
  }
  return plugins;
}

function flattenPlugins(plugins) {
  const out = [];
  const visit = (value) => {
    if (!value) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    out.push(value);
  };
  visit(plugins);
  return out;
}

function functionId(moduleId) {
  const query = moduleId.slice(moduleId.indexOf("?") + 1);
  return new URLSearchParams(query).get("id") ?? "";
}

function sourcePath(file) {
  let source = file;
  if (source.startsWith("/@id/")) source = source.slice("/@id/".length);
  else if (source.startsWith("/@fs/")) source = source.slice("/@fs".length).replace(/^\/([A-Za-z]:\/)/, "$1");
  else if (source.startsWith("/")) source = source.slice(1);
  const query = source.indexOf("?");
  return query === -1 ? source : source.slice(0, query);
}

async function compileServerFnSource(context, fnId) {
  if (!fnId) return;
  let decoded;
  try {
    decoded = JSON.parse(Buffer.from(fnId, "base64url").toString("utf8"));
  } catch {
    return;
  }
  if (typeof decoded.file !== "string") return;
  const root = context.environment?.config?.root ?? process.cwd();
  const absPath = resolve(root, sourcePath(decoded.file));
  await context.environment.transformRequest(absPath);
}
