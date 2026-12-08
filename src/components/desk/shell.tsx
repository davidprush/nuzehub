import { feedChipTitle } from "@/lib/desk/feed-errors";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Moon, Plus, Search, Settings, Sun, Timer, X } from "lucide-react";
import { CaptureModal } from "@/components/brain/capture";
import { useBrain } from "@/lib/brain/store";
import { BrandLockup } from "@/components/desk/brand-mark";
import { useLook } from "@/components/desk/use-look";
import { XChip } from "@/components/desk/x-account";
import { GlobeStage } from "@/components/hud/globe-stage";
import { storyStatsTitle, useDeskStories } from "@/components/hud/use-ranked";
import { THEME_LABEL } from "@/lib/desk/theme";
import { isImmersive, NAV, VIEW_LABEL } from "@/components/hud/nav";
import { useClock, useDesktop } from "@/components/hud/use-desktop";
import { APP_NAME } from "@/lib/brand";
import { useDesk } from "@/lib/desk/store";
import { useUi } from "@/lib/desk/ui-store";
import { openTarget } from "@/components/hud/use-nav-landing";
import { searchDesk, type Hit } from "@/lib/desk/desk-search";
import { useYoutube } from "@/lib/youtube/store";
import { providerChip, providerLabel } from "@/lib/desk/cloud-llm";
import { cloudReady } from "@/lib/desk/ai-route";
import { cycleGlobeQuality, GLOBE_LAYERS, toggleGlobeLayer } from "@/lib/desk/globe-prefs";
import { useGlobe } from "@/lib/desk/globe-store";
import type { FeedError, Story, ViewId } from "@/lib/desk/types";


const COMMANDS: Hit[] = [
  { id: "go-ops", kind: "Jump", title: "Ops (globe)", view: "ops" },
  { id: "go-brief", kind: "Jump", title: "Brief", view: "brief" },
  { id: "go-news", kind: "Jump", title: "News", view: "news" },
  { id: "go-markets", kind: "Jump", title: "Markets", view: "markets" },
  { id: "go-geo", kind: "Jump", title: "GEO hazards (quakes, volcanoes, storms)", view: "geo" },
  { id: "go-pts", kind: "Jump", title: "PTS points map", view: "pts" },
  { id: "go-chat", kind: "Jump", title: "Chat", view: "chat" },
  { id: "go-day", kind: "Jump", title: "Day", view: "day" },
  { id: "go-ideas", kind: "Jump", title: "Ideas", view: "ideas" },
  { id: "go-brain", kind: "Jump", title: "Second brain", view: "brain" },
  { id: "go-transcripts", kind: "Jump", title: "Transcripts", view: "transcripts" },
  { id: "go-history", kind: "Jump", title: "History", view: "history" },
  { id: "go-automate", kind: "Jump", title: "Automate", view: "automate" },
  { id: "go-settings", kind: "Jump", title: "Settings", view: "settings" },
  { id: "go-x", kind: "Jump", title: "X account", view: "settings" },
  { id: "do-grab", kind: "Do", title: "Get transcript", view: "transcripts", target: { view: "transcripts", panel: "grab" }, action: "grab" },
  { id: "do-capture", kind: "Do", title: "Quick capture", action: "capture" },
  { id: "do-theme", kind: "Do", title: "Toggle light and dark", action: "theme" },
  { id: "do-focus", kind: "Do", title: "Start a 25 minute focus", action: "focus" },
  { id: "do-density", kind: "Do", title: "Toggle compact density", action: "density" },
];

