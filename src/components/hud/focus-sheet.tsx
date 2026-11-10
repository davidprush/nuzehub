import { useEffect, type ReactNode } from "react";
import { Settings, X } from "lucide-react";
import { useHudRegion } from "@/components/hud/hud-region";
import { NAV, VIEW_LABEL } from "@/components/hud/nav";
import { HudPanel } from "@/components/hud/panel";
import { useDesktop } from "@/components/hud/use-desktop";
import { useGlobe } from "@/lib/desk/globe-store";
import { useDesk } from "@/lib/desk/store";
import type { ViewId } from "@/lib/desk/types";
import { useUi } from "@/lib/desk/ui-store";

const MAX_WIDTH = 1000;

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
  const width = region ? Math.min(region.width, MAX_WIDTH) : 0;
  const style = region
    ? { left: region.left + Math.round((region.width - width) / 2), top: region.top, width, height: region.height }
    : { visibility: "hidden" as const };

  return (
    <HudPanel
      label={VIEW_LABEL[view]}
      meta={code && code !== VIEW_LABEL[view].toUpperCase() ? code : undefined}
      icon={item?.icon ?? Settings}
      className="!fixed z-20"
      style={style}
      bodyClassName="hud-scroll @container overflow-x-hidden overflow-y-auto overscroll-contain px-5 pt-4 pb-6"
      action={
        <button
          type="button"
          aria-label={`Close ${VIEW_LABEL[view]} (Esc)`}
          title="Close (Esc)"
          onClick={() => setView(base)}
          className="inline-flex size-7 items-center justify-center text-muted hover:text-fg"
        >
          <X className="size-3.5" />
        </button>
      }
    >
      <div data-page-overlay={view} className="hud-page">
        {children}
      </div>
    </HudPanel>
  );
}
