import { feedErrorNames } from "@/lib/desk/feed-errors";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Brain, FileText, Lightbulb, Loader2, NotebookPen, RefreshCw, ThumbsDown, ThumbsUp } from "lucide-react";
import { downloadFile, makePdf } from "@/lib/brain/files";
import { useBrain } from "@/lib/brain/store";
import type { SourceKind } from "@/lib/brain/types";
import { askTask } from "@/lib/desk/ai";
import { matchNote, rankStories, type NewsWindow, type RankedStory } from "@/lib/desk/rank";
import { classifyLink, xHandleFromUrl } from "@/lib/desk/links";
import { toPlainText } from "@/lib/desk/parse-feed";
import { composeArticle } from "@/lib/desk/article-save";
import { fetchArticle } from "@/lib/desk/server-fns";
import { useDesk } from "@/lib/desk/store";
import { mentionsHandle } from "@/lib/desk/x";
import { relTime } from "@/lib/desk/time";
import type { FeedError, NewsPart, NewsView, NewsViewMode, Prefs, Story } from "@/lib/desk/types";
import { Markdown } from "@/components/desk/markdown";
import { Button, Chip, Empty, Panel } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { ShareButton } from "@/components/desk/share";
import { useNavLanding } from "@/components/hud/use-nav-landing";
import { revealFilters, type NewsFilters } from "@/lib/desk/nav-intent";

const WINDOWS: { id: NewsWindow; label: string }[] = [
  { id: "1", label: "24 hours" },
  { id: "3", label: "3 days" },
  { id: "7", label: "7 days" },
  { id: "all", label: "All loaded" },
];

const NEWS_PARTS: { id: NewsPart; label: string }[] = [
  { id: "source", label: "Source" },
  { id: "pin", label: "Pin" },
  { id: "score", label: "Score" },
  { id: "summary", label: "Summary" },
  { id: "match", label: "Match" },
  { id: "actions", label: "Actions" },
  { id: "why", label: "Why it matters" },
  { id: "mention", label: "X mention" },
];

const FULL_PARTS: Record<NewsPart, boolean> = {
  source: true,
  pin: true,
  score: true,
  summary: true,
  match: true,
  actions: true,
  why: true,
  mention: true,
};

const NEWS_PRESETS: Record<Exclude<NewsViewMode, "custom">, Record<NewsPart, boolean>> = {
  compact: {
    source: true,
    pin: false,
    score: true,
    summary: false,
    match: false,
    actions: true,
    why: false,
    mention: false,
  },
  standard: FULL_PARTS,
  detail: FULL_PARTS,
};

function newsViewOf(saved: NewsView | undefined): NewsView {
  const mode: NewsViewMode =
    saved?.mode === "compact" || saved?.mode === "standard" || saved?.mode === "detail" || saved?.mode === "custom" ? saved.mode : "standard";
  if (mode !== "custom") return { mode, parts: { ...NEWS_PRESETS[mode] } };
  const parts = { ...FULL_PARTS };
  for (const part of NEWS_PARTS) {
    if (typeof saved?.parts?.[part.id] === "boolean") parts[part.id] = saved.parts[part.id];
  }
  return { mode, parts };
}

function modeFor(parts: Record<NewsPart, boolean>, current: NewsViewMode): NewsViewMode {
  if (NEWS_PARTS.every((part) => NEWS_PRESETS.compact[part.id] === parts[part.id])) return "compact";
  if (NEWS_PARTS.every((part) => FULL_PARTS[part.id] === parts[part.id])) return current === "detail" ? "detail" : "standard";
  return "custom";
}

function cardLayout(view: NewsView): "compact" | "standard" | "detail" {
  if (view.mode !== "custom") return view.mode;
  if (!view.parts.summary && !view.parts.match && !view.parts.why) return "compact";
  return "standard";
}

async function loadArticle(url: string): Promise<{ text: string; note: string }> {
  try {
    const res = await fetchArticle({ data: { url } });
    return {
      text: res.text ?? "",
      note: res.access === "full" ? "" : res.note || "Full article not available. The link did not return a readable article.",
    };
  } catch (error) {
    return {
      text: "",
      note: error instanceof Error ? error.message : "Full article not available. The link could not be opened.",
    };
  }
}

function storySaveText(story: RankedStory, lead: string, article: { text: string; note: string }): string {
  const parts: string[] = [];
  const why = lead.trim();
  const body = article.text.trim();
  if (why) parts.push(why);
  if (body && body !== why) parts.push(`Article:\n${body}`);
  else if (!body) {
    const summary = toPlainText(story.summary);
    if (summary && summary !== why) parts.push(`Excerpt:\n${summary}`);
  }
  if (article.note.trim()) parts.push(article.note.trim());
  if (!parts.length) {
    const summary = toPlainText(story.summary);
    if (summary) parts.push(summary);
  }
  parts.push(story.url);
  return parts.join("\n\n");
}

function briefClipText(story: RankedStory, analysis: string, article: { text: string; note: string }): string {
  const parts: string[] = [];
  if (analysis.trim()) parts.push(analysis.trim());
  if (article.text.trim()) parts.push(`Article:\n${article.text.trim()}`);
  if (article.note.trim()) parts.push(article.note.trim());
  if (!article.text.trim()) {
    const summary = toPlainText(story.summary);
    if (summary) parts.push(`Excerpt:\n${summary}`);
  }
  parts.push(story.url);
  return parts.join("\n\n");
}

