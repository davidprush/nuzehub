// macOS Keychain storage for NuzeHub's API keys (NUZEHUB_KEYCHAIN=1 on darwin).
// Service "nuzehub" (or NUZEHUB_KEYCHAIN_SERVICE), account = provider id.
// D2 (Decision 7): with the default service, a key not found under "nuzehub" is read from the legacy
// "second-brain" service (Second Brain's `brain keys`). That fallback only reads: nothing is copied
// on its own and no "second-brain" entry is ever deleted. kcCopyLegacy copies only when called explicitly.
// Values go to `security -i` on stdin so they never appear in a process list.
import { execFileSync } from "node:child_process";
import { envSetting } from "./env-file.ts";
import { expandHomePath } from "./expand-home.ts";

export const DEFAULT_SERVICE = "nuzehub";
export const LEGACY_SERVICE = "second-brain";
const VALUE_RE = /^[A-Za-z0-9._:+/=-]{4,512}$/;
const TTL_MS = 60_000;
const cache = new Map<string, { value: string | null; at: number }>();

/** Where a key was found: the default "nuzehub" service, the legacy "second-brain" fallback, or a custom NUZEHUB_KEYCHAIN_SERVICE. */
export type KeychainSource = "nuzehub" | "second-brain" | "custom";

/** /usr/bin/security; NUZEHUB_TEST_SECURITY_BIN (process environment only) lets the tests use a fake binary. */
function securityBin(): string {
  return process.env.NUZEHUB_TEST_SECURITY_BIN || "/usr/bin/security";
}

export function keychainOn(): boolean {
  return process.platform === "darwin" && envSetting("NUZEHUB_KEYCHAIN") === "1";
}

/** The service keys are written to: NUZEHUB_KEYCHAIN_SERVICE, else "nuzehub". */
export function keychainService(): string {
  return envSetting("NUZEHUB_KEYCHAIN_SERVICE") || DEFAULT_SERVICE;
}

/** True when NUZEHUB_KEYCHAIN_SERVICE names a service other than the default (no legacy fallback then). */
export function customService(): boolean {
  return keychainService() !== DEFAULT_SERVICE;
}

function keychainArgs(): string[] {
  const kc = envSetting("NUZEHUB_KEYCHAIN_PATH");
  return kc ? [expandHomePath(kc)] : [];
}

function readService(service: string, account: string): string | null {
  const slot = `${service}\u0000${account}`;
  const hit = cache.get(slot);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value: string | null;
  try {
    value = execFileSync(securityBin(), ["find-generic-password", "-s", service, "-a", account, "-w", ...keychainArgs()], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim() || null;
  } catch {
    value = null;
  }
  cache.set(slot, { value, at: Date.now() });
  return value;
}

function forget(service: string, account: string): void {
  cache.delete(`${service}\u0000${account}`);
}

/** A key and where it came from. The legacy "second-brain" service is only read when the default service is in use. */
export function kcLookup(account: string): { value: string | null; source: KeychainSource | null } {
  const service = keychainService();
  const value = readService(service, account);
  if (value) return { value, source: service === DEFAULT_SERVICE ? "nuzehub" : "custom" };
  if (service === DEFAULT_SERVICE) {
    const legacy = readService(LEGACY_SERVICE, account);
    if (legacy) return { value: legacy, source: "second-brain" };
  }
  return { value: null, source: null };
}

export function kcGet(account: string): string | null {
  return kcLookup(account).value;
}

function writeService(service: string, account: string, value: string): void {
  if (!/^[a-z_]{2,40}$/.test(account)) throw new Error("Bad key name");
  if (!VALUE_RE.test(value)) throw new Error("That does not look like an API key.");
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(service)) throw new Error("Bad Keychain service name");
  const kc = keychainArgs().map((p) => ` "${p.replace(/"/g, "")}"`).join("");
  execFileSync(securityBin(), ["-i"], { input: `add-generic-password -U -s ${service} -a ${account} -w ${value}${kc}\n`, stdio: ["pipe", "ignore", "pipe"], timeout: 5000 });
  forget(service, account);
  if (readService(service, account) !== value) throw new Error("Keychain did not keep the key.");
}

/** Writes always go to the active service ("nuzehub" or NUZEHUB_KEYCHAIN_SERVICE), never to "second-brain". */
export function kcSet(account: string, value: string): void {
  writeService(keychainService(), account, value);
}

/** Deletes only from the active service. A legacy "second-brain" entry is never deleted. */
export function kcDelete(account: string): void {
  const service = keychainService();
  try {
    execFileSync(securityBin(), ["delete-generic-password", "-s", service, "-a", account, ...keychainArgs()], { stdio: "ignore", timeout: 5000 });
  } catch {
    /* already gone */
  }
  forget(service, account);
}

export type CopyReport = { copied: string[]; already: string[]; keptExisting: string[]; skipped: string[] };

/**
 * Explicit copy (never automatic): each account found under "second-brain" but not under "nuzehub" is written to
 * "nuzehub". The "second-brain" entry is left in place. An account already in "nuzehub" is never overwritten, so
 * running it again changes nothing. Only with the default service (a custom service has no legacy fallback).
 */
export function kcCopyLegacy(accounts: string[]): CopyReport {
  const report: CopyReport = { copied: [], already: [], keptExisting: [], skipped: [] };
  if (customService()) throw new Error(`NUZEHUB_KEYCHAIN_SERVICE is set to "${keychainService()}"; there is no second-brain fallback to copy from.`);
  for (const account of accounts) {
    forget(LEGACY_SERVICE, account);
    forget(DEFAULT_SERVICE, account);
    const legacy = readService(LEGACY_SERVICE, account);
    if (!legacy) continue;
    const current = readService(DEFAULT_SERVICE, account);
    if (current === legacy) report.already.push(account);
    else if (current) report.keptExisting.push(account);
    else if (!/^[a-z_]{2,40}$/.test(account) || !VALUE_RE.test(legacy)) report.skipped.push(account);
    else {
      writeService(DEFAULT_SERVICE, account, legacy);
      report.copied.push(account);
    }
  }
  return report;
}

/** Where each API key comes from (names and sources only; values never leave the server). */
export type KeychainState = {
  /** off: NUZEHUB_KEYCHAIN not on, keys in data/instance.json. nuzehub: default service. second-brain-fallback: at least one key read from the legacy service. custom: NUZEHUB_KEYCHAIN_SERVICE. */
  mode: "off" | "nuzehub" | "second-brain-fallback" | "custom";
  service: string | null;
  legacyService: string | null;
  keys: Record<string, KeychainSource | "instance.json" | null>;
  /** Keys found only under the legacy service; the explicit copy would write these to "nuzehub". */
  legacyOnly: string[];
};

/** D2 status for the given key ids. With the Keychain off this never runs security. */
export function keychainState(ids: string[], stored: Record<string, string>): KeychainState {
  if (!keychainOn()) {
    return { mode: "off", service: null, legacyService: null, keys: Object.fromEntries(ids.map((id) => [id, stored[id] ? "instance.json" : null])), legacyOnly: [] };
  }
  const keys: KeychainState["keys"] = {};
  const legacyOnly: string[] = [];
  for (const id of ids) {
    const hit = kcLookup(id);
    keys[id] = hit.source ?? (stored[id] ? "instance.json" : null);
    if (hit.source === "second-brain") legacyOnly.push(id);
  }
  const custom = customService();
  return { mode: custom ? "custom" : legacyOnly.length ? "second-brain-fallback" : "nuzehub", service: keychainService(), legacyService: custom ? null : LEGACY_SERVICE, keys, legacyOnly };
}
