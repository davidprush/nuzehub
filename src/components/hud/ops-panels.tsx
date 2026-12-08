import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Bell, ExternalLink, Timer, X } from "lucide-react";
import { ageLabel, HudPanel, Spark, Stat } from "@/components/hud/panel";
import { openTarget } from "@/components/hud/use-nav-landing";
import { useClock } from "@/components/hud/use-desktop";
import { dayDockTasks } from "@/lib/desk/day-dock";
import { MARKET_TAPE } from "@/lib/desk/defaults";
import { countryById } from "@/lib/desk/gazetteer";
import { useGlobe } from "@/lib/desk/globe-store";
import { useDeskData, useMapData } from "@/lib/desk/map-data";
import { geopoliticalStories } from "@/lib/desk/rank";
import { briefExcerpt } from "@/lib/desk/brief-clean";
import { hazardSummary } from "@/lib/desk/hazard-summary";
import { useHazards } from "@/lib/desk/hazard-store";
import { useDeskStories } from "@/components/hud/use-ranked";
import { useWholeRows } from "@/components/hud/use-whole-rows";
import { useDesk } from "@/lib/desk/store";
import { liveNotices } from "@/lib/desk/notices";
import { clock, greeting, isSameDay, isTaskDone } from "@/lib/desk/time";
import type { Quote } from "@/lib/desk/types";
import { focusHazard, magLabel, SEVERITY_TONE, useVisibleHazards } from "@/components/hud/hazard-ui";

/** 1.2.7: the same ranked, de-duplicated list as the header Stories chip (use-ranked.ts). */
function useRanked() {
  return useDeskStories().ranked;
}