async function analyzeForBrief(prefs: Prefs, story: RankedStory, article: { text: string; note: string }, fallback: string): Promise<string> {
  const title = toPlainText(story.title);
  const articleText = article.text.trim();
  const user = articleText
    ? [`Title: ${title}`, `Source: ${story.sourceName}`, `URL: ${story.url}`, "", "Full article:", articleText.slice(0, 14000)].join("\n")
    : [`Title: ${title}`, `Source: ${story.sourceName}`, `URL: ${story.url}`, `Excerpt: ${toPlainText(story.summary) || "(none)"}`, "", article.note || "Full article not available."].join("\n");
  const result = await askTask(prefs, "newsNote", user, {
    extraSystem:
      "This story is being kept for the desk brief. When the user message includes the full article, base the analysis on that article rather than a feed excerpt. Write what happened and why it belongs in the brief. If the message says the article could not be read, say that and use only the excerpt. Do not invent quotes or sources.",
  });
  if (!result.ok) return fallback.trim();
  return result.text.trim() || fallback.trim();
}

function StoryIcon({
  label,
  pressed = false,
  disabled = false,
  tone = "accent",
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  tone?: "accent" | "down";
  onClick: () => void;
  children: ReactNode;
}) {
  const on = pressed && tone === "down" ? "!border-transparent !text-down" : "";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`hud-btn hud-btn--quiet hud-btn--icon hud-btn--sm ${on}`}
    >
      {children}
    </button>
  );
}

