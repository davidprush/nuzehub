// Server settings that may live in `.env.local` / `.env` (project root). Vite does not copy non-VITE_ entries
// from those files into process.env for the server, so read them the same way NUZEHUB_TRUSTED_IPS is read:
// the environment wins, then `.env.local`, then `.env`. Values are read once per server run (restart
// `npm run dev` after editing the file).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readDotenvValue } from "./trusted.ts";

export function readEnvSetting(name: string, root: string = process.cwd(), env: Record<string, string | undefined> = process.env): string | undefined {
  const live = env[name];
  if (live !== undefined) return live.trim();
  for (const file of [".env.local", ".env"]) {
    const full = path.join(root, file);
    try {
      if (!existsSync(full)) continue;
      const value = readDotenvValue(readFileSync(full, "utf8"), name);
      if (value !== undefined) return value.trim();
    } catch {
      /* unreadable file: try the next one */
    }
  }
  return undefined;
}

const cache = new Map<string, string | undefined>();

/** readEnvSetting, cached for this server run. */
export function envSetting(name: string): string | undefined {
  if (!cache.has(name)) cache.set(name, readEnvSetting(name));
  return cache.get(name);
}
