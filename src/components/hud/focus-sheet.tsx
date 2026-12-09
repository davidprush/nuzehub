import { useEffect, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, Settings, X } from "lucide-react";
import { useHudRegion } from "@/components/hud/hud-region";
import { NAV, VIEW_LABEL } from "@/components/hud/nav";
import { HudPanel } from "@/components/hud/panel";
import { useDesktop } from "@/components/hud/use-desktop";
import { useGlobe } from "@/lib/desk/globe-store";
import { useDesk } from "@/lib/desk/store";
import type { ViewId } from "@/lib/desk/types";
import { useUi } from "@/lib/desk/ui-store";

const MAX_WIDTH = 1000;
/** The Settings modal sits over the dimmed panels, so it may use more than the free centre column (1.2.8 item 2). */
const MODAL_WIDTH = 840;
const RAIL = 56;
const TOPBAR = 40;

/**
 * 1.3.1: the maximised rectangle. It fills the area between the top bar, the icon rail and the bottom ticker (the
 * full-width bottom strip on Ops and Hazards; the window edge where there is none), over the other HUD panels but
 * never over those bars.
 */
function measureMaximised(gap = 12): { left: number; top: number; width: number; height: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const bar = document.querySelector<HTMLElement>("[data-desk-topbar]");
  const rail = document.querySelector<HTMLElement>('nav[aria-label="Desk"][data-hud-zone="left"]');
  const top = bar ? bar.getBoundingClientRect().bottom : TOPBAR;
  const left = rail ? rail.getBoundingClientRect().right : RAIL;
  let bottom = vh;
  for (const el of document.querySelectorAll<HTMLElement>('[data-hud-zone="bottom"]')) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.width >= (vw - left) * 0.9 && r.bottom >= vh - 1) bottom = Math.min(bottom, r.top);
  }
  const x = Math.round(left + gap);
  const y = Math.round(top + gap);
  return { left: x, top: y, width: Math.max(0, Math.round(vw - gap) - x), height: Math.max(0, Math.round(bottom - gap) - y) };
}

const NAV_ITEM: Partial<Record<ViewId, (typeof NAV)[number]>> = Object.fromEntries(NAV.map((item) => [item.id, item]));

/**
 * Hosts a full page (Brief, News, Markets, ... Settings) on desktop as a HUD panel centred over the globe,
 * fitted into the free centre region between the Ops or Map panels so it never covers them. The page scrolls
 * inside the panel; the page component itself is unchanged and lays itself out with container queries.
 * Esc or × returns to the view underneath. On phones the page renders inline, as before.
 */
export function FocusSheet({ view, live, children }: { view: ViewId; live: boolean; children: ReactNode }) {
  const setView = useDesk((s) => s.setView);
  const base = useUi((s) => s.hudBase);
  const desktop = useDesktop();
  const region = useHudRegion(live && desktop);
  // 1.3.1: maximise. Closing (×, Esc, the scrim, or any other way the page stops being live) ends it, so a
  // page always reopens at its normal size.
  const [maximised, setMaximised] = useState(false);
  const [wasLive, setWasLive] = useState(live);
  if (wasLive !== live) {
    setWasLive(live);
    if (!live) setMaximised(false);
  }
  const [viewport, setViewport] = useState(() => ({ w: typeof window === "undefined" ? 0 : window.innerWidth, h: typeof window === "undefined" ? 0 : window.innerHeight }));
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!live) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      setView(base);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [live, setView, base]);

  // On Ops the country inspector shares the centre column: picking something on the globe (or in the
  // Intel feed) closes the page so the inspector takes its place, instead of stacking on top of it.
  useEffect(() => {
    if (!live || !desktop || base !== "ops") return;
    return useGlobe.subscribe((state, prev) => {
      if (state.selected && state.selected !== prev.selected) setView("ops");
    });
  }, [live, desktop, base, setView]);

  if (!desktop) return <div className="hud-page @container pt-2">{children}</div>;

  const item = NAV_ITEM[view];
  const code = item?.code ?? (view === "settings" ? "CFG" : undefined);
  // 1.2.7 item 10: Settings is a modal task, so it dims the globe and panels behind it (top bar and rail stay
  // usable). Clicking the scrim closes Settings like Esc does. Other pages keep sharing the screen with the panels.
  const modal = view === "settings" && live;
  let style: { left: number; top: number; width: number; height: number } | { visibility: "hidden" } = { visibility: "hidden" };
  if (modal && viewport.w > 0) {
    // 1.2.8 item 2: a modal is not squeezed between the dimmed panels. It takes up to 840 px (never less than the free
    // centre), centred in the area right of the rail, from just under the top bar to just above the bottom edge.
    const avail = viewport.w - RAIL - 48;
    const width = Math.min(MAX_WIDTH, Math.max(region ? region.width : 0, Math.min(MODAL_WIDTH, avail)));
    const top = TOPBAR + 12;
    style = { left: RAIL + Math.round((viewport.w - RAIL - width) / 2), top, width, height: Math.max(240, viewport.h - top - 16) };
  }
  if (maximised && live && viewport.w > 0) {
    style = measureMaximised();
  } else if (!modal && region) {
    const width = Math.min(region.width, MAX_WIDTH);
    style = { left: region.left + Math.round((region.width - width) / 2), top: region.top, width, height: region.height };
  }

  return (
    <>
    {modal ? <div aria-hidden data-hud-scrim="settings" className="hud-scrim fixed top-10 right-0 bottom-0 left-14 z-[15]" onClick={() => setView(base)} /> : null}
    <HudPanel
      label={VIEW_LABEL[view]}
      meta={code && code !== VIEW_LABEL[view].toUpperCase() ? code : undefined}
      icon={item?.icon ?? Settings}
      className={`${modal ? "hud-panel--modal !fixed z-20" : "!fixed z-20"}${maximised ? " hud-panel--max" : ""}`}
      style={style}
      bodyClassName="hud-scroll hud-scroll--page @container overflow-x-hidden overflow-y-auto overscroll-contain px-5 pt-4 pb-6"
      action={
        <>
        <button
          type="button"
          aria-label={maximised ? `Restore ${VIEW_LABEL[view]}` : `Maximise ${VIEW_LABEL[view]}`}
          aria-pressed={maximised}
          title={maximised ? "Restore" : "Maximise"}
          data-hud-max={maximised ? "on" : "off"}
          onClick={() => setMaximised((m) => !m)}
          className="inline-flex size-7 items-center justify-center text-muted hover:text-fg"
        >
          {maximised ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </button>
        <button
          type="button"
          aria-label={`Close ${VIEW_LABEL[view]} (Esc)`}
          title="Close (Esc)"
          onClick={() => setView(base)}
          className="inline-flex size-7 items-center justify-center text-muted hover:text-fg"
        >
          <X className="size-3.5" />
        </button>
        </>
      }
    >
      <div data-page-overlay={view} className="hud-page">
        {children}
      </div>
    </HudPanel>
    </>
  );
}