export function News({
  stories,
  errors,
  status,
  reload,
}: {
  stories: Story[];
  errors: FeedError[];
  status: "loading" | "ready" | "error";
  reload: () => void;
}) {
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const clippings = useDesk((s) => s.clippings) ?? [];
  const newsVotes = useDesk((s) => s.newsVotes) ?? [];
  const setNewsVote = useDesk((s) => s.setNewsVote);
  const addSavedLink = useDesk((s) => s.addSavedLink);
  const savedLinks = useDesk((s) => s.savedLinks) ?? [];
  const xAccount = useDesk((s) => s.xAccount);
  const setView = useDesk((s) => s.setView);
  const addClipping = useDesk((s) => s.addClipping);
  const removeClipping = useDesk((s) => s.removeClipping);
  const ideas = useDesk((s) => s.ideas);
  const addIdea = useDesk((s) => s.addIdea);
  const removeIdea = useDesk((s) => s.removeIdea);
  const toggleSaveIdea = useDesk((s) => s.toggleSaveIdea);
  const setIdeaBody = useDesk((s) => s.setIdeaBody);
  const brainNotes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const removeNote = useBrain((s) => s.removeNote);
  const updateNote = useBrain((s) => s.updateNote);
  const [window, setWindow] = useState<NewsWindow>("3");
  const [topic, setTopic] = useState<string | null>(null);
  const [xOnly, setXOnly] = useState(false);
  const [minScore, setMinScore] = useState(0);
  const [notes, setNotes] = useState<Record<string, { pending: boolean; text: string; error?: string }>>({});
  const [reading, setReading] = useState<Record<string, "read" | "ask">>({});
  const inflight = useRef(new Set<string>());
  const placed = useMemo(() => {
    const now = Date.now();
    const rows = rankStories(stories, prefs, window, now, useDesk.getState().newsVotes ?? []);
    const filtered = topic ? rows.filter((story) => story.hits.includes(topic)) : rows;
    return { now, ids: filtered.map((story) => story.id) };
  }, [stories, prefs, window, topic]);
  const ranked = useMemo(() => {
    const rows = rankStories(stories, prefs, window, placed.now, newsVotes);
    const filtered = topic ? rows.filter((story) => story.hits.includes(topic)) : rows;
    const byId = new Map(filtered.map((story) => [story.id, story]));
    const ordered: RankedStory[] = [];
    for (const id of placed.ids) {
      const row = byId.get(id);
      if (!row) continue;
      ordered.push(row);
      byId.delete(id);
    }
    for (const row of byId.values()) ordered.push(row);
    return ordered;
  }, [placed, stories, prefs, window, topic, newsVotes]);
  const shown = useMemo(() => {
    return ranked.filter((story) => {
      if (minScore > 0 && story.score < minScore) return false;
      if (!xOnly || !xAccount) return true;
      return classifyLink(story.url) === "x" || mentionsHandle(`${story.title} ${story.summary}`, xAccount.handle);
    });
  }, [ranked, xOnly, xAccount, minScore]);
  const [reveal, setReveal] = useState<{ storyId: string; url: string; title: string; changed: string[]; before: NewsFilters | null; missing: boolean } | null>(null);

  /** Would this story show on the page under these filters? Mirrors placed/ranked/shown above. */
  function visibleUnder(storyId: string, filters: NewsFilters): boolean {
    const row = rankStories(stories, prefs, filters.window as NewsWindow, placed.now, newsVotes).find((story) => story.id === storyId);
    if (!row) return false;
    if (filters.topic && !row.hits.includes(filters.topic)) return false;
    if (filters.minScore > 0 && row.score < filters.minScore) return false;
    if (filters.xOnly && xAccount) return classifyLink(row.url) === "x" || mentionsHandle(`${row.title} ${row.summary}`, xAccount.handle);
    return true;
  }

  function applyFilters(filters: NewsFilters) {
    setWindow(filters.window as NewsWindow);
    setTopic(filters.topic);
    setXOnly(filters.xOnly);
    setMinScore(filters.minScore);
  }

  useNavLanding("news", (intent) => {
    if (intent.view !== "news") return false;
    const story = (intent.storyId ? stories.find((item) => item.id === intent.storyId) : undefined) ?? stories.find((item) => item.url === intent.url);
    const title = toPlainText(story?.title ?? intent.title ?? "") || intent.url;
    const current: NewsFilters = { window, topic, xOnly, minScore };
    const result = story ? revealFilters(current, WINDOWS.map((item) => item.id), (filters) => visibleUnder(story.id, filters)) : null;
    if (!story || !result?.filters) {
      setReveal({ storyId: story?.id ?? "", url: intent.url, title, changed: [], before: null, missing: true });
      return { key: "news:notice" };
    }
    if (result.changed.length) applyFilters(result.filters);
    setReveal({ storyId: story.id, url: story.url, title, changed: result.changed, before: result.changed.length ? current : null, missing: false });
    return { key: `news:${story.id}` };
  });

  const scoreMax = Math.max(30, Math.ceil(ranked.reduce((max, story) => Math.max(max, story.score), 0)));
  const scoreHidden = minScore > 0 ? ranked.filter((story) => story.score < minScore).length : 0;
  const view = newsViewOf(prefs.newsView);
  const layout = cardLayout(view);
  const saveHosts = useRef<Record<string, HTMLDivElement | null>>({});

  function setNewsView(next: NewsView) {
    patchPrefs({ newsView: next });
  }

  async function ask(story: RankedStory) {
    const key = `why:${story.id}`;
    if (inflight.current.has(key)) return;
    inflight.current.add(key);
    setNotes((current) => ({ ...current, [story.id]: { pending: true, text: "" } }));
    setReading((current) => ({ ...current, [key]: "read" }));
    try {
      const article = await loadArticle(story.url);
      setReading((current) => ({ ...current, [key]: "ask" }));
      const title = toPlainText(story.title);
      const articleText = article.text.trim();
      const topics = `Matched topics: ${story.hits.join(", ") || "none"}`;
      const user = articleText
        ? [`Title: ${title}`, `Source: ${story.sourceName}`, `URL: ${story.url}`, topics, "", "Full article:", articleText.slice(0, 14000)].join("\n")
        : [`Title: ${title}`, `Source: ${story.sourceName}`, `URL: ${story.url}`, `Excerpt: ${toPlainText(story.summary) || "(none)"}`, topics, "", article.note || "Full article not available."].join("\n");
      const result = await askTask(prefs, "news", user, {
        extraSystem:
          "When the user message includes the full article, base the explanation on that article rather than a feed excerpt. If the message says the article could not be read, say that and use only the excerpt. Do not invent quotes or sources.",
      });
      setNotes((current) => ({
        ...current,
        [story.id]: result.ok
          ? { pending: false, text: result.text }
          : { pending: false, text: "", error: result.error },
      }));
      if (!result.ok) return;
      const text = result.text.trim();
      const liked = useDesk.getState().newsVotes.find((item) => item.url === story.url && item.vote === 1);
      if (liked) {
        useDesk.getState().patchNewsVote(story.url, {
          why: text,
          title: toPlainText(story.title),
          source: story.sourceName,
          publishedAt: story.publishedAt,
        });
      }
      const savedClip = (useDesk.getState().clippings ?? []).some((item) => item.url === story.url);
      const savedIdea = useDesk.getState().ideas.find((item) => item.sourceUrl === story.url);
      const savedNote = useBrain.getState().notes.find((item) => item.url === story.url && item.sourceTag === "why");
      if (!savedClip && !savedIdea && !savedNote) return;
      if (savedClip) {
        const analysis = await analyzeForBrief(prefs, story, article, text);
        addClipping({
          id: story.id,
          title: toPlainText(story.title),
          url: story.url,
          source: story.sourceName,
          text: briefClipText(story, analysis, article),
          at: new Date().toISOString(),
        });
      }
      const body = storySaveText(story, text, article);
      if (savedIdea) setIdeaBody(savedIdea.id, body);
      if (savedNote) updateNote(savedNote.id, { body, title: toPlainText(story.title) });
    } finally {
      inflight.current.delete(key);
      setReading((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  async function readFor(story: RankedStory, dest: "brief" | "ideas" | "brain", lead: string) {
    const key = `${dest}:${story.id}`;
    if (inflight.current.has(key)) return null;
    inflight.current.add(key);
    setReading((current) => ({ ...current, [key]: "read" }));
    try {
      const article = await loadArticle(story.url);
      return storySaveText(story, lead, article);
    } finally {
      inflight.current.delete(key);
      setReading((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  async function sendBrief(story: RankedStory, text: string) {
    if (clippings.some((item) => item.url === story.url)) {
      removeClipping(story.url);
      return;
    }
    const key = `brief:${story.id}`;
    if (inflight.current.has(key)) return;
    inflight.current.add(key);
    setReading((current) => ({ ...current, [key]: "read" }));
    try {
      const article = await loadArticle(story.url);
      setReading((current) => ({ ...current, [key]: "ask" }));
      const analysis = await analyzeForBrief(prefs, story, article, text);
      addClipping({
        id: story.id,
        title: toPlainText(story.title),
        url: story.url,
        source: story.sourceName,
        text: briefClipText(story, analysis, article),
        at: new Date().toISOString(),
      });
      if (analysis && analysis !== text) {
        setNotes((current) => ({ ...current, [story.id]: { pending: false, text: analysis } }));
      }
      if (useDesk.getState().newsVotes.some((item) => item.url === story.url && item.vote === 1)) {
        useDesk.getState().patchNewsVote(story.url, { why: analysis || text });
      }
    } finally {
      inflight.current.delete(key);
      setReading((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  async function sendIdeas(story: RankedStory, text: string) {
    const existing = ideas.find((item) => item.sourceUrl === story.url);
    if (existing) {
      removeIdea(existing.id);
      return;
    }
    const body = await readFor(story, "ideas", text);
    if (!body) return;
    const id = addIdea({
      kind: "blog",
      title: toPlainText(story.title),
      body,
      sourceUrl: story.url,
    });
    toggleSaveIdea(id);
  }

  async function sendBrain(story: RankedStory, text: string) {
    const existing = brainNotes.find((item) => item.url === story.url && item.sourceTag === "why");
    if (existing) {
      removeNote(existing.id);
      return;
    }
    const body = await readFor(story, "brain", text);
    if (!body) return;
    void capture({
      title: toPlainText(story.title),
      body,
      url: story.url,
      sourceKind: "url",
      sourceTag: "why",
      para: "resources",
      tags: story.hits,
    });
  }

  // 1.2.13 fix 2: while the Filters and Article view panels are collapsed, their two "Show" buttons join Refresh in the
  // header row (they used to take a row each, about 100 px with the title), so News shows more stories on short windows.
  const togglesInHeader = prefs.showNewsFilters !== true && prefs.showNewsLayout !== true;
  return (
    <div className="grid gap-4 @max-[40rem]:gap-2">
      <div className="flex flex-wrap items-end justify-between gap-3 @max-[40rem]:items-center @max-[40rem]:gap-2">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase @max-[40rem]:hidden">Current events</p>
          <h1 className="text-2xl font-semibold tracking-tight @max-[40rem]:text-lg">News</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-news-actions="">
          {togglesInHeader ? (
            <>
              {minScore > 0 ? <p className="text-xs text-muted">Hiding scores under {minScore}</p> : null}
              <Button tone="quiet" aria-label="Show filters" onClick={() => patchPrefs({ showNewsFilters: true })}>
                <span data-short-label="" className="hidden @max-[40rem]:inline">Filters</span>
                <span className="@max-[40rem]:hidden">Show filters</span>
              </Button>
              <Button tone="quiet" aria-label="Show article view" onClick={() => patchPrefs({ showNewsLayout: true })}>
                <span className="hidden @max-[40rem]:inline">View</span>
                <span className="@max-[40rem]:hidden">Show article view</span>
              </Button>
            </>
          ) : null}
          <Button tone="ghost" onClick={reload} disabled={status === "loading"}>
            <RefreshCw className="size-4" />
            {status === "loading" ? "Refreshing" : "Refresh"}
          </Button>
        </div>
      </div>
      <SectionStack page="news" reorder={false}>
      {togglesInHeader ? null : (
      <Section id="filters" label="Filters">
      {prefs.showNewsFilters !== true ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {minScore > 0 ? <p className="text-sm text-muted">Hiding scores under {minScore}</p> : null}
          <Button tone="quiet" onClick={() => patchPrefs({ showNewsFilters: true })}>
            Show filters
          </Button>
        </div>
      ) : (
        <Panel
          title="Filters"
          action={
            <Button tone="quiet" onClick={() => patchPrefs({ showNewsFilters: false })}>
              Hide
            </Button>
          }
        >
          <div className="flex flex-wrap gap-2">
            {WINDOWS.map((item) => (
              <Chip key={item.id} active={window === item.id} onClick={() => setWindow(item.id)}>
                {item.label}
              </Chip>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Chip active={topic === null} onClick={() => setTopic(null)}>
              Every topic
            </Chip>
            {prefs.topics.map((item) => (
              <Chip key={item.id} active={topic === item.name} onClick={() => setTopic(item.name)}>
                {item.name}
              </Chip>
            ))}
            {xAccount ? (
              <Chip kind="checkbox" active={xOnly} onClick={() => setXOnly((value) => !value)}>
                @{xAccount.handle}
              </Chip>
            ) : null}
          </div>
          <div className="mt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs font-medium tracking-widest text-muted uppercase">Minimum score</p>
              <p className="text-sm text-fg">{minScore === 0 ? "Any score" : `${minScore}+`}</p>
            </div>
            <input
              type="range"
              className="history-slider hud-range w-full"
              min={0}
              max={scoreMax}
              step={1}
              value={Math.min(minScore, scoreMax)}
              aria-label="Minimum score"
              aria-valuemin={0}
              aria-valuemax={scoreMax}
              aria-valuenow={minScore}
              aria-valuetext={minScore === 0 ? "Any score" : `Hide stories under ${minScore}`}
              onChange={(event) => setMinScore(Number(event.target.value))}
            />
            <div className="flex flex-wrap gap-2">
              {[0, 5, 10, 15, 20, 30].map((value) => (
                <Chip key={value} active={minScore === value} onClick={() => setMinScore(value)}>
                  {value === 0 ? "Any" : `${value}+`}
                </Chip>
              ))}
            </div>
            <p className="mt-2 text-sm text-muted">
              {minScore === 0
                ? "Every story in this window stays in the list."
                : `${scoreHidden} ${scoreHidden === 1 ? "story" : "stories"} under ${minScore} ${scoreHidden === 1 ? "is" : "are"} hidden.`}
            </p>
          </div>
          <p className="mt-3 text-sm text-muted">A thumb stays on that story. Similar stories move up or down the next time this list is ranked.</p>
        </Panel>
      )}
      </Section>
      )}
      {togglesInHeader ? null : (
      <Section id="view" label="Article view">
      {prefs.showNewsLayout !== true ? (
        <div className="flex justify-end">
          <Button tone="quiet" onClick={() => patchPrefs({ showNewsLayout: true })}>
            Show article view
          </Button>
        </div>
      ) : (
        <Panel
          title="Article view"
          action={
            <Button tone="quiet" onClick={() => patchPrefs({ showNewsLayout: false })}>
              Hide
            </Button>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["compact", "Compact"],
                ["standard", "Standard"],
                ["detail", "Detail"],
              ] as const
            ).map(([id, label]) => (
              <Chip key={id} active={view.mode === id} onClick={() => setNewsView({ mode: id, parts: { ...NEWS_PRESETS[id] } })}>
                {label}
              </Chip>
            ))}
            {view.mode === "custom" ? <Chip active>Custom</Chip> : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {NEWS_PARTS.map((part) => (
              <Chip
                kind="checkbox"
                key={part.id}
                active={view.parts[part.id]}
                onClick={() => {
                  const parts = { ...view.parts, [part.id]: !view.parts[part.id] };
                  setNewsView({ mode: modeFor(parts, view.mode), parts });
                }}
              >
                {part.label}
              </Chip>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted">
            {layout === "compact"
              ? "Compact keeps the title, source, and score so more stories fit."
              : layout === "detail"
                ? "Detail opens the full summary, the match line, and why it matters."
                : "Choose the parts of each story. Fewer parts fit more stories."}
          </p>
        </Panel>
      )}
      </Section>
      )}
      <Section id="stories" label="Stories">
      {errors.length > 0 ? (
        <p className="mb-3 text-sm text-muted" data-feed-errors>
          {errors.length} feed{errors.length === 1 ? "" : "s"} did not load: <span className="text-fg">{feedErrorNames(errors, prefs.sources).join(", ")}</span>. The rest are still ranked here.
        </p>
      ) : null}
      {reveal?.missing ? (
        <p data-nav-target="news:notice" role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-[2px] border border-warn/60 bg-[color-mix(in_srgb,var(--color-warn)_8%,transparent)] px-3 py-2 text-sm text-fg">
          <span className="min-w-0 flex-1">
            That story is not in the loaded feeds any more{reveal.title ? <>: <span className="text-muted">{reveal.title}</span></> : null}.
          </span>
          <a className="hud-btn hud-btn--sm" href={reveal.url} target="_blank" rel="noreferrer">
            Open the article
          </a>
          <button type="button" className="hud-btn hud-btn--quiet hud-btn--sm" onClick={() => setReveal(null)}>
            Dismiss
          </button>
        </p>
      ) : null}
      <Panel title={status === "loading" && stories.length === 0 ? "Gathering feeds" : `${shown.length} ${shown.length === 1 ? "story" : "stories"}`}>
        {shown.length === 0 ? (
          <Empty>
            {status === "loading"
              ? "Reading the sources you turned on."
              : minScore > 0
                ? `Nothing scored ${minScore} or higher. Lower the minimum score or widen the time range.`
                : "Nothing in this window survived your filters. Widen the time range or ease a block."}
          </Empty>
        ) : (
          <ul className={layout === "compact" ? "grid gap-x-4 @min-[40rem]:grid-cols-2 @min-[80rem]:grid-cols-3" : layout === "detail" ? "grid" : "grid gap-x-4 @min-[80rem]:grid-cols-2"}>
            {shown.map((story) => {
              const note = notes[story.id];
              const stored = newsVotes.find((item) => item.url === story.url);
              const vote = stored?.vote ?? 0;
              const whyText = note?.text?.trim() || (vote === 1 ? (stored?.why ?? "").trim() : "");
              const onX = classifyLink(story.url) === "x";
              const mentionsYou = xAccount ? mentionsHandle(`${story.title} ${story.summary}`, xAccount.handle) : false;
              const linkSaved = savedLinks.some((item) => item.url === story.url);
              const dense = layout === "compact";
              return (
                <li key={story.id} data-nav-target={`news:${story.id}`} className={`group rounded-[2px] border-b border-[color-mix(in_srgb,var(--color-line)_60%,transparent)] transition-colors hover:bg-surface-2 ${dense ? "px-2 py-2" : "px-3 py-2.5 @max-[40rem]:py-1.5"}`}>
                  {reveal && !reveal.missing && reveal.storyId === story.id && reveal.before ? (
                    <p role="status" data-reveal-note className="mb-2 flex flex-wrap items-center gap-2 rounded-[2px] border border-warn/60 bg-[color-mix(in_srgb,var(--color-warn)_8%,transparent)] px-2 py-1.5 text-xs text-fg">
                      <span className="min-w-0 flex-1">Filters changed to show this story: {reveal.changed.join(", ")}.</span>
                      <button
                        type="button"
                        className="hud-btn hud-btn--sm"
                        onClick={() => {
                          if (reveal.before) applyFilters(reveal.before);
                          setReveal(null);
                        }}
                      >
                        Restore filters
                      </button>
                      <button type="button" className="hud-btn hud-btn--quiet hud-btn--sm" onClick={() => setReveal((current) => (current ? { ...current, before: null } : null))}>
                        Keep
                      </button>
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {view.parts.source ? (
                      <p className="hud-num text-[10.5px] text-muted">
                        {story.sourceName}
                        {story.publishedAt ? ` · ${relTime(story.publishedAt)}` : ""}
                      </p>
                    ) : (
                      <span />
                    )}
                    <div className="ml-auto flex items-center justify-end gap-2">
                      {view.parts.pin ? (
                        <button
                          type="button"
                          className="hud-btn hud-btn--quiet hud-btn--sm"
                          onClick={() => {
                            const pins = prefs.pins ?? [];
                            patchPrefs({
                              pins: pins.some((pin) => pin.url === story.url)
                                ? pins.filter((pin) => pin.url !== story.url)
                                : [{ id: `${Date.now()}`, title: story.title, url: story.url }, ...pins].slice(0, 24),
                            });
                          }}
                        >
                          {(prefs.pins ?? []).some((pin) => pin.url === story.url) ? "Unpin" : "Pin"}
                        </button>
                      ) : null}
                      {view.parts.score ? <p className="hud-num text-[10.5px] text-accent">Score {story.score.toFixed(1)}</p> : null}
                    </div>
                  </div>
                  <a
                    href={story.url}
                    target="_blank"
                    rel="noreferrer"
                    className={`mt-0.5 block leading-snug text-fg group-hover:text-accent ${dense ? "line-clamp-2 text-[13px] font-medium" : layout === "detail" ? "text-[14px] font-medium" : "text-[13.5px] font-medium @max-[40rem]:line-clamp-2"}`}
                  >
                    {toPlainText(story.title)}
                  </a>
                  {view.parts.mention && (onX || mentionsYou) ? (
                    <p className="mt-1 text-xs text-accent">
                      {onX ? "X post" : ""}
                      {onX && mentionsYou ? " · " : ""}
                      {mentionsYou && xAccount ? `Mentions @${xAccount.handle}` : ""}
                    </p>
                  ) : null}
                  {view.parts.summary && story.summary ? (
                    <p className={`mt-2 text-sm leading-relaxed text-muted ${layout === "detail" ? "" : "line-clamp-3 @max-[40rem]:hidden"}`}>
                      {toPlainText(story.summary)}
                    </p>
                  ) : null}
                  {view.parts.match || view.parts.actions ? (
                    <div className="mt-2 flex items-center gap-3 @max-[40rem]:mt-1">
                      {view.parts.match ? <p className={`min-w-0 flex-1 text-sm leading-5 text-fg ${layout === "detail" ? "" : "@max-[40rem]:hidden"}`}>{matchNote(story)}</p> : null}
                      {view.parts.actions ? (
                        <div className="ml-auto flex shrink-0 items-center gap-1">
                          <StoryIcon
                            label="Like this story"
                            pressed={vote === 1}
                            onClick={() => {
                              const clip = clippings.find((item) => item.url === story.url)?.text ?? "";
                              const brain = brainNotes.find((item) => item.url === story.url && item.sourceTag === "why");
                              const fromBrain = brain ? brain.body.replace(new RegExp(`\\n+${story.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`), "").trim() : "";
                              setNewsVote({
                                url: story.url,
                                title: toPlainText(story.title),
                                summary: story.summary,
                                vote: 1,
                                why: (note?.text || stored?.why || clip || fromBrain).trim(),
                                source: story.sourceName,
                                publishedAt: story.publishedAt,
                              });
                            }}
                          >
                            <ThumbsUp className={`size-4 ${vote === 1 ? "fill-current" : ""}`} />
                          </StoryIcon>
                          <StoryIcon
                            label="Dislike this story"
                            pressed={vote === -1}
                            tone="down"
                            onClick={() =>
                              setNewsVote({
                                url: story.url,
                                title: toPlainText(story.title),
                                summary: story.summary,
                                vote: -1,
                                source: story.sourceName,
                                publishedAt: story.publishedAt,
                              })
                            }
                          >
                            <ThumbsDown className={`size-4 ${vote === -1 ? "fill-current" : ""}`} />
                          </StoryIcon>
                          <StoryIcon
                            label={
                              reading[`why:${story.id}`] === "ask"
                                ? "Asking your model"
                                : reading[`why:${story.id}`]
                                  ? "Reading the article"
                                  : "Why this matters"
                            }
                            pressed={Boolean(whyText)}
                            disabled={note?.pending}
                            onClick={() => {
                              if (!view.parts.why) {
                                const parts = { ...view.parts, why: true };
                                setNewsView({ mode: modeFor(parts, view.mode), parts });
                              }
                              void ask(story);
                            }}
                          >
                            {note?.pending ? <Loader2 className="size-4 animate-spin" /> : <Lightbulb className="size-4" />}
                          </StoryIcon>
                          <StoryIcon
                            label={linkSaved ? "In history" : "Save link"}
                            pressed={linkSaved}
                            onClick={() => {
                              if (linkSaved) {
                                setView("history");
                                return;
                              }
                              addSavedLink({
                                url: story.url,
                                title: toPlainText(story.title),
                                kind: classifyLink(story.url),
                                note: whyText,
                                author: xHandleFromUrl(story.url) || story.sourceName,
                              });
                            }}
                          >
                            <Bookmark className={`size-4 ${linkSaved ? "fill-current" : ""}`} />
                          </StoryIcon>
                          <SaveArticle story={story} analysis={note?.text} hostRef={saveHosts} />
                          <ShareButton
                            appearance="icon"
                            label="Share"
                            getPayload={() => ({
                              title: toPlainText(story.title),
                              text: [toPlainText(story.title), story.sourceName, whyText ? `Why this matters: ${whyText}` : ""]
                                .filter(Boolean)
                                .join("\n\n"),
                              url: story.url,
                            })}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {note?.error ? <p className="mt-2 text-sm text-down">{note.error}</p> : null}
                  {view.parts.why && whyText ? (
                    <>
                      <div className="mt-3"><Markdown text={whyText} /></div>
                      <div className="mt-2 flex items-center gap-1">
                        <StoryIcon
                          label={
                            reading[`brief:${story.id}`] === "ask"
                              ? "Asking your model"
                              : reading[`brief:${story.id}`]
                                ? "Reading the article"
                                : clippings.some((item) => item.url === story.url)
                                  ? "In brief"
                                  : "Add to brief"
                          }
                          pressed={clippings.some((item) => item.url === story.url)}
                          disabled={Boolean(reading[`brief:${story.id}`])}
                          onClick={() => void sendBrief(story, whyText)}
                        >
                          {reading[`brief:${story.id}`] ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <NotebookPen className={`size-4 ${clippings.some((item) => item.url === story.url) ? "fill-current" : ""}`} />
                          )}
                        </StoryIcon>
                        <StoryIcon
                          label={reading[`ideas:${story.id}`] ? "Reading the article" : ideas.some((item) => item.sourceUrl === story.url) ? "In ideas" : "Add to ideas"}
                          pressed={ideas.some((item) => item.sourceUrl === story.url)}
                          disabled={Boolean(reading[`ideas:${story.id}`])}
                          onClick={() => void sendIdeas(story, whyText)}
                        >
                          {reading[`ideas:${story.id}`] ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Lightbulb className={`size-4 ${ideas.some((item) => item.sourceUrl === story.url) ? "fill-current" : ""}`} />
                          )}
                        </StoryIcon>
                        <StoryIcon
                          label={reading[`brain:${story.id}`] ? "Reading the article" : brainNotes.some((item) => item.url === story.url && item.sourceTag === "why") ? "In brain" : "Add to brain"}
                          pressed={brainNotes.some((item) => item.url === story.url && item.sourceTag === "why")}
                          disabled={Boolean(reading[`brain:${story.id}`])}
                          onClick={() => void sendBrain(story, whyText)}
                        >
                          {reading[`brain:${story.id}`] ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Brain className={`size-4 ${brainNotes.some((item) => item.url === story.url && item.sourceTag === "why") ? "fill-current" : ""}`} />
                          )}
                        </StoryIcon>
                      </div>
                    </>
                  ) : null}
                  <div ref={(node) => { saveHosts.current[story.id] = node; }} />
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      </Section>
      </SectionStack>
    </div>
  );
}

type SaveScope = "full" | "brief";
type SaveFormat = "md" | "txt" | "pdf";
type NoteMode = "none" | "mine" | "model";

function SaveArticle({ story, analysis, hostRef }: { story: RankedStory; analysis?: string; hostRef: RefObject<Record<string, HTMLDivElement | null>> }) {
  const prefs = useDesk((s) => s.prefs);
  const brainNotes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const updateNote = useBrain((s) => s.updateNote);
  const removeNote = useBrain((s) => s.removeNote);
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<SaveScope>("brief");
  const [format, setFormat] = useState<SaveFormat>("md");
  const [noteMode, setNoteMode] = useState<NoteMode>("none");
  const [noteDraft, setNoteDraft] = useState("");
  const [article, setArticle] = useState<string | null>(null);
  const [articleNote, setArticleNote] = useState("");
  const [loadingArticle, setLoadingArticle] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const sourceTag = scope === "full" ? "article" : "headline";
  const saved = brainNotes.some((item) => item.url === story.url && item.sourceTag === sourceTag);

  useEffect(() => {
    if (!open || article !== null) return;
    let cancel = false;
    setLoadingArticle(true);
    void fetchArticle({ data: { url: story.url } })
      .then((res) => {
        if (cancel) return;
        setArticle(res.text ?? "");
        setArticleNote(res.access === "full" ? "" : res.note || "Full article not available. The link did not return a readable article.");
      })
      .catch((error: unknown) => {
        if (cancel) return;
        setArticle("");
        setArticleNote(error instanceof Error ? error.message : "Full article not available. The link could not be opened.");
      })
      .finally(() => {
        if (!cancel) setLoadingArticle(false);
      });
    return () => {
      cancel = true;
    };
  }, [open, article, story.url]);

  function compose() {
    return composeArticle({
      title: story.title,
      sourceName: story.sourceName,
      publishedAt: story.publishedAt,
      url: story.url,
      summary: story.summary,
      article: article ?? "",
      accessNote: articleNote,
      scope,
      note: noteMode === "none" ? "" : noteDraft,
    });
  }

  function ready() {
    if (loadingArticle || article === null) return false;
    if (noteMode !== "none" && !noteDraft.trim()) return false;
    return !analyzing && !busy;
  }

  async function writeAnalysis() {
    setNoteMode("model");
    setAnalyzing(true);
    setAnalyzeError(null);
    const material =
      scope === "full" && article
        ? `Title: ${toPlainText(story.title)}\nSource: ${story.sourceName}\nURL: ${story.url}\n\n${article.slice(0, 6000)}`
        : `Title: ${toPlainText(story.title)}\nSource: ${story.sourceName}\nSummary: ${toPlainText(story.summary) || "(none)"}\nURL: ${story.url}`;
    const result = await askTask(prefs, "newsNote", material);
    setAnalyzing(false);
    if (!result.ok) {
      setAnalyzeError(result.error);
      return;
    }
    setNoteDraft(result.text.trim());
  }

  function download() {
    if (!ready()) return;
    const doc = compose();
    const name = fileSlug(doc.title);
    if (format === "md") downloadFile(`${name}.md`, "text/markdown", doc.markdown);
    else if (format === "txt") downloadFile(`${name}.txt`, "text/plain;charset=utf-8", doc.plain);
    else downloadFile(`${name}.pdf`, "application/pdf", makePdf(doc.title, pdfSafe(doc.plain)));
    setMessage("Downloaded.");
  }

  async function save() {
    if (!ready()) return;
    setBusy(true);
    setMessage(null);
    const doc = compose();
    const body = format === "md" ? doc.markdown : doc.plain;
    const sourceKind: SourceKind = format === "pdf" ? "pdf" : format === "md" ? "markdown" : "text";
    const existing = useBrain.getState().notes.find((item) => item.url === story.url && item.sourceTag === sourceTag);
    try {
      if (existing && format !== "pdf") {
        updateNote(existing.id, { title: doc.title, body, sourceKind, tags: story.hits });
      } else {
        if (existing) removeNote(existing.id);
        const bytes = format === "pdf" ? makePdf(doc.title, pdfSafe(doc.plain)) : null;
        await capture({
          title: doc.title,
          body,
          url: story.url,
          sourceKind,
          sourceTag,
          para: "resources",
          tags: story.hits,
          blob: bytes ? new Blob([bytes as BlobPart], { type: "application/pdf" }) : undefined,
          mime: bytes ? "application/pdf" : undefined,
          filename: bytes ? `${fileSlug(doc.title)}.pdf` : undefined,
        });
      }
      setMessage(
        articleNote
          ? "Saved in Brain. The full article could not be read, and that is noted on the item."
          : "Saved in Brain with the article text from the link.",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  const form = open ? (
    <div className="mt-3 grid w-full gap-2">
      <div className="flex flex-wrap gap-2">
        <Chip active={scope === "full"} onClick={() => setScope("full")}>
          Full article
        </Chip>
        <Chip active={scope === "brief"} onClick={() => setScope("brief")}>
          Headline and summary
        </Chip>
      </div>
      <div className="flex flex-wrap gap-2">
        <Chip active={format === "md"} onClick={() => setFormat("md")}>
          Markdown
        </Chip>
        <Chip active={format === "txt"} onClick={() => setFormat("txt")}>
          Text
        </Chip>
        <Chip active={format === "pdf"} onClick={() => setFormat("pdf")}>
          PDF
        </Chip>
      </div>
      <div className="flex flex-wrap gap-2">
        <Chip active={noteMode === "none"} onClick={() => setNoteMode("none")}>
          No note
        </Chip>
        <Chip active={noteMode === "mine"} onClick={() => setNoteMode("mine")}>
          My note
        </Chip>
        <Chip
          active={noteMode === "model"}
          onClick={() => {
            setNoteMode("model");
            if (noteDraft.trim()) return;
            if (scope === "brief" && analysis?.trim()) {
              setNoteDraft(analysis.trim());
              return;
            }
            void writeAnalysis();
          }}
        >
          Model analysis
        </Chip>
      </div>
      {loadingArticle ? <p className="text-sm text-muted">Reading the article…</p> : null}
      {articleNote ? <p className="text-sm text-muted">{articleNote}</p> : null}
      {noteMode !== "none" ? (
        <textarea
          value={noteDraft}
          onChange={(event) => setNoteDraft(event.target.value)}
          className="hud-input hud-input--area min-h-24 w-full"
          placeholder={noteMode === "mine" ? "A note to keep with this article." : "The model’s analysis."}
        />
      ) : null}
      {noteMode === "model" ? (
        <div>
          <Button tone="ghost" onClick={() => void writeAnalysis()} disabled={analyzing || loadingArticle}>
            {analyzing ? "Writing…" : "Write analysis"}
          </Button>
        </div>
      ) : null}
      {analyzeError ? <p className="text-sm text-down">{analyzeError}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button tone="solid" onClick={() => void save()} disabled={!ready()}>
          {busy ? "Saving…" : saved ? "Update in Brain" : "Save to Brain"}
        </Button>
        <Button tone="ghost" onClick={download} disabled={!ready()}>
          Download
        </Button>
      </div>
      {message ? <p className="text-sm text-muted">{message}</p> : null}
    </div>
  ) : null;
  const host = hostRef.current?.[story.id] ?? null;

  return (
    <>
      <button
        type="button"
        aria-label={open ? "Hide save" : saved ? "Saved article" : "Save article"}
        title={open ? "Hide save" : saved ? "Saved article" : "Save article"}
        aria-pressed={open || saved}
        onClick={() => setOpen((value) => !value)}
        className="hud-btn hud-btn--quiet hud-btn--icon hud-btn--sm"
      >
        <FileText className="size-4" />
      </button>
      {form && host ? createPortal(form, host) : null}
    </>
  );
}

function fileSlug(title: string): string {
  const clean = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  return clean || "article";
}

function pdfSafe(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\t\n\r\x20-\x7e]/g, "");
}
