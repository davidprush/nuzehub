/**
 * 1.2.11 fix 13: a rail tooltip (HISTORY, BRIEF...) must not cover a HUD panel header (the Layers header sat right
 * next to the rail). Given the tooltip box and the header boxes it could overlap, return the vertical shift (px) that
 * moves it clear: below the header when there is room, otherwise above it. Pure; rail-tip.test.ts.
 */
export type Box = { top: number; bottom: number; left: number; right: number };

const GAP = 4;

function hits(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * 1.2.12 fix 3: a rail tooltip sat on the left edge of the Layers rows (it covered the E and the row number of
 * "Exchanges"). tipPlace() keeps the tooltip beside its rail button when that spot is clear of every HUD panel and
 * otherwise moves it right, past the panels it would cover, then up or down clear of any other panel. Falls back to the
 * 1.2.11 vertical shift when there is no room on the right. Returns pixel offsets. Pure; rail-tip-1212.test.ts.
 */
export function tipPlace(tip: Box, panels: Box[], viewportWidth: number, viewportHeight: number): { dx: number; dy: number } {
  if (!panels.some((panel) => hits(tip, panel))) return { dx: 0, dy: 0 };
  const width = tip.right - tip.left;
  const covered = panels.filter((panel) => hits(tip, panel));
  const dx = Math.max(...covered.map((panel) => panel.right)) + GAP - tip.left;
  if (tip.left + dx + width > viewportWidth - GAP) return { dx: 0, dy: tipShift(tip, panels, viewportHeight) };
  const moved = { ...tip, left: tip.left + dx, right: tip.right + dx };
  return { dx, dy: tipShift(moved, panels, viewportHeight) };
}

export function tipShift(tip: Box, heads: Box[], viewportHeight: number): number {
  let shift = 0;
  for (let pass = 0; pass < 4; pass++) {
    const box = { ...tip, top: tip.top + shift, bottom: tip.bottom + shift };
    const head = heads.find((item) => hits(box, item));
    if (!head) return shift;
    const height = tip.bottom - tip.top;
    const below = head.bottom + GAP - tip.top;
    const above = head.top - GAP - height - tip.top;
    shift = tip.bottom + below + 0 <= viewportHeight && Math.abs(below) <= Math.abs(above) ? below : tip.top + above >= 0 ? above : below;
  }
  return shift;
}
