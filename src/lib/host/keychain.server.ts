// macOS Keychain storage for NuzeHub's API keys (NUZEHUB_KEYCHAIN=1 on darwin).
// Same service/account names as second-brain's `brain keys`: service "second-brain", account = provider id.
// Values go to `security -i` on stdin so they never appear in a process list.
import { execFileSync } from "node:child_process";
import { envSetting } from "./env-file.ts";

const SECURITY = "/usr/bin/security";
const SERVICE = envSetting("NUZEHUB_KEYCHAIN_SERVICE") || "second-brain";
const VALUE_RE = /^[A-Za-z0-9._:+/=-]{4,512}$/;
const TTL_MS = 60_000;
const cache = new Map<string, { value: string | null; at: number }>();

export function keychainOn(): boolean {
  return process.platform === "darwin" && envSetting("NUZEHUB_KEYCHAIN") === "1";
}

function keychainArgs(): string[] {
  const kc = envSetting("NUZEHUB_KEYCHAIN_PATH");
  return kc ? [kc] : [];
}

export function kcGet(account: string): string | null {
  const hit = cache.get(account);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value: string | null;
  try {
    value = execFileSync(SECURITY, ["find-generic-password", "-s", SERVICE, "-a", account, "-w", ...keychainArgs()], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim() || null;
  } catch {
    value = null;
  }
  cache.set(account, { value, at: Date.now() });
  return value;
}

export function kcSet(account: string, value: string): void {
  if (!/^[a-z_]{2,40}$/.test(account)) throw new Error("Bad key name");
  if (!VALUE_RE.test(value)) throw new Error("That does not look like an API key.");
  const kc = keychainArgs().map((p) => ` "${p.replace(/"/g, "")}"`).join("");
  execFileSync(SECURITY, ["-i"], { input: `add-generic-password -U -s ${SERVICE} -a ${account} -w ${value}${kc}\n`, stdio: ["pipe", "ignore", "pipe"], timeout: 5000 });
  cache.delete(account);
  if (kcGet(account) !== value) throw new Error("Keychain did not keep the key.");
}

export function kcDelete(account: string): void {
  try {
    execFileSync(SECURITY, ["delete-generic-password", "-s", SERVICE, "-a", account, ...keychainArgs()], { stdio: "ignore", timeout: 5000 });
  } catch {
    /* already gone */
  }
  cache.delete(account);
}
