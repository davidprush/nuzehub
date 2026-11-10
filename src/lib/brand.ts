export const APP_NAME = "NuzeHub";

const PAIRS: [string, string][] = [
  ["nuzehub", "dprdesk"],
  ["nuzehub-brain", "dprdesk-brain"],
  ["nuzehub", "inkdesk"],
  ["nuzehub-brain", "inkdesk-brain"],
];

/**
 * Real browser storage. A bare `localStorage` read on the server hits Node's
 * experimental global and prints a warning even when the value is missing.
 */
function browserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    if (!storage || typeof storage.getItem !== "function") return null;
    return storage;
  } catch {
    return null;
  }
}

/** Keep an existing desk when the stored name changes. */
export function migrateDeskStorage(): void {
  const storage = browserStorage();
  if (!storage) return;
  for (const [next, prev] of PAIRS) {
    try {
      if (storage.getItem(next) == null) {
        const old = storage.getItem(prev);
        if (old != null) storage.setItem(next, old);
      }
    } catch {
      /* private mode */
    }
  }
}
