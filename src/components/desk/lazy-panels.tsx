/**
 * 1.2.11 (B) code split: every desk panel, the hazards page and the background runners load as their own chunks.
 * lazyPanel() keeps the loaded module so, once preloadPanels() has run (on idle after first paint), a panel renders
 * synchronously on its first open: no Suspense frame, so panel_open_ms does not pay for the split.
 */
import { lazy, type ComponentType } from "react";

type Loader<P> = () => Promise<ComponentType<P>>;

export type LazyPanel<P> = ComponentType<P> & { preload: () => Promise<unknown> };

export function lazyPanel<P extends object>(load: Loader<P>): LazyPanel<P> {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const preload = () => {
    pending ??= load().then((component) => {
      loaded = component;
      return component;
    });
    return pending;
  };
  const Lazy = lazy(() => preload().then((component) => ({ default: component })));
  function Panel(props: P) {
    const Ready = loaded;
    return Ready ? <Ready {...props} /> : <Lazy {...props} />;
  }
  return Object.assign(Panel, { preload });
}

export const Brief = lazyPanel(() => import("@/components/desk/brief").then((m) => m.Brief));
export const Chat = lazyPanel(() => import("@/components/desk/chat").then((m) => m.Chat));
export const News = lazyPanel(() => import("@/components/desk/news").then((m) => m.News));
export const Markets = lazyPanel(() => import("@/components/desk/markets").then((m) => m.Markets));
export const Day = lazyPanel(() => import("@/components/desk/day").then((m) => m.Day));
export const Ideas = lazyPanel(() => import("@/components/desk/ideas").then((m) => m.Ideas));
export const Brain = lazyPanel(() => import("@/components/brain/brain").then((m) => m.Brain));
export const Transcripts = lazyPanel(() => import("@/components/desk/transcripts").then((m) => m.Transcripts));
export const YoutubeBoot = lazyPanel(() => import("@/components/desk/transcripts").then((m) => m.YoutubeBoot));
export const History = lazyPanel(() => import("@/components/desk/history").then((m) => m.History));
export const Automate = lazyPanel(() => import("@/components/desk/automate").then((m) => m.Automate));
export const AutomateRunner = lazyPanel(() => import("@/components/desk/automate").then((m) => m.AutomateRunner));
export const Settings = lazyPanel(() => import("@/components/desk/settings").then((m) => m.Settings));
export const MapPage = lazyPanel(() => import("@/components/desk/map-page").then((m) => m.MapPage));
export const HazardsPage = lazyPanel(() => import("@/components/hud/hazards-page").then((m) => m.HazardsPage));
export const HazardRunner = lazyPanel(() => import("@/components/hud/hazards-page").then((m) => m.HazardRunner));

const ALL = [Brief, News, Markets, Chat, Day, Ideas, Brain, Transcripts, History, Automate, Settings, MapPage, HazardsPage];

/** Load every panel chunk in the background, one after another, so first opens are instant. */
export function preloadPanels(): () => void {
  let stopped = false;
  const idle = (fn: () => void) =>
    typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(fn, { timeout: 1500 }) : window.setTimeout(fn, 200);
  const next = (index: number) => {
    if (stopped || index >= ALL.length) return;
    idle(() => {
      if (stopped) return;
      void ALL[index]!.preload().finally(() => next(index + 1));
    });
  };
  next(0);
  return () => {
    stopped = true;
  };
}
