export type HostMode = "local" | "remote";

let mode: HostMode = "local";
let apiKey: string | null = null;
let trusted = false;
let syncing = false;

export function hostMode(): HostMode {
  return mode;
}

export function isRemote(): boolean {
  return mode === "remote";
}

/** This browser is a trusted device (NUZEHUB_TRUSTED_IPS): no key needed, host powers, but still a remote browser. */
export function isTrustedDevice(): boolean {
  return mode === "remote" && trusted;
}

/** Host-only controls (API keys, show / rotate the key, model endpoint): the host computer or a trusted device. */
export function canManageHost(): boolean {
  return mode === "local" || trusted;
}

export function hostKey(): string | null {
  return apiKey;
}

export function setHostSession(next: { mode: HostMode; key: string | null; trusted?: boolean }): void {
  mode = next.mode;
  apiKey = next.key;
  trusted = Boolean(next.trusted);
}

export function syncEnabled(): boolean {
  return syncing;
}

export function setSyncEnabled(value: boolean): void {
  syncing = value;
}

export function wipeClientPresence(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem("nuzehub");
    window.localStorage.removeItem("nuzehub-brain");
    window.localStorage.removeItem("dprdesk");
    window.localStorage.removeItem("dprdesk-brain");
    window.localStorage.removeItem("inkdesk");
    window.localStorage.removeItem("inkdesk-brain");
  } catch {
    /* private mode */
  }
  try {
    window.indexedDB.deleteDatabase("nuzehub-brain");
    window.indexedDB.deleteDatabase("dprdesk-brain");
    window.indexedDB.deleteDatabase("inkdesk-brain");
  } catch {
    /* ignore */
  }
}
