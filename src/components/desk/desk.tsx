import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Automate, AutomateRunner, Brain, Brief, Chat, Day, HazardRunner, HazardsPage, History, Ideas, MapPage, Markets, News, preloadPanels, Settings, Transcripts, YoutubeBoot } from "@/components/desk/lazy-panels";
import { useQuotes, useStories, useTape } from "@/components/desk/data";
import { MapDataProvider } from "@/lib/desk/map-data";
import { ModelBoot } from "@/components/desk/model-boot";
import { PanelBoundary } from "@/components/desk/panel-boundary";
import { Shell } from "@/components/desk/shell";
import { useLook } from "@/components/desk/use-look";
import { FocusSheet } from "@/components/hud/focus-sheet";
import { isImmersive, migrateView, VIEW_LABEL } from "@/components/hud/nav";
import { OpsHome } from "@/components/hud/ops-home";
import { useDesk } from "@/lib/desk/store";
import { useUi } from "@/lib/desk/ui-store";
import { useDesktop } from "@/components/hud/use-desktop";
import type { RangeKey, ViewId } from "@/lib/desk/types";

export function Desk() {
  const rawView = useDesk((s) => s.view);
  const setView = useDesk((s) => s.setView);
  // A view id saved by an older version (the points map used to be "map") opens its new page.
  const view: ViewId = migrateView(rawView) ?? "ops";
  useEffect(() => {
    if (view !== rawView) setView(view);
  }, [view, rawView, setView]);
  useEffect(() => {
    const root = document.documentElement;
    if (view === "transcripts") root.dataset.view = "transcripts";
    else delete root.dataset.view;
    return () => {
      delete root.dataset.view;
    };
  }, [view]);
  const hudBase = useUi((s) => s.hudBase);
  const desktop = useDesktop();
  // On desktop a page opens as an overlay, so the Ops or Map view underneath stays live around it.
  const base = desktop && !isImmersive(view) ? hudBase : null;
  useLook();
  const [range, setRange] = useState<RangeKey>("1mo");
  const stories = useStories();
  const quotes = useQuotes(range);
  const tape = useTape("5d");
  const deskData = useMemo(
    () => ({ stories: stories.stories, feedErrors: stories.errors, feedStatus: stories.status, quotes: quotes.quotes, tape: tape.quotes }),
    [stories.stories, stories.errors, stories.status, quotes.quotes, tape.quotes],
  );
  const [visited, setVisited] = useState<ViewId[]>(() => [view]);
  const scrolls = useRef<Partial<Record<ViewId, number>>>({});
  let pages = visited;
  const wanted = base ? [view, base] : [view];
  if (wanted.some((id) => !visited.includes(id))) {
    pages = [...visited, ...wanted.filter((id) => !visited.includes(id))];
    setVisited(pages);
  }

  useLayoutEffect(() => {
    const y = scrolls.current[view] ?? 0;
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
  }, [view]);

  // 1.2.11 (B): fetch the panel chunks on idle once the desk is up, so no first open waits on the network.
  useEffect(() => {
    let stop = () => {};
    const timer = window.setTimeout(() => {
      stop = preloadPanels();
    }, 1200);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, []);

  // 1.2.14: mount Brief and News (hidden, inert) once the desk is idle, so their first open and Brief -> News are a
  // show, not a React mount. In 1.2.13 the first Brief -> News took about 0.6 s.
  useEffect(() => {
    if (!desktop) return;
    const ids: ViewId[] = ["brief", "news"];
    let index = 0;
    let timer = 0;
    let idleId = 0;
    const queue = () => {
      timer = window.setTimeout(() => {
        const run = () => {
          const id = ids[index++];
          if (!id) return;
          setVisited((list) => (list.includes(id) ? list : [...list, id]));
          if (index < ids.length) queue();
        };
        if (typeof window.requestIdleCallback === "function") idleId = window.requestIdleCallback(run, { timeout: 3000 });
        else run();
      }, index === 0 ? 4000 : 1500);
    };
    queue();
    return () => {
      window.clearTimeout(timer);
      if (idleId && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId);
    };
  }, [desktop]);

  useEffect(() => {
    return useDesk.subscribe((state, prev) => {
      if (state.view !== prev.view) scrolls.current[prev.view] = window.scrollY;
    });
  }, []);

  return (
    <MapDataProvider data={deskData}>
    <Shell stories={stories.stories} feedErrors={stories.errors} feedStatus={stories.status}>
      <ModelBoot />
      <Suspense fallback={null}>
        <PanelBoundary name="Transcripts loader" silent><YoutubeBoot /></PanelBoundary>
        <PanelBoundary name="Hazards runner" silent><HazardRunner /></PanelBoundary>
        <PanelBoundary name="Automate runner" silent><AutomateRunner stories={stories.stories} quotes={quotes.quotes} reloadNews={stories.reload} /></PanelBoundary>
      </Suspense>
      {pages.map((id) => (
        <KeptPage key={id} id={id} live={id === view || id === base}>
          {id === "ops" ? <OpsHome /> : null}
          {id === "geo" ? <HazardsPage /> : null}
          {id === "brief" ? (
            <Brief stories={stories.stories} quotes={quotes.quotes} newsStatus={stories.status} />
          ) : null}
          {id === "chat" ? <Chat stories={stories.stories} quotes={quotes.quotes} /> : null}
          {id === "news" ? (
            <News stories={stories.stories} errors={stories.errors} status={stories.status} reload={stories.reload} />
          ) : null}
          {id === "pts" ? <MapPage stories={stories.stories} /> : null}
          {id === "day" ? <Day /> : null}
          {id === "markets" ? (
            <Markets
              quotes={quotes.quotes}
              stories={stories.stories}
              status={quotes.status}
              error={quotes.error}
              range={range}
              setRange={setRange}
              reload={quotes.reload}
            />
          ) : null}
          {id === "ideas" ? <Ideas stories={stories.stories} /> : null}
          {id === "brain" ? <Brain /> : null}
          {id === "transcripts" ? <Transcripts /> : null}
          {id === "history" ? <History /> : null}
          {id === "automate" ? <Automate /> : null}
          {id === "settings" ? <Settings /> : null}
        </KeptPage>
      ))}
    </Shell>
    </MapDataProvider>
  );
}

function KeptPage({ id, live, children }: { id: ViewId; live: boolean; children: ReactNode }) {
  const setView = useDesk((s) => s.setView);
  // 1.2.16: each page has its own boundary (inside the sheet, so the sheet and its close button stay), so one page that
  // fails to draw shows a small card with Try again and Back to Ops instead of replacing the whole desk.
  const guarded = (
    <PanelBoundary name={VIEW_LABEL[id] ?? id} onBack={id === "ops" ? undefined : () => setView("ops")}>
      {children}
    </PanelBoundary>
  );
  return (
    <div className={live ? "contents" : undefined} hidden={live ? undefined : true} inert={live ? undefined : true}>
      <Suspense fallback={null}>{isImmersive(id) ? guarded : <FocusSheet view={id} live={live}>{guarded}</FocusSheet>}</Suspense>
    </div>
  );
}