export function SitrepPanel({ className = "" }: { className?: string }) {
  const ranked = useRanked();
  const map = useMapData();
  const brief = useDesk((s) => s.brief);
  const tasks = useDesk((s) => s.tasks);
  const name = useDesk((s) => s.prefs.displayName);
  const setView = useDesk((s) => s.setView);
  const now = useClock(60_000);
  const geo = useMemo(() => geopoliticalStories(ranked).slice(0, 4), [ranked]);
  const breaking = map.locations.reduce((sum, item) => sum + (item.freshest !== null && item.freshest < 120 ? item.articles.length : 0), 0);
  const open = tasks.filter((task) => !isTaskDone(task)).length;
  // 1.2.7 item 5: a structured excerpt (section + list) instead of one flattened paragraph with inline dashes.
  const excerpt = useMemo(() => briefExcerpt(brief?.text ?? "", 3), [brief?.text]);
  const briefText = excerpt.items.length || excerpt.lead ? "y" : "";
  // 1.2.10: keep World Developments cards whole inside the panel (no half-cut last row).
  const worldRows = useWholeRows(geo, "[data-world-dev-item]");
  const greet = name ? `${greeting(new Date(now))}, ${name}.` : `${greeting(new Date(now))}.`;
  return (
    <HudPanel
      label="SITREP"
      meta={new Date(now).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}
      className={className}
      bodyRef={worldRows}
      bodyClassName="hud-scroll overflow-y-auto p-3"
      action={
        <button type="button" className="hud-chip" onClick={() => setView("brief")}>
          Brief <ArrowUpRight className="size-3" />
        </button>
      }
    >
      <p className="line-clamp-2 min-w-0 break-words text-[15px] font-semibold text-fg" data-desk-name={name || undefined} title={greet}>
        {greet}
      </p>
      <div className="mt-2.5 grid grid-cols-4 gap-1.5">
        <Stat label="Stories" value={ranked.length} />
        <Stat label="Geo" value={map.ranked.length} />
        <Stat label="< 2h" value={breaking} tone={breaking ? "text-warn" : ""} />
        <Stat label="Tasks" value={open} />
      </div>
      <HazardLine />
      {briefText ? (
        <button
          type="button"
          data-deeplink="brief"
          title="Open the brief from your model"
          className="group/brief mt-3 block w-full rounded-[2px] text-left outline-offset-2 hover:bg-surface-2/60"
          onClick={() => openTarget({ view: "brief", section: "model" })}
        >
          <span className="hud-label mb-1 flex items-center gap-1 !text-[9.5px]">
            Last brief · {ageLabel(brief?.at ?? null)} ago <ArrowUpRight className="size-3 opacity-60 group-hover/brief:opacity-100" />
          </span>
          {excerpt.heading ? <span className="mb-0.5 block text-[11px] font-semibold tracking-[0.06em] text-accent uppercase">{excerpt.heading}</span> : null}
          {excerpt.items.length ? (
            <ul data-brief-excerpt="list" className="grid list-disc gap-0.5 pl-4 text-[13px] leading-snug text-fg/90 marker:text-accent group-hover/brief:text-fg">
              {excerpt.items.map((item, index) => (
                <li key={index} className="line-clamp-2">
                  {item}
                </li>
              ))}
            </ul>
          ) : (
            <span data-brief-excerpt="prose" className="line-clamp-5 block text-[13px] leading-relaxed text-fg/90 group-hover/brief:text-fg">{excerpt.lead}</span>
          )}
        </button>
      ) : null}
      <p className="hud-label mt-3 mb-1 !text-[9.5px]">World developments</p>
      {geo.length === 0 ? (
        <p className="text-sm text-muted">No geopolitical items in the last week of your feeds yet.</p>
      ) : (
        <ol data-world-dev className="grid min-w-0 gap-1.5">
          {geo.map((story, index) => {
            const countryId = map.countryForUrl.get(story.url);
            const country = countryById(countryId);
            const source = `${country ? `${country.iso2} · ` : ""}${story.sourceName}`;
            return (
              <li key={story.id} data-world-dev-item className="grid min-w-0 grid-cols-[1.25rem_minmax(0,1fr)] gap-1">
                <span className="hud-num pt-0.5 text-[11px] text-accent">{String(index + 1).padStart(2, "0")}</span>
                <button
                  type="button"
                  data-deeplink="news"
                  title={story.title}
                  className="min-w-0 overflow-hidden text-left text-[13px] leading-snug text-fg hover:text-accent"
                  onClick={() => openTarget({ view: "news", storyId: story.id, url: story.url, title: story.title })}
                >
                  <span className="line-clamp-2 break-words">{story.title}</span>
                  {source ? <span className="hud-num mt-0.5 block truncate text-[10.5px] text-muted">{source}</span> : null}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {!briefText ? (
        <button type="button" data-deeplink="brief" className="hud-chip mt-3 !text-accent" onClick={() => openTarget({ view: "brief", section: "model" })}>
          Write the brief on your model <ArrowUpRight className="size-3" />
        </button>
      ) : null}
    </HudPanel>
  );
}

export function IntelFeed({ className = "" }: { className?: string }) {
  const ranked = useRanked();
  const map = useMapData();
  const selected = useGlobe((s) => s.selected);
  const select = useGlobe((s) => s.select);
  const setHoverCountry = useGlobe((s) => s.setHoverCountry);
  const setView = useDesk((s) => s.setView);
  const { feedStatus } = useDeskData();
  const filterId = selected?.type === "country" ? selected.id : null;
  const filterCountry = countryById(filterId);
  const extraBy = useMemo(() => {
    const index = new Map<string, Set<string>>();
    for (const extra of map.extras) {
      const set = index.get(extra.countryId) ?? new Set<string>();
      set.add(extra.url);
      index.set(extra.countryId, set);
    }
    return index;
  }, [map.extras]);
  const rows = useMemo(() => {
    const list = filterId ? ranked.filter((story) => map.countryForUrl.get(story.url) === filterId || extraBy.get(filterId)?.has(story.url)) : ranked;
    return list.slice(0, 60);
  }, [ranked, filterId, map.countryForUrl, extraBy]);
  const activeUrl = selected?.type === "article" ? selected.url : null;
  // 1.2.7 item 6: whole rows only at the panel bottom.
  const wholeRows = useWholeRows(rows);

  return (
    <HudPanel
      label="Intel feed"
      bodyRef={wholeRows}
      meta={feedStatus === "loading" ? "syncing…" : `${rows.length}${filterId ? "" : ` of ${ranked.length}`}`}
      className={className}
      bodyClassName="hud-scroll hud-whole-rows overflow-y-auto"
      action={
        filterCountry ? (
          <button type="button" className="hud-chip !text-accent" onClick={() => select(null)} title="Clear country filter">
            {filterCountry.iso2} <X className="size-3" />
          </button>
        ) : (
          <button type="button" className="hud-chip" onClick={() => setView("news")}>
            All <ArrowUpRight className="size-3" />
          </button>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="p-3 text-sm text-muted">{feedStatus === "loading" ? "Pulling your feeds…" : filterCountry ? `Nothing ranked for ${filterCountry.name} this week.` : "No stories yet."}</p>
      ) : (
        <ul onMouseLeave={() => setHoverCountry(null)}>
          {rows.map((story) => {
            const countryId = map.countryForUrl.get(story.url);
            const country = countryById(countryId);
            const placed = Boolean(country) && map.displayed.some((item) => item.url === story.url);
            const age = ageLabel(story.publishedAt);
            const fresh = story.publishedAt ? Date.now() - Date.parse(story.publishedAt) < 2 * 3600_000 : false;
            return (
              <li key={story.id} className={`group relative border-b border-line/60 ${activeUrl === story.url ? "bg-[color-mix(in_srgb,var(--color-accent)_9%,transparent)]" : ""}`}>
                <button
                  type="button"
                  data-intel-row={placed ? "" : undefined}
                  onMouseEnter={() => setHoverCountry(countryId ?? null)}
                  onFocus={() => setHoverCountry(countryId ?? null)}
                  data-deeplink="news"
                  title="Open on News"
                  onClick={() => openTarget({ view: "news", storyId: story.id, url: story.url, title: story.title })}
                  className={`block w-full px-3 py-2 text-left transition-colors hover:bg-surface-2 ${country ? "pr-12" : "pr-8"}`}
                >
                  <span className="hud-num flex items-center gap-1.5 text-[10.5px] text-muted">
                    {fresh ? <span className="size-1.5 rounded-full bg-warn hud-pulse" aria-label="Under two hours old" /> : null}
                    <span className="truncate">{story.sourceName}</span>
                    {age ? <span>· {age}</span> : null}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-fg group-hover:text-accent">{story.title}</span>
                </button>
                {country ? (
                  <button
                    type="button"
                    data-country-tag={country.id}
                    title={placed ? `Show ${country.name} on the globe and filter Intel` : `Filter Intel to ${country.name}`}
                    aria-label={`Filter to ${country.name}`}
                    onClick={() => select({ type: "country", id: country.id }, { lat: country.lat, lng: country.lon, altitude: 1.55 })}
                    className="hud-num absolute top-1.5 right-1.5 rounded-[2px] border border-line px-1 text-[10.5px] text-accent hover:border-accent hover:bg-[color-mix(in_srgb,var(--color-accent)_12%,transparent)]"
                  >
                    {country.iso2}
                  </button>
                ) : null}
                <a
                  href={story.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${story.title}`}
                  className="absolute right-1.5 bottom-2 inline-flex size-6 items-center justify-center text-muted opacity-0 group-hover:opacity-100 hover:text-accent focus:opacity-100"
                >
                  <ExternalLink className="size-3" />
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </HudPanel>
  );
}

function priceText(quote: Quote): string {
  const digits = quote.price >= 1000 ? 0 : quote.price >= 10 ? 2 : 3;
  return quote.price.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function WatchPanel({ className = "" }: { className?: string }) {
  const { quotes } = useDeskData();
  const setView = useDesk((s) => s.setView);
  const live = quotes.filter((quote) => !quote.error);
  // 1.2.7 item 6: whole rows only at the panel bottom.
  const wholeRows = useWholeRows(live.length);
  return (
    <HudPanel
      label="Watchlist"
      bodyRef={wholeRows}
      meta={`${live.length} sym`}
      className={className}
      bodyClassName="hud-scroll hud-whole-rows overflow-y-auto"
      action={
        <button type="button" className="hud-chip" onClick={() => setView("markets")}>
          Charts <ArrowUpRight className="size-3" />
        </button>
      }
    >
      {live.length === 0 ? (
        <p className="p-3 text-sm text-muted">Loading quotes…</p>
      ) : (
        <ul>
          {live.map((quote) => {
            const up = quote.changePct >= 0;
            return (
              <li key={quote.symbol}>
                <button type="button" data-deeplink="markets" title={`Open ${quote.symbol} on Markets`} onClick={() => openTarget({ view: "markets", symbol: quote.symbol })} className="grid w-full grid-cols-[3.75rem_1fr_4.5rem_3.75rem] items-center gap-2 border-b border-line/60 px-3 py-1.5 text-left hover:bg-surface-2">
                  <span className="hud-num truncate text-[12px] font-semibold text-fg">{quote.symbol}</span>
                  <Spark points={quote.points.slice(-30)} up={up} className="h-5 w-full" />
                  <span className="hud-num text-right text-[12px] text-fg">{priceText(quote)}</span>
                  <span className={`hud-num text-right text-[11.5px] ${up ? "text-up" : "text-down"}`}>
                    {up ? "+" : ""}
                    {quote.changePct.toFixed(2)}%
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </HudPanel>
  );
}

/** 1.2.14: the Day dock is one slim row of three equal columns (Next event, Focus, Tasks), about half the 1.2.13
 * height, so it no longer pushes the globe's centre down. Dividers run the full height; the last column has no
 * right border. Tasks shows the first open task and "+N more" (dayDockTasks in day-dock.ts). */
export function DayDock({ className = "" }: { className?: string }) {
  const tasks = useDesk((s) => s.tasks);
  const events = useDesk((s) => s.events);
  const focus = useDesk((s) => s.focus);
  const startFocus = useDesk((s) => s.startFocus);
  const setView = useDesk((s) => s.setView);
  // 1.2.14: tick every second only while a focus timer runs (was every second always, a re-render per second).
  const now = useClock(focus ? 1000 : 30_000);
  const summary = dayDockTasks(tasks.map((task) => ({ title: task.title, done: isTaskDone(task) })));
  const upcoming = events
    .filter((event) => Date.parse(event.end ?? event.start) >= now - 3600_000 || isSameDay(event.start))
    .sort((a, b) => a.start.localeCompare(b.start));
  const next = upcoming[0];
  const left = focus ? Math.max(0, focus.endsAt - now) : 0;
  const total = 25 * 60_000;
  const when = next ? (isSameDay(next.start) ? clock(next.start, next.allDay) : new Date(next.start).toLocaleDateString([], { month: "short", day: "numeric" })) : "";
  return (
    <section data-day-dock="" className={`hud-panel hud-in pointer-events-auto grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1.4fr)] items-stretch ${className}`} aria-label="Day">
      <button type="button" onClick={() => setView("day")} data-day-col="event" className="flex min-w-0 flex-col justify-center px-2 py-1.5 text-left hover:bg-surface-2 xl:px-3">
        <p className="hud-label flex min-w-0 items-baseline gap-1.5 !text-[9.5px]">
          <span className="shrink-0">Next event</span>
          {next ? <span className="hud-num truncate text-accent normal-case tracking-normal">{when}</span> : null}
        </p>
        <p className="mt-0.5 truncate text-[12.5px] leading-tight text-fg" title={next?.title}>{next ? next.title : <span className="text-muted">No events</span>}</p>
      </button>
      <div data-day-col="focus" className="flex min-w-0 flex-col justify-center border-l border-line px-2 py-1.5 xl:px-3">
        <p className="hud-label flex items-center gap-1 !text-[9.5px]">
          <Timer className="size-3" /> Focus
        </p>
        {focus ? (
          <div className="mt-0.5 flex items-center gap-2">
            <span className="hud-num text-[13px] leading-tight text-accent">
              {Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}
            </span>
            <span className="h-1 min-w-0 flex-1 bg-line">
              <span className="block h-full bg-accent" style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
            </span>
          </div>
        ) : (
          <div className="mt-0.5 flex gap-1">
            <button type="button" className="hud-chip !min-h-5 !px-1 !py-0 !text-[10px] xl:!px-2 xl:!text-[10.5px]" onClick={() => startFocus(25)}>
              25m
            </button>
            <button type="button" className="hud-chip !min-h-5 !px-1 !py-0 !text-[10px] xl:!px-2 xl:!text-[10.5px]" onClick={() => startFocus(50)}>
              50m
            </button>
          </div>
        )}
      </div>
      <button type="button" onClick={() => setView("day")} data-day-col="tasks" className="flex min-w-0 flex-col justify-center overflow-hidden border-l border-line px-2 py-1.5 text-left hover:bg-surface-2 xl:px-3">
        {/* 1.2.14: "+N more" rides on the label row, so the first task keeps the whole column width even at 1024 wide; the
            progress bar only fills what is left (min-w-0, it shrinks to nothing) and never pushes past the panel edge. */}
        <p className="hud-label flex min-w-0 items-center gap-1 !text-[9.5px] max-xl:!tracking-[0.06em] xl:gap-1.5">
          <span className="shrink-0 whitespace-nowrap">
            Tasks <span className="hud-num text-fg">{summary.done}/{summary.total}</span>
          </span>
          {summary.more > 0 ? <span data-day-more="" className="hud-num shrink-0 whitespace-nowrap normal-case tracking-normal text-accent">+{summary.more} more</span> : null}
          <span className="h-1 min-w-0 flex-1 overflow-hidden bg-line">
            <span className="block h-full bg-accent" style={{ width: `${summary.total ? (summary.done / summary.total) * 100 : 0}%` }} />
          </span>
        </p>
        <p className="mt-0.5 truncate text-[12.5px] leading-tight text-fg" title={summary.titles.join("\n")}>
          {summary.first ?? <span className="text-muted">All clear</span>}
        </p>
      </button>
    </section>
  );
}

export function AlertsTicker({ className = "" }: { className?: string }) {
  const rawNotices = useDesk((s) => s.automationNotices);
  const clearedAt = useDesk((s) => s.automationNoticesClearedAt);
  const notices = useMemo(() => liveNotices(rawNotices, clearedAt), [rawNotices, clearedAt]);
  const setView = useDesk((s) => s.setView);
  const map = useMapData();
  const { stories } = useDeskData();
  const items = useMemo(() => {
    const list = notices.slice(0, 8).map((notice) => ({ id: notice.id, at: notice.at, tag: notice.title, text: notice.body }));
    if (list.length) return list;
    return stories
      .filter((story) => story.publishedAt && Date.now() - Date.parse(story.publishedAt) < 2 * 3600_000)
      .slice(0, 6)
      .map((story) => ({ id: story.id, at: story.publishedAt ?? "", tag: countryById(map.countryForUrl.get(story.url))?.name ?? "Breaking", text: story.title }));
  }, [notices, stories, map.countryForUrl]);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (items.length < 2) return;
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % items.length), 7000);
    return () => window.clearInterval(timer);
  }, [items.length]);
  const item = items[index % Math.max(items.length, 1)];
  return (
    <button
      type="button"
      onClick={() => setView("automate")}
      className={`hud-panel pointer-events-auto flex h-8 items-center gap-2 overflow-hidden px-2.5 text-left ${className}`}
      aria-label="Alerts"
    >
      <Bell className={`size-3.5 shrink-0 ${item ? "text-warn" : "text-muted"}`} />
      <span className="hud-label shrink-0 !text-warn">Alerts</span>
      {item ? (
        <span key={item.id} className="hud-in flex min-w-0 items-baseline gap-2">
          <span className="hud-num shrink-0 text-[11px] text-muted">{item.at ? new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }) : ""}</span>
          <span className="hud-label shrink-0 !text-accent">{item.tag}</span>
          <span className="truncate text-[12.5px] text-fg">{item.text}</span>
        </span>
      ) : (
        <span className="truncate text-[12.5px] text-muted">Quiet. Rules on Automate post here.</span>
      )}
      {items.length > 1 ? <span className="hud-num ml-auto shrink-0 text-[10.5px] text-muted">{(index % items.length) + 1}/{items.length}</span> : null}
    </button>
  );
}

export function MarketTape({ className = "" }: { className?: string }) {
  const { tape, quotes } = useDeskData();
  const rows = useMemo(() => {
    const list: { key: string; label: string; quote: Quote }[] = [];
    MARKET_TAPE.forEach((item) => {
      const quote = tape.find((row) => row.symbol.toUpperCase() === item.symbol.toUpperCase());
      if (quote && !quote.error) list.push({ key: item.symbol, label: item.label, quote });
    });
    for (const quote of quotes) if (!quote.error && !list.some((row) => row.key === quote.symbol)) list.push({ key: quote.symbol, label: quote.symbol, quote });
    return list;
  }, [tape, quotes]);
  const strip = (copy: number) =>
    rows.map(({ key, label, quote }) => {
      const up = quote.change >= 0;
      return (
        <button key={`${copy}-${key}`} type="button" onClick={() => openTarget({ view: "markets", symbol: quote.symbol })} tabIndex={copy ? -1 : 0} className="flex shrink-0 items-baseline gap-2 border-r border-line/70 px-4 whitespace-nowrap hover:bg-surface-2">
          <span className="font-mono text-[10.5px] tracking-[0.12em] text-muted uppercase">{label}</span>
          <span className="hud-num text-[12px] text-fg">{priceText(quote)}</span>
          <span className={`hud-num text-[11.5px] ${up ? "text-up" : "text-down"}`}>
            {up ? "▲" : "▼"} {Math.abs(quote.changePct).toFixed(2)}%
          </span>
        </button>
      );
    });
  return (
    <div className={`desk-bar pointer-events-auto flex h-8 items-stretch overflow-hidden border-t border-line ${className}`} aria-label="Market tape">
      <span className="hud-label flex shrink-0 items-center border-r border-line bg-[color-mix(in_srgb,var(--color-accent)_10%,transparent)] px-3 !text-accent">Mkt</span>
      <div className="relative min-w-0 flex-1 overflow-hidden">
        {rows.length === 0 ? (
          <p className="hud-label flex h-full items-center px-4">Loading quotes…</p>
        ) : (
          <div className="hud-marquee flex h-full w-max items-stretch">
            {strip(0)}
            <div aria-hidden className="flex items-stretch">
              {strip(1)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** One-line hazard digest in SITREP: the most severe live item deep-links into GEO, focused on it. */
function HazardLine() {
  const events = useVisibleHazards();
  const hazardWindow = useHazards((s) => s.window);
  const setView = useDesk((s) => s.setView);
  const top = [...events].sort((a, b) => b.severity - a.severity || (b.magnitude ?? 0) - (a.magnitude ?? 0))[0];
  const storms = events.filter((e) => e.kind === "storm" && e.ongoing).length;
  const quakes = events.filter((e) => e.kind === "quake" && (e.magnitude ?? 0) >= 5).length;
  return (
    <button
      type="button"
      data-deeplink="geo"
      title="Open GEO hazards"
      className="group/hz mt-2 flex w-full flex-wrap items-start gap-x-2 gap-y-0.5 rounded-[2px] border border-line px-2 py-1 text-left hover:bg-surface-2/60"
      onClick={() => {
        setView("geo");
        if (top) focusHazard(top);
      }}
    >
      <span className="hud-label mt-px !text-[9.5px]">Hazards</span>
      <span className="hud-num min-w-0 flex-1 text-[11px] text-muted" data-hazard-window={hazardWindow} title={`GEO window: ${hazardWindow}`}>
        {hazardSummary(quakes, storms, hazardWindow)}
      </span>
      <ArrowUpRight className="mt-0.5 size-3 shrink-0 opacity-60 group-hover/hz:opacity-100" />
      {top ? (
        <span data-hazard-top className="basis-full text-[12px] break-words text-fg">
          <span className={`hud-num mr-1 ${SEVERITY_TONE[top.severity]}`}>{magLabel(top)}</span>
          {top.kind === "quake" ? top.place || top.title : top.title}
        </span>
      ) : (
        <span className="basis-full text-[12px] text-muted">loading…</span>
      )}
    </button>
  );
}
