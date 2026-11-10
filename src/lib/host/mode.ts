export type HostMode = "local" | "remote";

let mode: HostMode = "local";
let apiKey: string | null = null;
let syncing = false;

export function hostMode(): HostMode {
  return mode;
}

export function isRemote(): boolean {
  return mode === "remote";
}

export function hostKey(): string | null {
  return apiKey;
}

export function setHostSession(next: { mode: HostMode; key: string | null }): void {
  mode = next.mode;
  apiKey = next.key;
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
