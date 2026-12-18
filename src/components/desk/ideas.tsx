import { IDEA_AGES, IDEA_PAGE, withinAge, type IdeaAge } from "@/lib/desk/ideas-window";
import { stampET } from "@/lib/desk/time";
import { useMemo, useState } from "react";
import { Bookmark, ListChecks, RefreshCw, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { rankStories } from "@/lib/desk/rank";
import { askTask } from "@/lib/desk/ai";
import { useDesk } from "@/lib/desk/store";
import { isSameDay } from "@/lib/desk/time";
import type { Idea, IdeaKind, Story } from "@/lib/desk/types";
import { KeptText } from "@/components/desk/markdown";
import { Button, Chip, Empty, IconButton, Panel } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { postOnX } from "@/components/desk/x-account";
import { VaultNotice } from "@/components/desk/vault-notice";
import { useNavLanding } from "@/components/hud/use-nav-landing";

type SourceFilter = "all" | "news" | "markets" | "chat" | "draft";
type RatingFilter = "all" | "up" | "down" | "none";

function ideaSource(idea: Idea): Exclude<SourceFilter, "all"> {
  const url = idea.sourceUrl ?? "";
  if (!url) return "draft";
  if (url === "chat") return "chat";
  if (url.includes("finance.yahoo.com/quote/")) return "markets";
  return "news";
}

function sourceLabel(idea: Idea): string {
  const source = ideaSource(idea);
  if (source === "markets") return "From markets";
  if (source === "news") return "From news";
  if (source === "chat") return "From chat";
  return idea.kind === "vlog" ? "Vlog draft" : "Blog draft";
}

export function Ideas({ stories }: { stories: Story[] }) {
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const ideas = useDesk((s) => s.ideas);
  const newsVotes = useDesk((s) => s.newsVotes) ?? [];
  const events = useDesk((s) => s.events);
  const addIdea = useDesk((s) => s.addIdea);
  const setIdeaBody = useDesk((s) => s.setIdeaBody);
  const rateIdea = useDesk((s) => s.rateIdea);
  const toggleSaveIdea = useDesk((s) => s.toggleSaveIdea);
  const removeIdea = useDesk((s) => s.removeIdea);
  const xAccount = useDesk((s) => s.xAccount);
  const [kind, setKind] = useState<IdeaKind>("blog");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedOnly, setSavedOnly] = useState(false);
  const [sort, setSort] = useState<"date" | "title">("date");
  const [kindFilter, setKindFilter] = useState<"all" | IdeaKind>("all");
  const [source, setSource] = useState<SourceFilter>("all");
  const [rating, setRating] = useState<RatingFilter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [age, setAge] = useState<IdeaAge>("7");
  const [limit, setLimit] = useState(IDEA_PAGE);

  // Search hits for an idea open it here: clear the filters that could hide it, expand it, scroll to it.
  useNavLanding("ideas", (intent) => {
    if (intent.view !== "ideas" || !ideas.some((idea) => idea.id === intent.ideaId)) return false;
    setSavedOnly(false);
    setKindFilter("all");
    setSource("all");
    setRating("all");
    setAge("all");
    setLimit(Number.MAX_SAFE_INTEGER);
    setOpenId(intent.ideaId);
    return { key: `ideas:${intent.ideaId}` };
  });

  const shown = useMemo(() => {
    const rows = ideas.filter((idea) => {
      if (savedOnly && !idea.saved) return false;
      if (kindFilter !== "all" && idea.kind !== kindFilter) return false;
      if (source !== "all" && ideaSource(idea) !== source) return false;
      if (rating === "up" && idea.rating !== 1) return false;
      if (rating === "down" && idea.rating !== -1) return false;
      if (rating === "none" && idea.rating !== 0) return false;
      return true;
    });
    rows.sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title) || b.createdAt.localeCompare(a.createdAt);
      return b.createdAt.localeCompare(a.createdAt) || a.title.localeCompare(b.title);
    });
    return rows;
  }, [ideas, savedOnly, sort, kindFilter, source, rating]);
  const windowed = useMemo(() => withinAge(shown, age), [shown, age]);

  function contextBlock(): string {
    const ranked = rankStories(stories, prefs, "3", Date.now(), newsVotes).slice(0, 8);
    const today = events.filter((event) => isSameDay(event.start));
    return [
      `Kind: ${kind === "blog" ? "a blog post" : "a short vlog or talking-head video"}`,
      "Recent headlines:",
      ranked.map((story) => `- ${story.title}`).join("\n") || "- none",
      "Today on the calendar:",
      today.map((event) => `- ${event.title}`).join("\n") || "- none",
    ]
      .filter(Boolean)
      .join("\n");
  }

  async function draft() {
    setPending("new");
    setError(null);
    const result = await askTask(prefs, "ideasDraft", contextBlock());
    setPending(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const lines = result.text.split("\n");
    const titleLine = lines.find((line) => line.trim()) ?? "Untitled";
    const title = titleLine.replace(/^title:\s*/i, "").trim();
    addIdea({ kind, title, body: result.text });
  }

  async function expand(id: string, title: string, body: string, mode: "vary" | "support") {
    setPending(id + mode);
    setError(null);
    const result = await askTask(
      prefs,
      mode === "vary" ? "ideasVary" : "ideasSupport",
      mode === "vary" ? body : `${contextBlock()}\n\nIdea: ${title}\n${body}`,
    );
    setPending(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (mode === "vary") {
      const titleLine = result.text.split("\n").find((line) => line.trim()) ?? title;
      addIdea({
        kind,
        title: titleLine.replace(/^title:\s*/i, "").trim(),
        body: result.text,
      });
      return;
    }
    setIdeaBody(id, `${body}\n\nSupporting points to verify:\n${result.text}`);
  }

  return (
    <div className="grid gap-4">
      <VaultNotice />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">From your model</p>
          <h1 className="text-2xl font-semibold tracking-tight">Ideas</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Chip active={kind === "blog"} onClick={() => setKind("blog")}>
            Blog
          </Chip>
          <Chip active={kind === "vlog"} onClick={() => setKind("vlog")}>
            Vlog
          </Chip>
          <Button tone="solid" onClick={() => void draft()} disabled={pending !== null}>
            {pending === "new" ? "Drafting…" : kind === "blog" ? "Draft a post" : "Draft a vlog"}
          </Button>
        </div>
      </div>
      <SectionStack page="ideas" reorder={false}>
      <Section id="draft" label="Draft">
      {prefs.showIdeasFilter !== true ? (
        <div className="flex justify-end">
          <Button tone="quiet" onClick={() => patchPrefs({ showIdeasFilter: true })}>
            Show filters
          </Button>
        </div>
      ) : (
        <Panel
          title="Filters"
          kicker="Kind, source, rating, and sort"
          action={
            <Button tone="quiet" onClick={() => patchPrefs({ showIdeasFilter: false })}>
              Hide
            </Button>
          }
        >
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Sort</span>
              <Chip active={sort === "date"} onClick={() => setSort("date")}>
                Date
              </Chip>
              <Chip active={sort === "title"} onClick={() => setSort("title")}>
                Title
              </Chip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Kind</span>
              <Chip active={kindFilter === "all"} onClick={() => setKindFilter("all")}>
                All
              </Chip>
              <Chip active={kindFilter === "blog"} onClick={() => setKindFilter("blog")}>
                Blog
              </Chip>
              <Chip active={kindFilter === "vlog"} onClick={() => setKindFilter("vlog")}>
                Vlog
              </Chip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Source</span>
              {(
                [
                  ["all", "All"],
                  ["news", "News"],
                  ["markets", "Markets"],
                  ["chat", "Chat"],
                  ["draft", "Drafts"],
                ] as [SourceFilter, string][]
              ).map(([id, label]) => (
                <Chip key={id} active={source === id} onClick={() => setSource(id)}>
                  {label}
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Rating</span>
              <Chip active={rating === "all"} onClick={() => setRating("all")}>
                All
              </Chip>
              <Chip active={rating === "up"} onClick={() => setRating("up")}>
                Useful
              </Chip>
              <Chip active={rating === "down"} onClick={() => setRating("down")}>
                Skip
              </Chip>
              <Chip active={rating === "none"} onClick={() => setRating("none")}>
                Unrated
              </Chip>
              <Chip kind="checkbox" active={savedOnly} onClick={() => setSavedOnly((value) => !value)}>
                Saved only
              </Chip>
            </div>
          </div>
          <p className="mt-3 max-w-xl text-sm text-muted">
            Date is newest first. Title is A to Z. A row shows the title and date until you open it. Drafts still use your topics, today's events, and the headlines already loaded.
            {xAccount ? ` Drafts know you are @${xAccount.handle}.` : ""}
          </p>
        </Panel>
      )}
      {error ? <p className="text-sm text-down">{error}</p> : null}
      </Section>
      <Section id="saved" label="Ideas">
      <div className="flex flex-wrap items-center gap-2" data-idea-age>
        <span className="text-xs text-muted">Showing</span>
        {IDEA_AGES.map((item) => (
          <Chip key={item.id} active={age === item.id} onClick={() => { setAge(item.id); setLimit(IDEA_PAGE); }}>
            {item.label}
          </Chip>
        ))}
        {windowed.older > 0 ? <span className="text-xs text-muted" data-idea-older>{windowed.older} older {windowed.older === 1 ? "idea" : "ideas"} hidden</span> : null}
      </div>
      {windowed.kept.length === 0 && shown.length > 0 ? (
        <Panel title="Nothing in this window">
          <Empty>No ideas in the last {age} days. Pick All to see older ones.</Empty>
        </Panel>
      ) : shown.length === 0 ? (
        <Panel title="Nothing saved yet">
          <Empty>Ask the model for a title and outline when it is reachable.</Empty>
        </Panel>
      ) : (
        windowed.kept.slice(0, limit).map((idea) => {
          const open = openId === idea.id;
          const when = stampET(idea.createdAt);
          return (
            <article key={idea.id} data-nav-target={`ideas:${idea.id}`} className="hud-card">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : idea.id)}
                className={`hud-row flex items-center justify-between gap-3 !border-0 !px-2.5 !py-1.5 ${open ? "hud-row--on" : ""}`}
                title={idea.title}
              >
                {/* 1.2.11 fix 7: titles wrap to two lines (whole words) instead of a one-line ellipsis. */}
                <span className="line-clamp-2 min-w-0 text-left text-sm font-medium break-words" data-idea-title>{idea.title}</span>
                <span className="hud-num shrink-0 text-[11px] text-muted">{when}</span>
              </button>
              {open ? (
                <div className="border-t border-line px-3 py-2">
                  <p className="mb-2 text-xs text-muted">
                    {sourceLabel(idea)} · {idea.kind}
                  </p>
                  <KeptText text={idea.body} />
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    <IconButton label={idea.rating === 1 ? "Useful" : "Mark useful"} pressed={idea.rating === 1} onClick={() => rateIdea(idea.id, idea.rating === 1 ? 0 : 1)}>
                      <ThumbsUp className={`size-4 ${idea.rating === 1 ? "fill-current" : ""}`} />
                    </IconButton>
                    <IconButton label={idea.rating === -1 ? "Skip" : "Mark skip"} pressed={idea.rating === -1} onClick={() => rateIdea(idea.id, idea.rating === -1 ? 0 : -1)}>
                      <ThumbsDown className={`size-4 ${idea.rating === -1 ? "fill-current" : ""}`} />
                    </IconButton>
                    <IconButton label={idea.saved ? "Saved" : "Save"} pressed={idea.saved} onClick={() => toggleSaveIdea(idea.id)}>
                      <Bookmark className={`size-4 ${idea.saved ? "fill-current" : ""}`} />
                    </IconButton>
                    <IconButton label={pending === idea.id + "vary" ? "Varying" : "Another angle"} disabled={pending !== null} onClick={() => void expand(idea.id, idea.title, idea.body, "vary")}>
                      <RefreshCw className={`size-4 ${pending === idea.id + "vary" ? "animate-spin" : ""}`} />
                    </IconButton>
                    <IconButton label={pending === idea.id + "support" ? "Working" : "Points to verify"} disabled={pending !== null} onClick={() => void expand(idea.id, idea.title, idea.body, "support")}>
                      <ListChecks className="size-4" />
                    </IconButton>
                    {xAccount ? (
                      <IconButton label="Post on X" onClick={() => postOnX(`${idea.title}\n\n${idea.body}`.slice(0, 400))}>
                        <span className="text-xs font-semibold">X</span>
                      </IconButton>
                    ) : null}
                    <IconButton label={`Delete ${idea.title}`} onClick={() => removeIdea(idea.id)}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })
      )}
      {windowed.kept.length > limit ? (
        <div className="flex justify-center">
          <Button tone="quiet" onClick={() => setLimit((value) => value + IDEA_PAGE)}>
            Show {Math.min(IDEA_PAGE, windowed.kept.length - limit)} more
          </Button>
        </div>
      ) : null}
      </Section>
      </SectionStack>
    </div>
  );
}
