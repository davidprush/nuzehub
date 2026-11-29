/**
 * Deep links from the Ops overlays into pages. A NavTarget names a page and a thing on it; the page
 * consumes it (see components/hud/use-nav-landing.ts), scrolls the thing into view and flashes it.
 * Pure helpers live here so they can be unit tested.
 */

export type NavTarget =
  | { view: "brief"; section: "model" }
  | { view: "news"; storyId: string; url: string; title?: string }
  | { view: "markets"; symbol: string }
  | { view: "history"; linkId: string }
  | { view: "ideas"; ideaId: string }
  | { view: "settings"; section: "model" }
  | { view: "transcripts"; itemId: string; anchor?: string }
  | { view: "transcripts"; panel: "grab" | "search" | "list" | "reader" };

export type NavIntent = NavTarget & { nonce: number };

/** The data-nav-target value a page puts on the element to land on. */
export function targetKey(target: NavTarget): string {
  if (target.view === "brief") return `brief:${target.section}`;
  if (target.view === "news") return `news:${target.storyId}`;
  if (target.view === "settings") return `settings:${target.section}`;
  if (target.view === "history") return `history:link:${target.linkId}`;
  if (target.view === "ideas") return `ideas:${target.ideaId}`;
  if (target.view === "transcripts") {
    if ("panel" in target && target.panel) return `transcripts:panel:${target.panel}`;
    if ("itemId" in target && target.itemId) return target.anchor ? `transcripts:${target.itemId}:${target.anchor}` : `transcripts:${target.itemId}`;
  }
  return `markets:chart`;
}

export type NewsFilters = { window: string; topic: string | null; xOnly: boolean; minScore: number };

export type RevealResult = { filters: NewsFilters; changed: string[] } | { filters: null; changed: [] };

/**
 * The smallest set of filter changes that makes a story visible on News: first drop the topic, score
 * and X-only filters that are on, then widen the time window step by step. `visible` answers whether
 * the story shows under a given filter set. Returns `filters: null` when no change can reveal it.
 */
export function revealFilters(current: NewsFilters, windows: string[], visible: (filters: NewsFilters) => boolean): RevealResult {
  if (visible(current)) return { filters: current, changed: [] };
  let next = { ...current };
  const changed: string[] = [];
  const steps: [boolean, () => void, string][] = [
    [next.topic !== null, () => (next = { ...next, topic: null }), "cleared the topic filter"],
    [next.minScore > 0, () => (next = { ...next, minScore: 0 }), "removed the minimum score"],
    [next.xOnly, () => (next = { ...next, xOnly: false }), "turned off X only"],
  ];
  for (const [on, apply, label] of steps) {
    if (!on) continue;
    apply();
    changed.push(label);
    if (visible(next)) return { filters: next, changed };
  }
  const from = windows.indexOf(next.window);
  for (const window of windows.slice(from + 1)) {
    next = { ...next, window };
    if (visible(next)) return { filters: next, changed: [...changed, `widened the time range to ${window === "all" ? "everything" : `${window} day${window === "1" ? "" : "s"}`}`] };
  }
  return { filters: null, changed: [] };
}
