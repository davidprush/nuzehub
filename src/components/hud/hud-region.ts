import { useEffect, useState } from "react";

/**
 * The HUD marks its fixed furniture with `data-hud-zone="top|bottom|left|right"`:
 * status bar and Alerts bar (top), icon rail and the SITREP/Layers column (left), Intel/Watchlist
 * column or the Map inspector column (right), Day dock and market tape (bottom).
 * The free centre region is what is left between them. Page overlays are fitted inside it so they never
 * cover another overlay, at any window size.
 */
export type HudRegion = { left: number; top: number; width: number; height: number };

const GAP = 12;

function visibleRect(el: Element): DOMRect | null {
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  return rect;
}

export function measureHudRegion(gap = GAP): HudRegion {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const zones = Array.from(document.querySelectorAll<HTMLElement>("[data-hud-zone]"));
  let left = 0;
  let right = vw;
  for (const el of zones) {
    const rect = visibleRect(el);
    if (!rect) continue;
    if (el.dataset.hudZone === "left") left = Math.max(left, rect.right);
    if (el.dataset.hudZone === "right") right = Math.min(right, rect.left);
  }
  let top = 0;
  let bottom = vh;
  for (const el of zones) {
    const rect = visibleRect(el);
    if (!rect) continue;
    // Bars only constrain the centre if they actually reach into the centre column.
    if (rect.right <= left || rect.left >= right) continue;
    if (el.dataset.hudZone === "top") top = Math.max(top, rect.bottom);
    if (el.dataset.hudZone === "bottom") bottom = Math.min(bottom, rect.top);
  }
  const x = Math.round(left + gap);
  const y = Math.round(top + gap);
  return { left: x, top: y, width: Math.max(0, Math.round(right - gap) - x), height: Math.max(0, Math.round(bottom - gap) - y) };
}

function same(a: HudRegion | null, b: HudRegion) {
  return !!a && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

/** Live free centre region; re-measured on resize and whenever HUD furniture changes size or appears. */
export function useHudRegion(active: boolean): HudRegion | null {
  const [region, setRegion] = useState<HudRegion | null>(null);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const observed = new Set<Element>();
    const resize = new ResizeObserver(() => schedule());
    function measure() {
      frame = 0;
      for (const el of document.querySelectorAll("[data-hud-zone]")) {
        if (!observed.has(el)) {
          observed.add(el);
          resize.observe(el);
        }
      }
      const next = measureHudRegion();
      setRegion((current) => (same(current, next) ? current : next));
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(measure);
    }
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-hud-zone"] });
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [active]);
  return active ? region : null;
}
