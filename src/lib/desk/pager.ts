/**
 * Pure paging maths shared by every paged list (Settings topics and sources so far).
 * Pages are zero-based internally; the pager shows them one-based ("1 / 3").
 * The React side lives in components/hud/pager.tsx.
 */

export const DEFAULT_PAGE_SIZE = 10;

/** Number of pages for `total` items. An empty list still has one (empty) page. */
export function pageCount(total: number, size = DEFAULT_PAGE_SIZE): number {
  const n = Math.max(0, Math.floor(Number(total) || 0));
  const s = Math.max(1, Math.floor(Number(size) || DEFAULT_PAGE_SIZE));
  return Math.max(1, Math.ceil(n / s));
}

/** Keep a page index inside 0..pageCount-1 (e.g. after items were removed). */
export function clampPage(page: number, total: number, size = DEFAULT_PAGE_SIZE): number {
  const last = pageCount(total, size) - 1;
  const p = Math.floor(Number(page) || 0);
  return Math.min(last, Math.max(0, p));
}

/** Page that holds the item at `index`. */
export function pageOfIndex(index: number, size = DEFAULT_PAGE_SIZE): number {
  const s = Math.max(1, Math.floor(Number(size) || DEFAULT_PAGE_SIZE));
  return Math.max(0, Math.floor((Number(index) || 0) / s));
}

/** Items shown on `page` (the page is clamped first). */
export function pageSlice<T>(items: readonly T[], page: number, size = DEFAULT_PAGE_SIZE): T[] {
  const p = clampPage(page, items.length, size);
  return items.slice(p * size, p * size + size);
}

/** The pager only appears once a list needs more than one page. */
export function needsPager(total: number, size = DEFAULT_PAGE_SIZE): boolean {
  return total > size;
}

/** "1 / 3" */
export function pageLabel(page: number, total: number, size = DEFAULT_PAGE_SIZE): string {
  return `${clampPage(page, total, size) + 1} / ${pageCount(total, size)}`;
}