export function Shell({
  children,
  stories,
  feedErrors = [],
  feedStatus = "ready",
}: {
  children: ReactNode;
  stories: Story[];
  feedErrors?: FeedError[];
  feedStatus?: "loading" | "ready" | "error";
}) {
  const view = useDesk((s) => s.view);
  const setView = useDesk((s) => s.setView);
  const setAppearance = useDesk((s) => s.setAppearance);
  const { dark, theme } = useLook();
  // 1.2.7: header, Sitrep and Intel feed count the same ranked, de-duplicated week of stories.
  const deskStories = useDeskStories();
  const model = useDesk((s) => s.model);
  const tasks = useDesk((s) => s.tasks);
  const events = useDesk((s) => s.events);
  const ideas = useDesk((s) => s.ideas);
  const watchlist = useDesk((s) => s.watchlist);
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const addTask = useDesk((s) => s.addTask);
  const focus = useDesk((s) => s.focus);
  const startFocus = useDesk((s) => s.startFocus);
  const stopFocus = useDesk((s) => s.stopFocus);
  const brainNotes = useBrain((s) => s.notes);
  const youtubeItems = useYoutube((s) => s.snapshot.items);
  const savedLinks = useDesk((s) => s.savedLinks) ?? [];
  const xAccount = useDesk((s) => s.xAccount);
  const engines = useUi((s) => s.engines);
  const engineProbe = useUi((s) => s.engineProbe);
  const aiActive = useUi((s) => s.aiActive);
  const cloudKeys = useUi((s) => s.cloudKeys);
  const modelHelp = useUi((s) => s.modelHelp);
  const setModelHelp = useUi((s) => s.setModelHelp);
  const desktop = useDesktop();
  const immersive = isImmersive(view);
  const hudBase = useUi((s) => s.hudBase);
  const setHudBase = useUi((s) => s.setHudBase);

  // Pages open as overlays on top of whichever immersive view (Ops or Map) was last on screen.
  useEffect(() => {
    if (view === "ops" || view === "geo" || view === "pts") setHudBase(view);
  }, [view, setHudBase]);

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureSeed, setCaptureSeed] = useState("");
  const now = useClock(1000);
  // The search box renders twice (desktop top bar + mobile row, one hidden by CSS), so each copy keeps its own refs.
  const boxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const focusSearch = () => {
    const inputs = inputRefs.current.filter((el): el is HTMLInputElement => Boolean(el));
    (inputs.find((el) => el.offsetParent !== null) ?? inputs[0])?.focus();
  };

  const hits = useMemo(
    () => searchDesk(query, stories, tasks, events, ideas, watchlist, brainNotes, savedLinks, xAccount?.handle ?? "", youtubeItems.map((item) => ({ itemId: item.item_id, title: item.title, body: item.segments.map((seg) => seg.text).join(" "), channel: item.channel, videoId: item.video_id, segments: item.segments, source: item.transcript_source, tags: item.tags }))),
    [query, stories, tasks, events, ideas, watchlist, brainNotes, savedLinks, xAccount?.handle, youtubeItems],
  );
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const commands = COMMANDS.filter((item) => !q || `${item.kind} ${item.title}`.toLowerCase().includes(q));
    const added = query.trim().match(/^add\s+(.+)$/i);
    const create: Hit[] = added?.[1]?.trim()
      ? [{ id: "add-task", kind: "Add", title: added[1].trim(), action: "add-task" }]
      : [];
    if (!q) return palette ? commands : [];
    return [...create, ...commands, ...hits];
  }, [query, hits, palette]);
  const active = rows[Math.min(cursor, Math.max(rows.length - 1, 0))];

  useEffect(() => {
    if (!focus) {
      document.title = APP_NAME;
      return;
    }
    const left = focus.endsAt - now;
    document.title = left > 0 ? `${formatLeft(left)} · ${APP_NAME}` : `Focus done · ${APP_NAME}`;
  }, [focus, now]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(true);
        setOpen(true);
        setQuery("");
        setCursor(0);
        focusSearch();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        setCaptureSeed("");
        setCaptureOpen(true);
        return;
      }
      if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        setCaptureSeed("");
        setCaptureOpen(true);
        return;
      }
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || typing) return;
      event.preventDefault();
      setPalette(false);
      focusSearch();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Globe hotkeys on Ops and Map: 1-8 layers, Q render quality, R reset view, P drop a pin.
  useEffect(() => {
    if (!immersive) return;
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      const n = Number(event.key);
      if (Number.isInteger(n) && n >= 1 && n <= GLOBE_LAYERS.length) {
        event.preventDefault();
        toggleGlobeLayer(GLOBE_LAYERS[n - 1]!.id);
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "q") cycleGlobeQuality();
      else if (key === "r") useGlobe.getState().resetView();
      else if (key === "p") useGlobe.getState().setPinMode(!useGlobe.getState().pinMode);
      else if (key === "escape") {
        useGlobe.getState().select(null);
        useGlobe.getState().setPinMode(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [immersive]);

  useEffect(() => {
    const fromHash = window.location.hash.startsWith("#capture=") ? decodeURIComponent(window.location.hash.slice("#capture=".length)) : "";
    const params = new URLSearchParams(window.location.search);
    const seed = fromHash || params.get("capture") || "";
    if (!seed) return;
    setCaptureSeed(seed);
    setCaptureOpen(true);
    const url = new URL(window.location.href);
    url.hash = "";
    url.searchParams.delete("capture");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, []);

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!boxRefs.current.some((box) => box?.contains(event.target as Node))) {
        setOpen(false);
        setPalette(false);
      }
    }
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, []);

  function choose(hit: Hit) {
    setQuery("");
    setOpen(false);
    setPalette(false);
    if (hit.action === "theme") {
      setAppearance(dark ? "light" : "dark");
      return;
    }
    if (hit.action === "density") {
      patchPrefs({ density: prefs.density === "compact" ? "comfortable" : "compact" });
      return;
    }
    if (hit.action === "capture") {
      setCaptureSeed("");
      setCaptureOpen(true);
      return;
    }
    if (hit.action === "add-task") {
      addTask(hit.title, "once");
      setView("day");
      return;
    }
    if (hit.action === "focus") {
      startFocus(25);
      setView("day");
      return;
    }
    if (hit.action === "grab") {
      openTarget({ view: "transcripts", panel: "grab" });
      return;
    }
    if (hit.id.startsWith("note-")) useBrain.getState().setPendingNoteId(hit.id.slice("note-".length));
    // Results stay inside NuzeHub: deep link to the item (News story, saved link, idea, symbol) or open its page.
    if (hit.target) {
      openTarget(hit.target);
      return;
    }
    if (hit.view) setView(hit.view);
  }

  // Operational: a local engine answered the check, a provider served a request, or a cloud provider is ready (ticked + key saved).
  // `engines` is the startup verdict (it also counted cloud readiness at that moment), so it goes stale when a
  // cloud provider is later unticked or its key cleared. Use the live probe for local engines and the live
  // cloud state instead, so the chip never shows a provider in green that cannot answer.
  const localUp = Boolean(engineProbe?.ollama?.ok || engineProbe?.lmstudio?.ok || engineProbe?.savedOk === true);
  const modelOn = model.state === "online" || localUp || aiActive?.source === "used" || (Boolean(aiActive) && cloudReady(prefs, cloudKeys));
  const modelChecking = engines === "checking" || model.state === "checking";
  const enabledFeeds = prefs.sources.filter((source) => source.enabled).length;
  const okFeeds = Math.max(0, enabledFeeds - new Set(feedErrors.map((item) => item.url).filter(Boolean)).size);
  const feedTone = feedStatus === "loading" ? "bg-accent hud-pulse" : feedStatus === "error" || okFeeds === 0 ? "bg-down" : okFeeds < enabledFeeds ? "bg-warn" : "bg-up";
  const clock = new Date(now);
  const utc = clock.toISOString().slice(11, 19);
  const local = clock.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const zone = shortZone(clock);

  const renderSearch = (slot: 0 | 1) => (
    <div
      ref={(el) => {
        boxRefs.current[slot] = el;
      }}
      className="relative min-w-0 flex-1"
    >
      <label className="sr-only" htmlFor={slot === 0 ? "desk-search" : "desk-search-mobile"}>
        Search the desk
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted" />
      <input
        id={slot === 0 ? "desk-search" : "desk-search-mobile"}
        ref={(el) => {
          inputRefs.current[slot] = el;
        }}
        value={query}
        placeholder="Search or jump to…"
        className="h-7 w-full rounded-[2px] border border-line bg-[color-mix(in_srgb,var(--color-bg)_60%,transparent)] pr-14 pl-8 font-mono text-xs text-fg transition-colors placeholder:text-muted hover:border-accent focus:border-accent focus:outline-none"
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(0);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          setPalette(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            event.currentTarget.blur();
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setCursor((index) => Math.min(index + 1, Math.max(rows.length - 1, 0)));
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setCursor((index) => Math.max(index - 1, 0));
          }
          if (event.key === "Enter" && active) {
            event.preventDefault();
            choose(active);
          }
        }}
      />
      {query ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            setCursor(0);
            focusSearch();
          }}
          className="absolute top-1/2 right-9 inline-flex size-6 -translate-y-1/2 items-center justify-center text-muted hover:text-fg"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
      <span className="pointer-events-none absolute top-1/2 right-1.5 hidden -translate-y-1/2 rounded-[2px] border border-line px-1 font-mono text-[10px] text-muted lg:inline">
        ⌘K
      </span>
      {open && (query.trim().length > 0 || palette) ? (
        <div className="desk-solid absolute top-full right-0 left-0 z-50 mt-2 max-h-[70vh] overflow-y-auto rounded-[3px] border border-line shadow-panel">
          {rows.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted">Nothing matches.</p>
          ) : (
            <ul role="listbox" aria-label="Search results">
              {rows.map((hit, index) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === cursor}
                    onMouseEnter={() => setCursor(index)}
                    onClick={() => choose(hit)}
                    className={`flex min-h-10 w-full items-center gap-3 px-3 text-left transition-colors ${index === cursor ? "bg-surface-2" : "hover:bg-surface-2"}`}
                  >
                    <span className="w-14 shrink-0 font-mono text-[10px] tracking-[0.14em] text-accent uppercase">{hit.kind}</span>
                    <span className="truncate text-sm text-fg">
                      <Marked text={hit.title} query={query} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="min-h-screen text-fg">
      {desktop ? <GlobeStage covered={false} /> : null}
      {desktop ? <div aria-hidden className="hud-vignette pointer-events-none fixed inset-0 z-[6]" /> : null}

      <header data-hud-zone="top" data-desk-topbar="" className="desk-bar fixed inset-x-0 top-0 z-40 border-b border-line">
        <div className="flex h-11 items-center gap-3 px-3 md:h-10">
          <button type="button" onClick={() => setView("ops")} className="flex shrink-0 items-center gap-2" aria-label={`${APP_NAME} home`}>
            <BrandLockup className="[&_span]:font-mono [&_span]:text-[13px] [&_span]:tracking-[0.12em] [&_span]:uppercase [&_svg]:size-5" />
            <span className="hidden font-mono text-[10px] tracking-[0.18em] text-accent uppercase xl:inline" data-theme-name={theme}>
              {/* 1.2.7: the lockup names the theme in use, so a theme switch is visible at a glance. */}
              {theme === "hud" ? "// God’s eye" : `// ${THEME_LABEL[theme]}`}
            </span>
          </button>
          <span className="hidden h-4 w-px bg-line md:block" aria-hidden />
          <TopCrumb desktop={desktop} immersive={immersive} hudBase={hudBase} view={view} onBase={() => setView(hudBase)} />
          <div className="mx-auto hidden w-full min-w-0 max-w-sm md:block md:shrink min-[1440px]:min-w-[10rem]">{renderSearch(0)}</div>
          {/* 1.2.6: below 1280 px the UTC clock and Feeds chip collapse (Feeds stays on the News page) so the cluster never clips. */}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <Telemetry label="UTC" value={utc} className="hidden xl:flex" />
            {clock.getTimezoneOffset() !== 0 ? <Telemetry label={zone} value={local} className="hidden xl:flex" /> : null}
            <button type="button" onClick={() => setView("news")} className="hud-chip hidden xl:inline-flex" title={feedChipTitle(feedErrors, prefs.sources)} data-feed-chip>
              <span className={`size-1.5 rounded-full ${feedTone}`} aria-hidden />
              Feeds <span className="hud-num text-fg">{okFeeds}/{enabledFeeds}</span>
            </button>
            <span className="hud-chip hidden xl:inline-flex" title={storyStatsTitle(deskStories.stats)} data-story-count={deskStories.ranked.length}>
              Stories <span className="hud-num text-fg">{deskStories.ranked.length}</span>
            </span>
            {focus ? (
              <span className="hud-chip text-accent">
                <Timer className="size-3.5" />
                <button type="button" className="hud-num text-fg" onClick={() => setView("day")}>
                  {focus.endsAt > now ? formatLeft(focus.endsAt - now) : "Done"}
                </button>
                <button type="button" className="text-muted hover:text-fg" onClick={stopFocus}>
                  Stop
                </button>
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => {
                // Operational: jump to Settings → AI model (glow). Otherwise the setup card.
                if (modelOn && !modelChecking) {
                  setModelHelp(false);
                  openTarget({ view: "settings", section: "model" });
                } else setModelHelp(!modelHelp);
              }}
              title={modelOn && aiActive ? `${providerLabel(aiActive.id)} · ${aiActive.model}${aiActive.source === "predicted" ? " (next request)" : ""}` : model.detail || "AI model status"}
              aria-pressed={modelHelp}
              data-model-chip={modelOn ? (aiActive?.id ?? "online") : modelChecking ? "checking" : "offline"}
              className="hud-chip"
            >
              <span className={`size-1.5 rounded-full ${modelOn ? "bg-up" : modelChecking ? "bg-accent hud-pulse" : "bg-warn"}`} aria-hidden />
              <span className="hidden sm:inline">Model</span>
              <span className={modelOn ? "text-up" : modelChecking ? "text-accent" : "text-warn"}>{modelOn ? (aiActive ? providerChip(aiActive.id) : "Online") : modelChecking ? "Check" : "Offline"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCaptureSeed("");
                setCaptureOpen(true);
              }}
              className="hud-chip"
            >
              <Plus className="size-3.5" />
              <span className="hidden sm:inline">Capture</span>
            </button>
            <span className="hidden md:inline-flex">
              <XChip />
            </span>
            <button
              type="button"
              aria-label={dark ? "Switch to light" : "Switch to dark"}
              onClick={() => setAppearance(dark ? "light" : "dark")}
              className="hud-chip w-7 justify-center px-0"
            >
              {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
            </button>
            <button
              type="button"
              aria-label="Settings"
              aria-current={view === "settings" ? "page" : undefined}
              onClick={() => setView("settings")}
              className="hud-chip w-7 justify-center px-0 md:hidden"
            >
              <Settings className="size-3.5" />
            </button>
          </div>
        </div>
        <div className="px-3 pb-2 md:hidden">{renderSearch(1)}</div>
      </header>

      {desktop ? (
        <nav aria-label="Desk" data-hud-zone="left" className="desk-bar fixed top-10 bottom-0 left-0 z-30 flex w-14 flex-col items-center border-r border-line py-2">
          <div className="flex flex-col items-center gap-0.5">
            {NAV.map((item) => (
              <RailLink key={item.id} item={item} current={view === item.id} onSelect={setView} />
            ))}
          </div>
          <div className="mt-auto">
            <RailLink item={{ id: "settings", label: "Settings", code: "CFG", icon: Settings }} current={view === "settings"} onSelect={setView} />
          </div>
        </nav>
      ) : null}

      <main className={desktop ? "relative z-10 pt-10 pl-14" : "relative z-10 px-3 pt-[6.25rem] pb-24"}>{children}</main>

      {!desktop ? (
        <nav className="desk-bar fixed inset-x-0 bottom-0 z-30 overflow-x-auto border-t border-line" aria-label="Desk">
          <div className="flex w-max min-w-full">
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={view === item.id ? "page" : undefined}
                onClick={() => setView(item.id)}
                className={`flex min-h-14 min-w-16 shrink-0 flex-col items-center justify-center gap-1 px-2 font-mono text-[10px] tracking-[0.1em] uppercase ${view === item.id ? "text-accent" : "text-muted"}`}
              >
                <item.icon className="size-4 shrink-0" />
                <span className="w-full truncate text-center">{item.label}</span>
              </button>
            ))}
          </div>
        </nav>
      ) : null}
      <CaptureModal
        open={captureOpen}
        seed={captureSeed}
        onClose={() => setCaptureOpen(false)}
        onSaved={() => setView("brain")}
      />
    </div>
  );
}

