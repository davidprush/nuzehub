import { useEffect, useRef } from "react";
import { targetKey, type NavIntent, type NavTarget } from "@/lib/desk/nav-intent";
import { useDesk } from "@/lib/desk/store";
import { useUi } from "@/lib/desk/ui-store";
import type { ViewId } from "@/lib/desk/types";

let nonce = 0;

/** Open a page and land on something inside it (see useNavLanding). Works from Ops, GEO, PTS or a page. */
export function openTarget(target: NavTarget) {
  nonce += 1;
  useUi.getState().setNavIntent({ ...target, nonce });
  useDesk.getState().setView(target.view as ViewId);
}

const FLASH_MS = 2400;

function visibleTarget(key: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-nav-target="${CSS.escape(key)}"]`);
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return node;
  }
  return null;
}

/** Briefly glow an element (HUD pulse that fades in ~2s). */
export function flash(node: HTMLElement) {
  node.classList.remove("hud-flash");
  void node.offsetWidth; // restart the animation
  node.classList.add("hud-flash");
  node.dataset.navLanded = String(Date.now());
  window.setTimeout(() => node.classList.remove("hud-flash"), FLASH_MS);
}

/**
 * Consume deep links aimed at `view`. `prepare` runs first (select a symbol, reveal a story, ...) and may
 * override the data-nav-target key to land on, name extra keys to flash too, or return `false` to abandon.
 * Then the hook waits for the target element to render, scrolls it into view inside the page panel and
 * flashes it.
 */
export type Landing = { key?: string; extra?: string[] } | false | void;

export function useNavLanding(view: ViewId, prepare: (intent: NavIntent) => Landing) {
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  // Survives React's dev double-mount, so prepare() runs once per intent and a cancelled mount resumes.
  const prepared = useRef<{ nonce: number; landing: Landing } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let settle = 0;

    function land(intent: NavIntent) {
      if (intent.view !== view) return;
      if (prepared.current?.nonce !== intent.nonce) prepared.current = { nonce: intent.nonce, landing: prepareRef.current(intent) };
      const landing = prepared.current.landing;
      const finish = () => {
        if (useUi.getState().navIntent?.nonce === intent.nonce) useUi.getState().setNavIntent(null);
      };
      if (landing === false) return finish();
      const key = landing?.key ?? targetKey(intent);
      const extra = landing?.extra ?? [];
      const started = performance.now();
      cancelAnimationFrame(raf);
      const tick = () => {
        if (cancelled) return;
        const node = visibleTarget(key);
        const panel = node?.closest("section.hud-panel") as HTMLElement | null;
        const ready = node && (!panel || getComputedStyle(panel).visibility !== "hidden");
        if (!ready) {
          if (performance.now() - started < 6000) raf = requestAnimationFrame(tick);
          else finish();
          return;
        }
        finish();
        // Instant scroll: smooth scrolling over a long list is easily interrupted by late layout.
        node.scrollIntoView({ block: "start", behavior: "auto" });
        flash(node);
        for (const other of extra) {
          const extraNode = visibleTarget(other);
          if (extraNode) flash(extraNode);
        }
        // Re-align once if images or late data moved the target after the jump.
        const top = node.getBoundingClientRect().top;
        settle = window.setTimeout(() => {
          if (Math.abs(node.getBoundingClientRect().top - top) > 24) node.scrollIntoView({ block: "start", behavior: "auto" });
        }, 450);
      };
      // Let the page apply prepare()'s state before looking for the element.
      raf = requestAnimationFrame(() => requestAnimationFrame(tick));
    }

    const current = useUi.getState().navIntent;
    if (current) land(current);
    const unsubscribe = useUi.subscribe((state, previous) => {
      if (state.navIntent && state.navIntent !== previous.navIntent) land(state.navIntent);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      unsubscribe();
    };
  }, [view]);
}
