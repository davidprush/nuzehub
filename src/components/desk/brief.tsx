import { useEffect, useMemo, useState } from "react";
import { cleanBrief } from "@/lib/desk/brief-clean";
import { composeBrief } from "@/lib/desk/brief-compose";
import { Braces, Brain, ChevronLeft, ChevronRight, Code, FileText, Type } from "lucide-react";
import { useBrain } from "@/lib/brain/store";
import { askTask } from "@/lib/desk/ai";
import { formatBriefStories, loadBriefArticles } from "@/lib/desk/brief-context";
import { Markdown, PlainArticle, markdownToHtml, markdownToPlain, splitKeptText } from "@/components/desk/markdown";
import { briefClusters, geopoliticalStories, matchNote, rankStories } from "@/lib/desk/rank";
import { defaultBriefSections } from "@/lib/desk/defaults";
import { formatHits, searchQueries, searchRequest, searchWeb, withSources, withoutSearchFence, type SearchHit } from "@/lib/desk/live-search";
import { PREFERENCE_ASPECTS, preferenceExport } from "@/lib/desk/preferences";
import { useDesk } from "@/lib/desk/store";
import { clock, dayKey, dueTone, greeting, isSameDay, isTaskDone, money, pct, relTime } from "@/lib/desk/time";
import type { PreferenceAspect, Quote, Story } from "@/lib/desk/types";
import { Button, Chip, Empty, IconButton, Panel } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { ShareButton } from "@/components/desk/share";
import { HudOptBox } from "@/components/hud/controls";
import { useNavLanding } from "@/components/hud/use-nav-landing";
import { fmtCoord, focusHazard, KIND_ICON, magLabel, SEVERITY_TONE } from "@/components/hud/hazard-ui";
import { hazardContext, type HazardEvent } from "@/lib/desk/hazard-sources";
import { allEvents, useHazards } from "@/lib/desk/hazard-store";

