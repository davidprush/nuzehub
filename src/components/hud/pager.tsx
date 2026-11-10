import { useCallback, useMemo, useState } from "react";
import { HudButton } from "@/components/hud/controls";
import { DEFAULT_PAGE_SIZE, clampPage, needsPager, pageCount, pageOfIndex, pageSlice } from "@/lib/desk/pager";

/**
 * Client-side paging for a list. The stored page is clamped on every render, so removing items
 * never leaves the view on an empty page past the end. Call `showIndex(i)` after an add to jump
 * to the page that holds the new item.
 */
export function usePager<T>(items: readonly T[], size = DEFAULT_PAGE_SIZE) {
  const [rawPage, setRawPage] = useState(0);
  const total = items.length;
  const page = clampPage(rawPage, total, size);
  const pages = pageCount(total, size);
  const pageItems = useMemo(() => pageSlice(items, page, size), [items, page, size]);
  const showIndex = useCallback((index: number) => setRawPage(pageOfIndex(index, size)), [size]);
  const prev = useCallback(() => setRawPage((p) => Math.max(0, clampPage(p, total, size) - 1)), [total, size]);
  const next = useCallback(() => setRawPage((p) => clampPage(clampPage(p, total, size) + 1, total, size)), [total, size]);
  return {
    page,
    pages,
    total,
    size,
    start: page * size,
    pageItems,
    visible: needsPager(total, size),
    setPage: setRawPage,
    showIndex,
    prev,
    next,
  };
}

export type Pager = ReturnType<typeof usePager>;

/** Prev / "1 / 3" / Next, drawn with the shared HUD buttons. Hidden when the list fits one page. */
export function HudPager({ pager, label, className = "" }: { pager: Pager; label: string; className?: string }) {
  if (!pager.visible) return null;
  const first = pager.page <= 0;
  const last = pager.page >= pager.pages - 1;
  return (
    <nav aria-label={`${label} pages`} className={`mt-3 flex items-center gap-2 ${className}`} data-pager={label}>
      <HudButton onClick={pager.prev} disabled={first} aria-label={`Previous ${label} page`}>
        ‹ Prev
      </HudButton>
      <span className="hud-label tabular-nums" aria-live="polite" data-pager-indicator="">
        {pager.page + 1} / {pager.pages}
      </span>
      <HudButton onClick={pager.next} disabled={last} aria-label={`Next ${label} page`}>
        Next ›
      </HudButton>
      <span className="hud-label ml-auto tabular-nums">
        {pager.start + 1}–{Math.min(pager.total, pager.start + pager.size)} of {pager.total}
      </span>
    </nav>
  );
}
