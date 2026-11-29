import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Brain } from "@/components/brain/brain";
import { Automate, AutomateRunner } from "@/components/desk/automate";
import { Brief } from "@/components/desk/brief";
import { Chat } from "@/components/desk/chat";
import { useQuotes, useStories, useTape } from "@/components/desk/data";
import { MapDataProvider } from "@/lib/desk/map-data";
import { Day } from "@/components/desk/day";
import { History } from "@/components/desk/history";
import { Ideas } from "@/components/desk/ideas";
import { Markets } from "@/components/desk/markets";
import { MapPage } from "@/components/desk/map-page";
import { ModelBoot } from "@/components/desk/model-boot";
import { News } from "@/components/desk/news";
import { Settings } from "@/components/desk/settings";
import { Transcripts, YoutubeBoot } from "@/components/desk/transcripts";
import { Shell } from "@/components/desk/shell";
import { useLook } from "@/components/desk/use-look";
import { FocusSheet } from "@/components/hud/focus-sheet";
import { isImmersive, migrateView } from "@/components/hud/nav";
import { OpsHome } from "@/components/hud/ops-home";
import { HazardRunner, HazardsPage } from "@/components/hud/hazards-page";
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

  useEffect(() => {
    return useDesk.subscribe((state, prev) => {
      if (state.view !== prev.view) scrolls.current[prev.view] = window.scrollY;
    });
  }, []);

  return (
    <MapDataProvider data={deskData}>
    <Shell stories={stories.stories} feedErrors={stories.errors} feedStatus={stories.status}>
      <ModelBoot />
      <YoutubeBoot />
      <HazardRunner />
      <AutomateRunner stories={stories.stories} quotes={quotes.quotes} reloadNews={stories.reload} />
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
  return (
    <div className={live ? "contents" : undefined} hidden={live ? undefined : true} inert={live ? undefined : true}>
      {isImmersive(id) ? children : <FocusSheet view={id} live={live}>{children}</FocusSheet>}
    </div>
  );
}