function TopCrumb({
  desktop,
  immersive,
  hudBase,
  view,
  onBase,
}: {
  desktop: boolean;
  immersive: boolean;
  hudBase: ViewId;
  view: ViewId;
  onBase: () => void;
}) {
  const showBase = desktop && !immersive;
  const baseLabel = VIEW_LABEL[hudBase];
  const viewLabel = VIEW_LABEL[view];
  const full = showBase ? `${baseLabel} ▸ ${viewLabel}` : viewLabel;
  return (
    <span
      data-top-crumb
      data-top-crumb-full={full}
      title={full}
      className="hidden shrink-0 font-mono text-[11px] tracking-[0.16em] text-muted uppercase md:inline"
    >
      {/* 1.2.10: at 1440 and wider the full crumb always fits; below 1440 only the last segment, never a mid-word ellipsis. The host is shrink-0 so the last segment stays whole; the search field gives up the space. */}
      <span className="hidden whitespace-nowrap min-[1440px]:inline" data-top-crumb-wide>
        {showBase ? (
          <>
            ▸{" "}
            <button type="button" className="hover:text-accent" onClick={onBase}>
              {baseLabel}
            </button>{" "}▸ <span className="text-fg">{viewLabel}</span>
          </>
        ) : (
          <>
            ▸ <span className="text-fg">{viewLabel}</span>
          </>
        )}
      </span>
      <span className="inline whitespace-nowrap min-[1440px]:hidden" data-top-crumb-narrow>
        ▸ <span className="text-fg">{viewLabel}</span>
      </span>
    </span>
  );
}

