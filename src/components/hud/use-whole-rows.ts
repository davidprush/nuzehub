import { useCallback, useEffect, useRef } from "react";
import { wholeRowCut } from "@/lib/desk/whole-rows";

/**
 * 1.2.7 item 6: keep a scrolling HUD list showing whole rows only. Returns a ref for the scroll body; rows are the
 * body's `li` elements. Re-measures on scroll, resize and when `version` changes (new rows).
 */
export function useWholeRows(version: unknown, selector = "li") {
  const ref = useRef<HTMLDivElement | null>(null);
  const frame = useRef(0);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const base = el.getBoundingClientRect().top - el.scrollTop + el.clientTop;
    const rows = [...el.querySelectorAll(selector)]
      .filter((li) => el.contains(li) && (li.parentElement?.parentElement === el || li.parentElement === el || (li as HTMLElement).dataset.worldDevItem !== undefined))
      .map((li) => {
        const box = li.getBoundingClientRect();
        return { top: box.top - base, bottom: box.bottom - base };
      });
    const cut = wholeRowCut(rows, el.scrollTop, el.clientHeight);
    const next = cut ? `inset(0 0 ${cut}px 0)` : "";
    if (el.style.clipPath !== next) el.style.clipPath = next;
    el.dataset.wholeRowsCut = String(cut);
  }, [selector]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const schedule = () => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(measure);
    };
    schedule();
    el.addEventListener("scroll", schedule, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => {
      cancelAnimationFrame(frame.current);
      el.removeEventListener("scroll", schedule);
      observer?.disconnect();
    };
  }, [measure, version]);

  return ref;
}