export function Brief({
  stories,
  quotes,
  newsStatus,
}: {
  stories: Story[];
  quotes: Quote[];
  newsStatus: "loading" | "ready" | "error";
}) {
  useNavLanding("brief", () => undefined);
  const prefs = useDesk((s) => s.prefs);
  const tasks = useDesk((s) => s.tasks);
  const events = useDesk((s) => s.events);
  const brief = useDesk((s) => s.brief);
  const setBrief = useDesk((s) => s.setBrief);
  const setView = useDesk((s) => s.setView);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const clippings = useDesk((s) => s.clippings) ?? [];
  const removeClipping = useDesk((s) => s.removeClipping);
  const quoteNotes = useDesk((s) => s.quoteNotes) ?? [];
  const newsVotes = useDesk((s) => s.newsVotes) ?? [];
  const addTimeline = useDesk((s) => s.addTimeline);
  const xAccount = useDesk((s) => s.xAccount);
  const removeQuoteNote = useDesk((s) => s.removeQuoteNote);
  const preferences = useDesk((s) => s.preferences) ?? [];
  const addPreference = useDesk((s) => s.addPreference);
  const removePreference = useDesk((s) => s.removePreference);
  const brainNotes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const removeNote = useBrain((s) => s.removeNote);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [skippedStories, setSkippedStories] = useState<string[]>([]);
  const [historyNote, setHistoryNote] = useState<string | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [aspect, setAspect] = useState<PreferenceAspect>("freshness");
  const [prefNote, setPrefNote] = useState("");
  const [prefSaved, setPrefSaved] = useState<string | null>(null);
  const [clipPage, setClipPage] = useState(0);
  const [openClips, setOpenClips] = useState<Record<string, boolean>>({});

  const ranked = rankStories(stories, prefs, "3", Date.now(), newsVotes).slice(0, 4);
  const geo = geopoliticalStories(rankStories(stories, prefs, "7", Date.now(), newsVotes)).slice(0, 4);
  const open = tasks.filter((task) => !isTaskDone(task));
  const todayEvents = events.filter((event) => isSameDay(event.start)).slice(0, 4);
  const liveQuotes = quotes.filter((quote) => !quote.error).slice(0, 4);
  const modelQuotes = quotes.filter((quote) => !quote.error).slice(0, 12);
  const selectedSourceIds = prefs.briefSourceIds ?? prefs.sources.filter((source) => source.enabled).map((source) => source.id);
  const selectedSources = prefs.sources.filter((source) => source.enabled && selectedSourceIds.includes(source.id));
  const candidateStories = stories.filter((story) => selectedSources.some((source) => source.url === story.feedUrl));
  const rankedForBrief = rankStories(
    candidateStories.filter((story) => !skippedStories.includes(story.id)),
    prefs,
    "7",
    Date.now(),
    newsVotes,
  ).slice(0, 40);
  const clusters = briefClusters(rankedForBrief, prefs, 8);
  const modelStories = clusters.map((cluster) => cluster.lead);

  function deskContext() {
    return [
      `Date: ${new Date().toDateString()}`,
      "Included sources:",
      selectedSources.map((source) => `- ${source.name}`).join("\n") || "- none",
      "Open tasks:",
      open.map((task) => `- ${task.title}`).join("\n") || "- none",
      "Calendar today:",
      todayEvents.map((event) => `- ${clock(event.start, event.allDay)} ${event.title}`).join("\n") || "- none",
      "Topics by weight:",
      [...prefs.topics]
        .sort((a, b) => b.weight - a.weight)
        .map((topic) => `- ${topic.name} (weight ${topic.weight})`)
        .join("\n") || "- none",
      "Quotes:",
      modelQuotes
        .map((quote) => `- ${quote.symbol}${quote.name ? ` ${quote.name}` : ""} ${quote.price} ${pct(quote.changePct)}`)
        .join("\n") || "- none",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function sourceName(feedUrl: string) {
    return prefs.sources.find((source) => source.url === feedUrl)?.name ?? "Source";
  }

  function toggleSource(id: string) {
    const next = selectedSourceIds.includes(id)
      ? selectedSourceIds.filter((item) => item !== id)
      : [...selectedSourceIds, id];
    patchPrefs({ briefSourceIds: next });
  }

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [pending]);

  function togglePin(title: string, url: string) {
    const pins = prefs.pins ?? [];
    patchPrefs({
      pins: pins.some((pin) => pin.url === url)
        ? pins.filter((pin) => pin.url !== url)
        : [{ id: `${Date.now()}`, title, url }, ...pins].slice(0, 24),
    });
  }

  async function pullSearch(queries: string[]): Promise<SearchHit[]> {
    if (prefs.liveSearch === false || queries.length === 0) return [];
    setSearchNote("Searching the live news index…");
    try {
      const result = await searchWeb({ data: { queries } });
      setSearchNote(
        result.hits.length
          ? `Live search added ${result.hits.length} linked ${result.hits.length === 1 ? "result" : "results"}.`
          : result.note,
      );
      return result.hits;
    } catch (error) {
      setSearchNote(error instanceof Error ? error.message : "Live search failed.");
      return [];
    }
  }

  async function writeBrief() {
    setPending(true);
    setError(null);
    setDraft("");
    setElapsed(0);
    const context = deskContext();
    setSearchNote("Reading the full stories…");
    let articles: Map<string, { text: string; note: string }>;
    try {
      articles = await loadBriefArticles(clusters, clippings);
    } catch {
      articles = new Map();
    }
    const covered = new Set(clusters.flatMap((cluster) => [cluster.lead.url, ...cluster.also.map((story) => story.url)]));
    const kept = clippings.filter((item) => !covered.has(item.url));
    const keptBlock = kept.length
      ? ["Stories kept from News that are not already grouped above. Use the article text when it is included.", ...kept.map((item) => `- ${item.title} (${item.source}).\n${item.text}`)].join("\n")
      : "";
    const quoteBlock = quoteNotes.length
      ? ["Recorded quotes (kept from Markets):", ...quoteNotes.map((item) => `- ${item.title}. ${item.text.replace(/\n/g, " ")} ${item.url}`)].join("\n")
      : "";
    const hits = await pullSearch(
      searchQueries({
        topics: prefs.topics,
        headlines: clusters.slice(0, 2).map((cluster) => cluster.lead.title),
        symbols: modelQuotes.slice(0, 2).map((quote) => quote.symbol),
      }),
    );
    const hz = useHazards.getState();
    const hazardBlock = hz.loadedAt ? `${hazardContext(allEvents(hz.results, "7d"))}\nMention a hazard only if it is significant (major quake, eruption, landfalling or major storm) or touches the reader's topics, holdings or places.` : "";
    let user = [context, formatBriefStories(clusters, articles), hazardBlock, keptBlock, quoteBlock].filter(Boolean).join("\n\n");
    if (hits.length) user += `\n\nLive search results. Keep each URL you use:\n${formatHits(hits)}`;
    const first = await askTask(prefs, "brief", user, { onDelta: setDraft });
    if (!first.ok) {
      setPending(false);
      setError(first.error);
      return;
    }
    const extraQueries = prefs.liveSearch === false ? [] : searchRequest(first.text);
    let text = withoutSearchFence(first.text);
    let allHits = hits;
    if (extraQueries.length) {
      const more = await pullSearch(extraQueries);
      allHits = [...hits, ...more.filter((hit) => !hits.some((item) => item.url === hit.url))];
      setDraft("");
      const second = await askTask(
        prefs,
        "brief",
        `${user}\n\nFurther live results:\n${formatHits(more) || "- none"}\n\nWrite the tagged lines now. Do not emit a search fence.`,
        { onDelta: setDraft },
      );
      if (!second.ok) {
        setPending(false);
        setError(second.error);
        return;
      }
      text = withoutSearchFence(second.text);
    }
    setPending(false);
    setDraft(null);
    // 1.2.7 item 5: strip any echoed instructions and restore sections and lists before saving.
    // 1.2.11 fix 1: the three sections are assembled from tagged lines; links come from the story list.
    setBrief(withSources(composeBrief(text, clusters), allHits));
  }

  function saveBrief(kind: "md" | "txt" | "html" | "json") {
    const stamp = new Date().toISOString().slice(0, 10);
    const payload =
      kind === "md"
        ? shown
        : kind === "txt"
          ? markdownToPlain(shown)
          : kind === "html"
            ? markdownToHtml(shown)
            : JSON.stringify(
                {
                  brief: shown,
                  at: brief?.at ?? null,
                  sources: selectedSources.map((source) => ({ name: source.name, url: source.url })),
                  stories: modelStories.map((story) => ({
                    title: story.title,
                    url: story.url,
                    source: sourceName(story.feedUrl),
                  })),
                },
                null,
                2,
              );
    const mime = kind === "html" ? "text/html" : kind === "json" ? "application/json" : "text/plain";
    const blob = new Blob([payload], { type: mime });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = `nuzehub-brief-${stamp}.${kind === "txt" ? "txt" : kind}`;
    link.click();
    URL.revokeObjectURL(href);
  }

  function saveToHistory() {
    const headlines = ranked.map((story) => ({
      title: story.title,
      url: story.url,
      source: story.sourceName,
      summary: story.summary.slice(0, 280),
      why: (newsVotes.find((item) => item.url === story.url)?.why || clippings.find((item) => item.url === story.url)?.text || "").trim(),
      publishedAt: story.publishedAt,
    }));
    const markets = liveQuotes.map((quote) => ({
      symbol: quote.symbol,
      name: quote.name?.trim() || quote.symbol,
      price: quote.price,
      changePct: quote.changePct,
      currency: quote.currency,
    }));
    if (!shown.trim() && headlines.length === 0 && markets.length === 0) return;
    addTimeline({ brief: shown.trim(), headlines, markets });
    setHistoryNote(new Date().toISOString());
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (draft !== null ? composeBrief(draft, clusters) : cleanBrief(brief?.text ?? "")), [draft, brief]);
  const savedBrief = brainNotes.find((item) => item.sourceTag === "brief" && item.body.trim() === shown.trim());

  function saveToBrain() {
    const text = shown.trim();
    if (!text) return;
    if (savedBrief) {
      removeNote(savedBrief.id);
      return;
    }
    const when = brief?.at ? new Date(brief.at) : new Date();
    void capture({
      title: `Brief · ${when.toLocaleDateString()}`,
      body: text,
      sourceKind: "markdown",
      sourceTag: "brief",
      para: "resources",
      tags: ["brief"],
    });
  }

  const name = prefs.displayName.trim();
  const today = dayKey();
  const dueToday = open.filter((task) => task.due === today).length;
  const overdue = open.filter((task) => dueTone(task.due) === "overdue").length;
  const rankedOpen = [...open].sort((a, b) => openRank(a) - openRank(b));
  const clipPages = Math.max(1, Math.ceil(clippings.length / 2));
  const clipIndex = Math.min(clipPage, clipPages - 1);
  const shownClips = clippings.slice(clipIndex * 2, clipIndex * 2 + 2);
  const pairRail = Boolean(prefs.widgets.day && prefs.widgets.markets);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">Private desk</p>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">
            {greeting()}
            {name ? `, ${name}` : ""}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {open.length} open
            {dueToday ? ` · ${dueToday} due today` : ""}
            {overdue ? ` · ${overdue} overdue` : ""}
            {todayEvents.length ? ` · ${todayEvents.length} on the calendar` : ""}
            {xAccount ? ` · @${xAccount.handle}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            tone="ghost"
            onClick={saveToHistory}
            disabled={!shown.trim() && ranked.length === 0 && liveQuotes.length === 0}
          >
            Save to history
          </Button>
          <ShareButton
            label="Share brief"
            disabled={!shown.trim()}
            getPayload={() => ({
              title: `Brief · ${new Date().toLocaleDateString()}`,
              text: shown.trim(),
            })}
          />
          <Button tone="ghost" onClick={() => setView("chat")}>
            Chat
          </Button>
          <Button tone="solid" onClick={() => void writeBrief()} disabled={pending}>
            {pending ? `Writing… ${elapsed}s` : "Write the brief"}
          </Button>
        </div>
      </div>
      {historyNote ? (
        <p className="text-sm text-muted">
          Saved {new Date(historyNote).toLocaleString()} — the brief, top headlines, and watchlist are on History.
          <button type="button" className="hud-btn hud-btn--link ml-2" onClick={() => setView("history")}>
            Open history
          </button>
        </p>
      ) : null}
      <SectionStack page="brief" fallback={defaultBriefSections(prefs.homeOrder)} reorder={false} className="items-start @min-[64rem]:grid-cols-2">
      <Section id="sources" label="Sources" className="@min-[64rem]:col-span-2">
      {prefs.showBriefSources !== true ? (
        <div className="flex justify-end">
          <Button tone="quiet" onClick={() => patchPrefs({ showBriefSources: true })}>
            Show sources
          </Button>
        </div>
      ) : (
      <Panel
        title="Sources in this brief"
        kicker="Only checked sources are sent to your model"
        action={
          <Button tone="quiet" onClick={() => patchPrefs({ showBriefSources: false })}>
            Hide
          </Button>
        }
      >
        <div className="flex flex-wrap gap-2">
          {prefs.sources.filter((source) => source.enabled).map((source) => {
            const on = selectedSourceIds.includes(source.id);
            return (
              <button
                key={source.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggleSource(source.id)}
                className="hud-opt"
              >
                <HudOptBox checked={on} />
                <span className="hud-opt-label">{source.name}</span>
              </button>
            );
          })}
        </div>
        {candidateStories.length > 0 ? (
          <ul className="mt-3 grid gap-1">
            {candidateStories.slice(0, 12).map((story) => {
              const on = !skippedStories.includes(story.id);
              return (
                <li key={story.id}>
                  <label className="flex min-h-8 items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="hud-checkbox mt-1"
                      checked={on}
                      onChange={() =>
                        setSkippedStories((current) =>
                          current.includes(story.id) ? current.filter((id) => id !== story.id) : [...current, story.id],
                        )
                      }
                    />
                    <span>
                      {story.title}
                      <span className="text-muted"> · {sourceName(story.feedUrl)}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">No loaded stories from the sources you included.</p>
        )}
      </Panel>
      )}
      {searchNote ? <p className="text-sm text-muted">{searchNote}</p> : null}
      {error ? <p className="text-sm text-down">{error}</p> : null}
      </Section>
      {(prefs.pins ?? []).length > 0 ? (
        <Section id="pinned" label="Pinned" className="@min-[64rem]:col-span-2">
        <Panel title="Pinned" kicker="Kept on this device">
          <ul className="grid gap-2">
            {prefs.pins.map((pin) => (
              <li key={pin.id} className="flex items-start justify-between gap-3">
                <a href={pin.url} target="_blank" rel="noreferrer" className="text-sm text-fg">
                  {pin.title}
                </a>
                <button type="button" className="hud-btn hud-btn--quiet hud-btn--sm" onClick={() => togglePin(pin.title, pin.url)}>
                  Unpin
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        </Section>
      ) : null}
      {clippings.length > 0 ? (
        <Section id="news-clips" label="From News" className="@min-[64rem]:col-span-2">
        <Panel title="From News" kicker="Included the next time you write the brief">
          <ul className="grid gap-3">
            {shownClips.map((item) => {
              const clip = splitKeptText(item.text);
              const open = Boolean(openClips[item.url]);
              const preview = clip.plain.replace(/\s+/g, " ").trim();
              return (
              <li key={item.url} className="border-b border-line pb-3 last:border-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <a href={item.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-fg">
                    {item.title}
                  </a>
                  <button type="button" className="hud-btn hud-btn--quiet hud-btn--sm" onClick={() => removeClipping(item.url)}>
                    Remove
                  </button>
                </div>
                {clip.plain ? (
                  <>
                    {clip.lead ? (
                      <div className="mt-1 text-muted">
                        <Markdown text={clip.lead} />
                      </div>
                    ) : open ? null : (
                      <p className="mt-1 text-sm text-muted">{preview.length > 360 ? `${preview.slice(0, 360).trim()}…` : preview}</p>
                    )}
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenClips((current) => ({ ...current, [item.url]: !current[item.url] }))}
                      className="hud-btn hud-btn--link mt-1"
                    >
                      {open ? "Hide article" : "Show article"}
                    </button>
                    {open ? (
                      <div className="mt-2 text-muted">
                        <PlainArticle text={clip.plain} />
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="mt-1 text-muted">
                    <Markdown text={clip.lead} />
                  </div>
                )}
              </li>
              );
            })}
          </ul>
          <div className="mt-3 flex items-center justify-end gap-2">
            <p className="text-xs text-muted">
              {clipIndex * 2 + 1}–{Math.min(clippings.length, clipIndex * 2 + 2)} of {clippings.length}
            </p>
            <IconButton label="Previous articles" disabled={clipIndex === 0} onClick={() => setClipPage(clipIndex - 1)}>
              <ChevronLeft className="size-4" />
            </IconButton>
            <IconButton label="Next articles" disabled={clipIndex >= clipPages - 1} onClick={() => setClipPage(clipIndex + 1)}>
              <ChevronRight className="size-4" />
            </IconButton>
          </div>
        </Panel>
        </Section>
      ) : null}
      {quoteNotes.length > 0 ? (
        <Section id="market-clips" label="From markets" className="@min-[64rem]:col-span-2">
        <Panel title="From markets" kicker="Included the next time you write the brief">
          <ul className="grid gap-3">
            {quoteNotes.map((item) => (
              <li key={item.url} className="border-b border-line pb-3 last:border-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <a href={item.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-fg">
                    {item.title}
                  </a>
                  <button type="button" className="hud-btn hud-btn--quiet hud-btn--sm" onClick={() => removeQuoteNote(item.url)}>
                    Remove
                  </button>
                </div>
                <div className="mt-1 text-muted"><Markdown text={item.text} /></div>
              </li>
            ))}
          </ul>
        </Panel>
        </Section>
      ) : null}
      {prefs.widgets.geo ? (
        <Section id="geo" label="Geopolitics" className="@min-[64rem]:col-span-2">
        <GeoPanel geo={geo} newsStatus={newsStatus} storyCount={stories.length} pins={prefs.pins ?? []} onPin={togglePin} />
        </Section>
      ) : null}
      <Section id="hazards" label="Natural hazards" className="@min-[64rem]:col-span-2">
        <HazardsBriefPanel />
      </Section>
      <Section id="model" label="From your model" className="@min-[64rem]:col-span-2">
      <div data-nav-target="brief:model" className="rounded-[2px]">
      {draft !== null || brief ? (
        <Panel
          title="From your model"
          kicker={pending ? "Streaming" : brief ? new Date(brief.at).toLocaleString() : "Draft"}
          action={
            <div className="flex items-center gap-1">
              <IconButton label="Download Markdown" disabled={!shown} onClick={() => saveBrief("md")}>
                <FileText className="size-4" />
              </IconButton>
              <IconButton label="Download text" disabled={!shown} onClick={() => saveBrief("txt")}>
                <Type className="size-4" />
              </IconButton>
              <IconButton label="Download HTML" disabled={!shown} onClick={() => saveBrief("html")}>
                <Code className="size-4" />
              </IconButton>
              <IconButton label="Download JSON" disabled={!shown} onClick={() => saveBrief("json")}>
                <Braces className="size-4" />
              </IconButton>
              <IconButton label={savedBrief ? "In brain" : "Save to brain"} pressed={Boolean(savedBrief)} disabled={!shown} onClick={saveToBrain}>
                <Brain className={`size-4 ${savedBrief ? "fill-current" : ""}`} />
              </IconButton>
            </div>
          }
        >
          {shown ? <Markdown text={shown} /> : <p className="text-sm text-muted">Waiting for the first token…</p>}
          {shown && !pending ? (
            <PreferenceNote
              output={shown}
              saved={prefSaved}
              note={prefNote}
              aspect={aspect}
              examples={preferences.filter((item) => item.task === "brief")}
              onAspect={setAspect}
              onNote={setPrefNote}
              onSave={(verdict) => {
                addPreference({
                  task: "brief",
                  aspect,
                  verdict,
                  note: prefNote,
                  prompt: "Write the in-depth desk brief from the current stories, quotes, and live search results. Cite every source with a markdown link.",
                  output: shown,
                });
                setPrefNote("");
                setPrefSaved(verdict === "up" ? "Saved as a preferred use of current data." : "Saved as a correction about current data.");
              }}
              onRemove={removePreference}
            />
          ) : null}
        </Panel>
      ) : (
        <Panel title="From your model" kicker="Not written yet">
          <p className="max-w-xl text-sm text-muted">
            The brief is written only by the model at the address in settings. Until then, the desk still ranks
            feeds on this device and keeps the day here.
          </p>
        </Panel>
      )}
      </div>
      </Section>
      {prefs.widgets.news ? (
        <Section id="feeds" label="In the feeds" className="@min-[64rem]:col-span-2">
            <Panel
              title="In the feeds"
              kicker="Ranked on this device"
              action={
                <Button tone="quiet" onClick={() => setView("news")}>
                  All news
                </Button>
              }
            >
              {newsStatus === "loading" && stories.length === 0 ? (
                <Empty>Gathering the feeds you selected…</Empty>
              ) : ranked.length === 0 ? (
                <Empty>Nothing matched this window. Check sources in settings.</Empty>
              ) : (
                <ul className="grid gap-3">
                  {ranked.map((story) => (
                    <li key={story.id} className="border-t border-line pt-3 first:border-t-0 first:pt-0">
                      <a
                        href={story.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm font-medium text-fg"
                      >
                        {story.title}
                      </a>
                      <p className="mt-1 text-xs text-muted">
                        {story.sourceName}
                        {story.publishedAt ? ` · ${relTime(story.publishedAt)}` : ""}
                      </p>
                      <p className="mt-1 text-sm text-muted">{matchNote(story)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
        </Section>
        ) : null}
        {prefs.widgets.day ? (
          <Section id="day" label="Still open" className={pairRail ? "" : "@min-[64rem]:col-span-2"}>
            <Panel
              title="Still open"
              action={
                <Button tone="quiet" onClick={() => setView("day")}>
                  The day
                </Button>
              }
            >
              {todayEvents.length > 0 ? (
                <ul className="mb-3 grid gap-1">
                  {todayEvents.map((event) => (
                    <li key={event.id} className="text-sm text-fg">
                      <span className="text-muted">{clock(event.start, event.allDay)} · </span>
                      {event.title}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-3 text-sm text-muted">No calendar events today.</p>
              )}
              {open.length === 0 ? (
                <Empty>The list is clear.</Empty>
              ) : (
                <ul className="grid gap-1">
                  {rankedOpen.slice(0, 6).map((task) => {
                    const tone = dueTone(task.due);
                    const mark = tone === "overdue" ? "Overdue" : tone === "today" ? "Due today" : task.priority === "high" ? "High" : "";
                    return (
                      <li key={task.id} className="text-sm text-fg">
                        {task.title}
                        {mark ? <span className={tone === "overdue" ? " text-down" : " text-muted"}> · {mark}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </Section>
          ) : null}
          {prefs.widgets.markets ? (
            <Section id="watchlist" label="Watchlist" className={pairRail ? "" : "@min-[64rem]:col-span-2"}>
            <Panel
              title="Watchlist"
              action={
                <Button tone="quiet" onClick={() => setView("markets")}>
                  Charts
                </Button>
              }
            >
              {liveQuotes.length === 0 ? (
                <Empty>Prices load from the public quote feed.</Empty>
              ) : (
                <ul className="grid gap-2">
                  {liveQuotes.map((quote) => (
                    <li key={quote.symbol} className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium">{quote.symbol}</span>
                      <span className="text-muted">{money(quote.price, quote.currency)}</span>
                      <span className={quote.changePct >= 0 ? "text-up" : "text-down"}>{pct(quote.changePct)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            </Section>
          ) : null}
      </SectionStack>
    </div>
  );
}

function PreferenceNote({
  output,
  saved,
  note,
  aspect,
  examples,
  onAspect,
  onNote,
  onSave,
  onRemove,
}: {
  output: string;
  saved: string | null;
  note: string;
  aspect: PreferenceAspect;
  examples: { id: string; at: string; verdict: "up" | "down"; aspect: PreferenceAspect; note: string; output: string; prompt: string; task: "brief" | "briefChat" }[];
  onAspect: (aspect: PreferenceAspect) => void;
  onNote: (note: string) => void;
  onSave: (verdict: "up" | "down") => void;
  onRemove: (id: string) => void;
}) {
  function download() {
    const body = preferenceExport(examples);
    if (!body) return;
    const blob = new Blob([body], { type: "application/jsonl" });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = `nuzehub-preferences-${new Date().toISOString().slice(0, 10)}.jsonl`;
    link.click();
    URL.revokeObjectURL(href);
  }

  return (
    <div className="mt-4 grid gap-3 border-t border-line pt-3">
      <div>
        <p className="text-xs font-medium tracking-widest text-muted uppercase">Preference learning</p>
        <p className="mt-1 text-sm text-muted">
          Mark how this brief used current data. The note steers the next brief. The saved pair stays on this machine and exports as LoRA examples (the ones you kept) or RLHF pairs (a kept answer against a rejected one). Nothing is uploaded.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {PREFERENCE_ASPECTS.map((item) => (
          <Chip key={item.id} active={aspect === item.id} onClick={() => onAspect(item.id)}>
            {item.label}
          </Chip>
        ))}
      </div>
      <textarea
        value={note}
        onChange={(event) => onNote(event.target.value)}
        placeholder="What should the model do differently with fresh stories, links, topic weights, or market connections?"
        className="hud-input hud-input--area min-h-20 w-full"
      />
      <div className="flex flex-wrap gap-2">
        <Button tone="solid" onClick={() => onSave("up")} disabled={!output.trim()}>
          Used current data well
        </Button>
        <Button tone="ghost" onClick={() => onSave("down")} disabled={!output.trim()}>
          Missed or misused current data
        </Button>
        <Button tone="quiet" onClick={download} disabled={examples.length === 0}>
          Export for LoRA / RLHF
        </Button>
      </div>
      {saved ? <p className="text-sm text-muted">{saved}</p> : null}
      {examples.length > 0 ? (
        <ul className="grid gap-2">
          {examples.slice(0, 6).map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 text-sm">
              <span className="text-muted">
                {item.verdict === "up" ? "Keep" : "Change"} · {item.aspect}
                {item.note.trim() ? ` · ${item.note.trim()}` : ""}
              </span>
              <button type="button" className="hud-btn hud-btn--quiet hud-btn--sm shrink-0" onClick={() => onRemove(item.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function openRank(task: { due?: string | null; priority?: string }): number {
  const tone = dueTone(task.due);
  const dueScore = tone === "overdue" ? 0 : tone === "today" ? 1 : 3;
  const pri = task.priority === "high" ? 0 : task.priority === "normal" ? 1 : 2;
  return dueScore * 10 + pri;
}

function GeoPanel({
  geo,
  newsStatus,
  storyCount,
  pins,
  onPin,
}: {
  geo: { id: string; sourceName: string; publishedAt: string | null; title: string; url: string }[];
  newsStatus: "loading" | "ready" | "error";
  storyCount: number;
  pins: { url: string }[];
  onPin: (title: string, url: string) => void;
}) {
  return (
    <Panel title="Geopolitics" kicker="World developments">
      {newsStatus === "loading" && storyCount === 0 ? (
        <Empty>Watching world feeds…</Empty>
      ) : geo.length === 0 ? (
        <Empty>No geopolitical items in the last week of your feeds.</Empty>
      ) : (
        <ul className="grid gap-3 @min-[40rem]:grid-cols-2">
          {geo.map((story) => (
            <li key={story.id} className="hud-card p-2.5">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs text-accent">
                  {story.sourceName}
                  {story.publishedAt ? ` · ${relTime(story.publishedAt)}` : ""}
                </p>
                <button type="button" className="hud-btn hud-btn--quiet hud-btn--sm" onClick={() => onPin(story.title, story.url)}>
                  {pins.some((pin) => pin.url === story.url) ? "Unpin" : "Pin"}
                </button>
              </div>
              <a href={story.url} target="_blank" rel="noreferrer" className="mt-1 block text-[13px] leading-snug text-fg hover:text-accent">
                {story.title}
              </a>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Brief → Natural hazards: the significant items from the GEO feeds; each row opens GEO focused on it. */
function HazardsBriefPanel() {
  const results = useHazards((s) => s.results);
  const status = useHazards((s) => s.status);
  const loadedAt = useHazards((s) => s.loadedAt);
  const setView = useDesk((s) => s.setView);
  const now = Date.now();
  const events = allEvents(results, "7d", now);
  const quakes = events.filter((e) => e.kind === "quake" && (e.magnitude ?? 0) >= 5 && now - e.time < 2 * 86_400_000).sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0)).slice(0, 5);
  const volcanoes = events.filter((e) => e.kind === "volcano" && e.severity >= 2).slice(0, 5);
  const storms = events.filter((e) => e.kind === "storm" && e.ongoing).sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0)).slice(0, 5);
  const open = (event: HazardEvent) => {
    setView("geo");
    focusHazard(event);
  };
  const group = (label: string, list: HazardEvent[], none: string) => (
    <div>
      <p className="hud-label mb-1 !text-[9.5px]">{label}</p>
      {list.length === 0 ? (
        <p className="text-sm text-muted">{none}</p>
      ) : (
        <ul className="grid gap-1">
          {list.map((event) => {
            const Icon = KIND_ICON[event.kind];
            return (
              <li key={event.id}>
                <button type="button" data-hazard-id={event.id} className="grid w-full grid-cols-[1rem_3.6rem_1fr] items-baseline gap-2 text-left text-sm text-fg hover:text-accent" onClick={() => open(event)} title="Open on GEO">
                  <Icon className={`size-3 self-center ${SEVERITY_TONE[event.severity]}`} aria-hidden />
                  <span className={`hud-num text-xs ${SEVERITY_TONE[event.severity]}`}>{magLabel(event)}</span>
                  <span className="min-w-0 truncate @max-[30rem]:overflow-visible @max-[30rem]:text-clip @max-[30rem]:whitespace-normal">
                    {event.kind === "quake" ? event.place || event.title : event.title}
                    <span className="hud-num ml-2 text-[11px] text-muted">{fmtCoord(event.lat, event.lon)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
  return (
    <Panel
      title="Natural hazards"
      kicker={status === "loading" ? "Loading feeds…" : loadedAt ? `From GEO feeds · ${relTime(new Date(loadedAt).toISOString())} · also given to the model` : "Not loaded yet"}
      action={
        <button type="button" className="hud-btn" onClick={() => setView("geo")}>
          Open GEO
        </button>
      }
    >
      <div className="grid gap-3 @min-[48rem]:grid-cols-3" data-brief-hazards>
        {group("Earthquakes M5+ · 48 h", quakes, "None M5 or larger.")}
        {group("Volcanoes · orange / new activity", volcanoes, "None elevated.")}
        {group("Tropical cyclones · active", storms, "None active.")}
      </div>
    </Panel>
  );
}