function Telemetry({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <span className={`items-baseline gap-1.5 px-1 font-mono text-[11px] ${className}`}>
      <span className="tracking-[0.14em] text-muted">{label}</span>
      <span className="text-fg tabular-nums">{value}</span>
    </span>
  );
}

function RailLink({
  item,
  current,
  onSelect,
}: {
  item: { id: ViewId; label: string; code: string; icon: typeof Search };
  current: boolean;
  onSelect: (id: ViewId) => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      aria-label={item.label}
      onClick={() => onSelect(item.id)}
      className={`group relative flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-[3px] transition-colors ${current ? "bg-[color-mix(in_srgb,var(--color-accent)_12%,transparent)] text-accent" : "text-muted hover:bg-surface-2 hover:text-fg"}`}
    >
      {current ? <span aria-hidden className="absolute top-2 bottom-2 -left-1.5 w-0.5 bg-accent shadow-[0_0_10px_var(--color-accent)]" /> : null}
      <Icon className="size-4" />
      <span className="font-mono text-[8.5px] leading-none tracking-[0.12em]">{item.code}</span>
      <span className="desk-solid pointer-events-none absolute top-1/2 left-full z-50 ml-2 hidden -translate-y-1/2 rounded-[2px] border border-line px-2 py-1 font-mono text-[11px] tracking-[0.1em] whitespace-nowrap text-fg uppercase group-hover:block">
        {item.label}
      </span>
    </button>
  );
}

function shortZone(date: Date): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZoneName: "shortGeneric" }).formatToParts(date).find((item) => item.type === "timeZoneName");
    return (part?.value ?? "LOCAL").replace(/^GMT(\+0)?$/, "UTC").toUpperCase();
  } catch {
    return "LOCAL";
  }
}

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function Marked({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const index = text.toLowerCase().indexOf(q.toLowerCase());
  if (!q || index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="bg-transparent text-accent">{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}
