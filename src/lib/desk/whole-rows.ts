/**
 * 1.2.7 item 6: the Intel feed and Watchlist bodies scroll, and their last visible row used to be cut in half at
 * the panel bottom. wholeRowCut() returns how many pixels to clip off the bottom of the scroll viewport so only
 * whole rows show (the clipped strip shows the panel background). Rows are measured relative to the scroll content.
 */
export interface RowBox {
  top: number;
  bottom: number;
}

/** 1.2.11 fix 14: height (px) from the first row's top to the bottom of row `n` (or the last row), so a list can
 * reserve room for `n` whole rows. */
export function rowsSpan(rows: RowBox[], n: number): number {
  if (!rows.length || n <= 0) return 0;
  const last = rows[Math.min(n, rows.length) - 1]!;
  return Math.max(0, Math.ceil(last.bottom - rows[0]!.top));
}

export function wholeRowCut(rows: RowBox[], scrollTop: number, clientHeight: number): number {
  if (clientHeight <= 0 || rows.length === 0) return 0;
  const viewTop = scrollTop;
  const viewBottom = scrollTop + clientHeight;
  const EPS = 0.5;
  for (const row of rows) {
    if (row.top < viewBottom - EPS && row.bottom > viewBottom + EPS) {
      // A row taller than the viewport, or the only row in view, is never hidden.
      if (row.top <= viewTop + EPS) return 0;
      return Math.max(0, Math.round(viewBottom - row.top));
    }
  }
  return 0;
}
