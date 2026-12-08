import { stampET } from "@/lib/desk/time";
import { useEffect, useMemo, useRef, useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useBrain } from "@/lib/brain/store";
import { askTask } from "@/lib/desk/ai";
import { entryFromNote, historyIdFromUrl, historyNoteBody, historyUrl, isHistoryUrl, voteFromWhyNote } from "@/lib/desk/history";
import { linkKindLabel } from "@/lib/desk/links";
import { useDesk } from "@/lib/desk/store";
import { money, pct } from "@/lib/desk/time";
import type { NewsVote, SavedLink, TimelineEntry } from "@/lib/desk/types";
import { HistoryLinks } from "@/components/desk/history-links";
import { KeptText, Markdown } from "@/components/desk/markdown";
import { Button, Chip, Empty, Panel, TextArea, TextInput } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { useNavLanding } from "@/components/hud/use-nav-landing";

type Moment =
  | { id: string; at: number; kind: "vote"; vote: NewsVote }
  | { id: string; at: number; kind: "snapshot"; entry: TimelineEntry }
  | { id: string; at: number; kind: "link"; link: SavedLink };

export function History() {
  const votes = useDesk((s) => s.newsVotes) ?? [];
  const timeline = useDesk((s) => s.timeline) ?? [];
  const links = useDesk((s) => s.savedLinks) ?? [];
  const prefs = useDesk((s) => s.prefs);
  const patchNewsVote = useDesk((s) => s.patchNewsVote);
  const removeNewsVote = useDesk((s) => s.removeNewsVote);
  const restoreNewsVote = useDesk((s) => s.restoreNewsVote);
  const removeTimeline = useDesk((s) => s.removeTimeline);
  const restoreTimeline = useDesk((s) => s.restoreTimeline);
  const setBriefChat = useDesk((s) => s.setBriefChat);
  const setView = useDesk((s) => s.setView);
  const exportHistory = useDesk((s) => s.exportHistory);
  const importHistory = useDesk((s) => s.importHistory);
  const notes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const removeNote = useBrain((s) => s.removeNote);
  const updateNote = useBrain((s) => s.updateNote);
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [headlineIndex, setHeadlineIndex] = useState(0);
  const [openVote, setOpenVote] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "liked" | "disliked">("all");
  const [note, setNote] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const moments = useMemo(() => buildMoments(votes, timeline, links), [votes, timeline, links]);

  // Search hits for a saved link land here (in NuzeHub) instead of opening the outside page.
  useNavLanding("history", (intent) => {
    if (intent.view !== "history") return false;
    if (!links.some((link) => link.id === intent.linkId)) return false;
    setSelectedId(`link:${intent.linkId}`);
    return { key: `history:link:${intent.linkId}` };
  });
  const active = moments.find((item) => item.id === selectedId) ?? moments[moments.length - 1] ?? null;
  const index = active ? Math.max(0, moments.findIndex((item) => item.id === active.id)) : 0;

  useEffect(() => {
    setHeadlineIndex(0);
  }, [active?.id]);

  const copy = active ? focusCopy(active, headlineIndex) : null;
  const headlineCount = active?.kind === "snapshot" ? active.entry.headlines.length : 0;

  function downloadHistory() {
    const payload = exportHistory();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = `nuzehub-history-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(href);
  }

  function onImport(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      let raw: unknown;
      try {
        raw = JSON.parse(String(reader.result));
      } catch {
        setNote("That file was not valid JSON.");
        return;
      }
      const error = importHistory(raw);
      setNote(error ?? "History imported. The timeline, votes, and saved links now match that file.");
      setSelectedId(null);
    };
    reader.readAsText(file);
  }

  async function askWhy(vote: NewsVote) {
    setAsking(vote.url);
    setAskError(null);
    const result = await askTask(
      prefs,
      "news",
      [`Title: ${vote.title}`, `Source: ${vote.source || "Unknown"}`, `Excerpt: ${vote.summary || "(none)"}`].join("\n"),
    );
    setAsking(null);
    if (!result.ok) {
      setAskError(result.error);
      return;
    }
    patchNewsVote(vote.url, { why: result.text.trim() });
  }

  function toggleTimelineBrain(entry: TimelineEntry) {
    const url = historyUrl(entry.id);
    const existing = notes.find((item) => item.sourceTag === "timeline" && historyIdFromUrl(item.url) === entry.id);
    if (existing) {
      removeNote(existing.id);
      return;
    }
    void capture({
      title: `History · ${stamp(entry.at)}`,
      body: historyNoteBody(entry),
      sourceKind: "markdown",
      sourceTag: "timeline",
      url,
      para: "resources",
      tags: ["history"],
    });
  }

  function toggleLikeBrain(vote: NewsVote) {
    const existing = notes.find((item) => item.url === vote.url && item.sourceTag === "why");
    if (existing?.tags.includes("history")) {
      removeNote(existing.id);
      return;
    }
    const body = `${(vote.why || vote.summary).trim()}\n\n${vote.url}`;
    if (existing) {
      updateNote(existing.id, {
        title: vote.title || existing.title,
        body,
        tags: [...new Set([...existing.tags, "history"])],
      });
      return;
    }
    void capture({
      title: vote.title || "Liked story",
      body,
      url: vote.url,
      sourceKind: "url",
      sourceTag: "why",
      para: "resources",
      tags: ["history"],
    });
  }

  const recoverableSnaps = notes.filter((item) => {
    if (item.sourceTag !== "timeline" || !isHistoryUrl(item.url)) return false;
    const id = historyIdFromUrl(item.url);
    return id ? !timeline.some((entry) => entry.id === id) : false;
  });
  const recoverableLikes = notes.filter(
    (item) => item.sourceTag === "why" && item.tags.includes("history") && item.url && !votes.some((vote) => vote.url === item.url),
  );
  const shownVotes = useMemo(() => {
    const filtered = votes.filter((vote) => (filter === "liked" ? vote.vote === 1 : filter === "disliked" ? vote.vote === -1 : true));
    return [...filtered].sort((a, b) => {
      const byDay = voteDay(b) - voteDay(a);
      if (byDay) return byDay;
      return (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" });
    });
  }, [votes, filter]);
  const voteGroups = useMemo(() => groupVotes(shownVotes), [shownVotes]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">Kept on this desk</p>
          <h1 className="text-2xl font-semibold tracking-tight">History</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button tone="ghost" onClick={downloadHistory}>
            Export history
          </Button>
          <Button tone="ghost" onClick={() => fileRef.current?.click()}>
            Import history
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            data-hud-ok="file-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onImport(file);
            }}
          />
        </div>
      </div>
      <p className="max-w-2xl text-sm text-muted">
        Slide through likes, dislikes, saved links, and desks you saved from Brief. Liked stories keep their Why this matters note. Export and import move this history, including links.
      </p>
      {note ? <p className="text-sm text-fg">{note}</p> : null}
      <SectionStack page="history" reorder={false}>
      <Section id="links" label="Links">
      <HistoryLinks onFocus={setSelectedId} />
      </Section>
      <Section id="timeline" label="Timeline">
      <Panel title="Timeline" kicker="Drag the bar. Nearby moments fade.">
        {moments.length === 0 || !active || !copy ? (
          <Empty>Nothing is on the timeline yet. Like or dislike a story, save a link, or use Save to history on Brief.</Empty>
        ) : (
          <div className="grid gap-4">
            <div key={`${active.id}:${headlineIndex}`} className="history-pop mx-auto grid w-full max-w-xl gap-3" aria-live="polite">
              <article className="hud-card px-4 py-4 text-center">
                <p className="text-xs font-medium tracking-widest text-accent uppercase">{copy.kicker}</p>
                <h2 className="mt-2 text-[15px] leading-snug font-semibold text-fg">{copy.title}</h2>
                <p className="mt-1 text-sm text-muted">{copy.date}</p>
                {copy.url ? (
                  <a href={copy.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm">
                    {copy.linkLabel}
                  </a>
                ) : null}
              </article>
              <p className="text-center text-sm leading-relaxed text-muted">
                {copy.showWhy ? <span className="font-medium text-fg">Why this matters. </span> : null}
                {copy.caption}
              </p>
              {active.kind === "snapshot" && active.entry.markets.length > 0 ? (
                <>
                {/* 1.2.11 fix 10: these are the prices recorded when the entry was saved, not live quotes. */}
                <p className="text-center font-mono text-[10px] tracking-[0.14em] text-muted uppercase" data-history-quote-label>
                  Price at save time · {stamp(active.entry.at)}
                </p>
                <ul className="flex flex-wrap justify-center gap-2" aria-label="Prices at save time">
                  {active.entry.markets.map((quote) => (
                    <li key={quote.symbol} title={`${quote.symbol} price when this was saved`} className="hud-num rounded-[2px] border border-line px-2 py-1 text-[11px] text-fg">
                      {quote.symbol}{" "}
                      <span className="text-muted">{money(quote.price, quote.currency)}</span>{" "}
                      <span className={quote.changePct >= 0 ? "text-up" : "text-down"}>{pct(quote.changePct)}</span>
                    </li>
                  ))}
                </ul>
                </>
              ) : null}
              {headlineCount > 1 ? (
                <div className="flex items-center justify-center gap-2">
                  <Button tone="quiet" onClick={() => setHeadlineIndex((current) => (current - 1 + headlineCount) % headlineCount)}>
                    Previous
                  </Button>
                  <p className="text-xs text-muted">
                    Headline {headlineIndex + 1} of {headlineCount}
                  </p>
                  <Button tone="quiet" onClick={() => setHeadlineIndex((current) => (current + 1) % headlineCount)}>
                    Next
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="relative mx-auto h-16 w-full max-w-3xl overflow-hidden">
              <div className="absolute top-1/2 right-6 left-6 h-px bg-line" />
              {moments.map((moment, itemIndex) => {
                const distance = itemIndex - index;
                if (Math.abs(distance) > 4) return null;
                const opacity = distance === 0 ? 1 : Math.abs(distance) === 1 ? 0.72 : Math.abs(distance) === 2 ? 0.4 : 0.16;
                return (
                  <button
                    key={moment.id}
                    type="button"
                    aria-label={momentLabel(moment)}
                    aria-current={distance === 0 ? "true" : undefined}
                    onClick={() => setSelectedId(moment.id)}
                    className="history-fade absolute top-1/2 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                    data-hud-ok="timeline-dot"
                    style={{ left: `calc(50% + ${distance * 18}%)`, opacity, zIndex: distance === 0 ? 2 : 1 }}
                  >
                    <span
                      className={`block ${distance === 0 ? "size-3 rotate-45 border border-accent bg-[color-mix(in_srgb,var(--color-accent)_35%,transparent)] shadow-[0_0_8px_var(--color-accent)]" : moment.kind === "vote" && moment.vote.vote === -1 ? "size-1.5 bg-down" : "size-1.5 bg-muted"}`}
                    />
                  </button>
                );
              })}
            </div>
            <div>
              <input
                type="range"
                className="history-slider hud-range w-full"
                min={0}
                max={moments.length - 1}
                step={1}
                value={index}
                aria-label="Slide through history"
                aria-valuetext={`${copy.title}, ${copy.date}`}
                onChange={(event) => setSelectedId(moments[Number(event.target.value)]?.id ?? null)}
              />
              <div className="mt-1 flex justify-between text-xs text-muted">
                <span>{stamp(new Date(moments[0]?.at ?? 0).toISOString())}</span>
                <span>{stamp(new Date(moments[moments.length - 1]?.at ?? 0).toISOString())}</span>
              </div>
            </div>
          </div>
        )}
      </Panel>
      </Section>
      <Section id="desks" label="Saved desks">
      <Panel title="Saved desks" kicker="Brief, headlines, and prices, with the time you saved them">
        {timeline.length === 0 ? (
          <Empty>Save to history on Brief to pin a desk here.</Empty>
        ) : (
          <ul className="grid">
            {sortedEntries(timeline).map((entry) => {
              const inBrain = notes.some((item) => item.sourceTag === "timeline" && historyIdFromUrl(item.url) === entry.id);
              return (
                <li key={entry.id} className="border-b border-[color-mix(in_srgb,var(--color-line)_60%,transparent)] py-2.5 last:border-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <button type="button" className="hud-row min-w-0 flex-1 basis-60 !border-0 !px-1.5 !py-1" onClick={() => setSelectedId(`snap:${entry.id}`)}>
                      <p className="hud-num text-[12px] font-medium text-fg">{stamp(entry.at)}</p>
                      <p className="mt-1 line-clamp-2 text-sm text-muted">
                        {entry.brief.trim().split("\n").find((line) => line.trim())?.replace(/^#+\s*/, "") || "No brief was written."}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {entry.headlines.length} headline{entry.headlines.length === 1 ? "" : "s"} · {entry.markets.length} symbol
                        {entry.markets.length === 1 ? "" : "s"}
                      </p>
                    </button>
                    <div className="flex flex-wrap gap-1">
                      {entry.chat && entry.chat.length > 0 ? (
                        <Button
                          tone="ghost"
                          onClick={() => {
                            setBriefChat(entry.chat ?? []);
                            setView("chat");
                          }}
                        >
                          Open in chat
                        </Button>
                      ) : null}
                      <Button tone={inBrain ? "solid" : "ghost"} onClick={() => toggleTimelineBrain(entry)}>
                        {inBrain ? "In brain" : "Save to Brain"}
                      </Button>
                      <Button tone="quiet" onClick={() => removeTimeline(entry.id)}>
                        Remove
                      </Button>
                    </div>
                  </div>
                  <details className="mt-3 border-t border-line pt-3">
                    <summary className="cursor-pointer text-sm text-fg">Brief, headlines, and prices</summary>
                    {entry.brief ? (
                      <div className="mt-3">
                        <Markdown text={entry.brief} />
                      </div>
                    ) : (
                      <p className="mt-3 text-sm text-muted">No brief was written for this save.</p>
                    )}
                    {entry.headlines.length > 0 ? (
                      <ul className="mt-3 grid gap-3">
                        {entry.headlines.map((item) => (
                          <li key={item.url || item.title}>
                            <p className="text-sm font-medium text-fg">{item.title}</p>
                            <p className="text-xs text-muted">
                              {[item.source, item.publishedAt ? stamp(item.publishedAt) : ""].filter(Boolean).join(" · ")}
                            </p>
                            <div className="mt-1 text-sm leading-relaxed text-muted">
                              <p className="font-medium text-fg">Why this matters</p>
                              <KeptText text={item.why.trim() || "Not written yet."} />
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {entry.markets.length > 0 ? (
                      <>
                      <p className="mt-3 font-mono text-[10px] tracking-[0.14em] text-muted uppercase" data-history-quote-label>
                        Price at save time
                      </p>
                      <ul className="mt-1 flex flex-wrap gap-2" aria-label="Prices at save time">
                        {entry.markets.map((quote) => (
                          <li key={quote.symbol} className="text-xs text-fg">
                            {quote.symbol} {money(quote.price, quote.currency)}{" "}
                            <span className={quote.changePct >= 0 ? "text-up" : "text-down"}>{pct(quote.changePct)}</span>
                          </li>
                        ))}
                      </ul>
                      </>
                    ) : null}
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      </Section>
      {recoverableSnaps.length > 0 || recoverableLikes.length > 0 ? (
        <Section id="recover" label="In the brain">
        <Panel title="In the brain, not on the timeline" kicker="Removed here, still in Brain">
          <ul className="grid gap-2">
            {recoverableSnaps.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-fg">{item.title}</p>
                <Button
                  tone="ghost"
                  onClick={() => {
                    const entry = entryFromNote(item.body);
                    if (!entry) {
                      setNote("That brain note has no snapshot to restore.");
                      return;
                    }
                    restoreTimeline(entry);
                    setSelectedId(`snap:${entry.id}`);
                  }}
                >
                  Recover
                </Button>
              </li>
            ))}
            {recoverableLikes.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-fg">{item.title}</p>
                <Button
                  tone="ghost"
                  onClick={() => {
                    const vote = voteFromWhyNote(item);
                    if (!vote) return;
                    restoreNewsVote(vote);
                    setSelectedId(`vote:${vote.url}`);
                  }}
                >
                  Recover like
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
        </Section>
      ) : null}

      <Section id="votes" label="Likes and dislikes">
      <Panel title="Likes and dislikes" kicker="By date, then title. Select one to open it.">
        <div className="mb-3 flex flex-wrap gap-2">
          {(
            [
              ["all", "All"],
              ["liked", "Liked"],
              ["disliked", "Disliked"],
            ] as const
          ).map(([id, label]) => (
            <Chip key={id} active={filter === id} onClick={() => setFilter(id)}>
              {label}
            </Chip>
          ))}
        </div>
        {askError ? <p className="mb-3 text-sm text-down">{askError}</p> : null}
        {shownVotes.length === 0 ? (
          <Empty>No votes in this list. Thumbs on News are kept here.</Empty>
        ) : (
          <div className="grid gap-5">
            {voteGroups.map((group) => (
              <section key={group.label} className="grid gap-2">
                <h3 className="text-xs font-medium tracking-widest text-muted uppercase">{group.label}</h3>
                <ul className="grid gap-2">
                  {group.items.map((vote) => (
                    <VoteCard
                      key={vote.url}
                      vote={vote}
                      open={openVote === vote.url}
                      inBrain={notes.some((item) => item.url === vote.url && item.sourceTag === "why" && item.tags.includes("history"))}
                      asking={asking === vote.url}
                      onToggle={() => {
                        setOpenVote((current) => (current === vote.url ? null : vote.url));
                        setSelectedId(`vote:${vote.url}`);
                      }}
                      onPatch={(patch) => patchNewsVote(vote.url, patch)}
                      onRemove={() => removeNewsVote(vote.url)}
                      onBrain={() => toggleLikeBrain(vote)}
                      onAsk={() => void askWhy(vote)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Panel>
      </Section>
      </SectionStack>
    </div>
  );
}

function VoteCard({
  vote,
  open,
  inBrain,
  asking,
  onToggle,
  onPatch,
  onRemove,
  onBrain,
  onAsk,
}: {
  vote: NewsVote;
  open: boolean;
  inBrain: boolean;
  asking: boolean;
  onToggle: () => void;
  onPatch: (patch: Partial<Pick<NewsVote, "title" | "summary" | "why" | "vote">>) => void;
  onRemove: () => void;
  onBrain: () => void;
  onAsk: () => void;
}) {
  const [title, setTitle] = useState(vote.title);
  const [summary, setSummary] = useState(vote.summary);
  const [why, setWhy] = useState(vote.why ?? "");

  useEffect(() => {
    setTitle(vote.title);
    setSummary(vote.summary);
    setWhy(vote.why ?? "");
  }, [vote.url, vote.title, vote.summary, vote.why]);

  const when = voteWhen(vote);

  return (
    <li className="border-b border-[color-mix(in_srgb,var(--color-line)_60%,transparent)] last:border-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={`hud-row flex items-start gap-2 !border-0 !px-1.5 ${open ? "hud-row--on" : ""}`}
      >
        {vote.vote === 1 ? <ThumbsUp className="mt-0.5 size-4 shrink-0 fill-current text-accent" /> : <ThumbsDown className="mt-0.5 size-4 shrink-0 fill-current text-down" />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-fg">{vote.title || "Untitled story"}</span>
          <span className="block text-xs text-muted">
            {[when ? stamp(when) : "", vote.source].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>
      {open ? (
        <div className="border-t border-line px-3 py-3">
          <div className="flex flex-wrap gap-1">
            <Button tone="quiet" onClick={() => onPatch({ vote: vote.vote === 1 ? -1 : 1 })}>
              {vote.vote === 1 ? "Mark down" : "Mark up"}
            </Button>
            {vote.vote === 1 ? (
              <Button tone={inBrain ? "solid" : "ghost"} onClick={onBrain}>
                {inBrain ? "In brain" : "Save to Brain"}
              </Button>
            ) : null}
            <Button tone="quiet" onClick={onRemove}>
              Delete
            </Button>
          </div>
          <label className="mt-3 grid gap-1 text-xs text-muted">
            Headline
            <TextInput value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => onPatch({ title })} />
          </label>
          <label className="mt-2 grid gap-1 text-xs text-muted">
            Summary
            <TextArea rows={2} value={summary} onChange={(event) => setSummary(event.target.value)} onBlur={() => onPatch({ summary })} />
          </label>
          {vote.vote === 1 ? (
            <div className="mt-3">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-fg">Why this matters</p>
                <Button tone="ghost" onClick={onAsk} disabled={asking}>
                  {asking ? "Asking…" : why.trim() ? "Rewrite" : "Write with model"}
                </Button>
              </div>
              <TextArea rows={4} aria-label="Why this matters" value={why} onChange={(event) => setWhy(event.target.value)} onBlur={() => onPatch({ why })} />
            </div>
          ) : vote.why?.trim() ? (
            <div className="mt-3 text-sm leading-relaxed text-muted">
              <p className="font-medium text-fg">Why this matters</p>
              <KeptText text={vote.why} />
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted">
            Saved {stamp(vote.at)}
            {vote.publishedAt ? ` · Published ${stamp(vote.publishedAt)}` : ""}
          </p>
          {vote.url ? (
            <a href={vote.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs">
              Open article
            </a>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function voteWhen(vote: NewsVote): string {
  if (vote.publishedAt && !Number.isNaN(Date.parse(vote.publishedAt))) return vote.publishedAt;
  return vote.at;
}

function voteDay(vote: NewsVote): number {
  const parsed = Date.parse(voteWhen(vote));
  if (!Number.isFinite(parsed)) return 0;
  const day = new Date(parsed);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
}

function groupVotes(votes: NewsVote[]): { label: string; items: NewsVote[] }[] {
  const groups: { label: string; items: NewsVote[] }[] = [];
  for (const vote of votes) {
    const day = voteDay(vote);
    const label = day ? new Date(day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "No date";
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(vote);
    else groups.push({ label, items: [vote] });
  }
  return groups;
}

function buildMoments(votes: NewsVote[], timeline: TimelineEntry[], links: SavedLink[]): Moment[] {
  const items: Moment[] = [
    ...votes.map((vote) => ({ id: `vote:${vote.url}`, at: Date.parse(vote.at) || 0, kind: "vote" as const, vote })),
    ...timeline.map((entry) => ({ id: `snap:${entry.id}`, at: Date.parse(entry.at) || 0, kind: "snapshot" as const, entry })),
    ...links.map((link) => ({ id: `link:${link.id}`, at: Date.parse(link.at) || 0, kind: "link" as const, link })),
  ];
  items.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return items;
}

function focusCopy(moment: Moment, headlineIndex: number): { kicker: string; title: string; date: string; url: string; caption: string; showWhy: boolean; linkLabel: string } {
  if (moment.kind === "link") {
    const note = moment.link.note.trim();
    return {
      kicker: linkKindLabel(moment.link.kind),
      title: moment.link.title || "Saved link",
      date: stamp(moment.link.at),
      url: moment.link.url,
      caption: note || "No note yet.",
      showWhy: moment.link.kind === "article" && Boolean(note),
      linkLabel: "Open link",
    };
  }
  if (moment.kind === "vote") {
    const liked = moment.vote.vote === 1;
    const why = (moment.vote.why ?? "").trim();
    return {
      kicker: liked ? "Liked" : "Disliked",
      title: moment.vote.title || "Untitled story",
      date: stamp(moment.vote.at),
      url: moment.vote.url,
      caption: liked ? why || "Not written yet." : why || moment.vote.summary || "You marked this down.",
      showWhy: liked || Boolean(why),
      linkLabel: "Open article",
    };
  }
  const headline = moment.entry.headlines[headlineIndex] ?? moment.entry.headlines[0];
  if (headline) {
    return {
      kicker: "Saved from Brief",
      title: headline.title,
      date: stamp(moment.entry.at),
      url: headline.url,
      caption: headline.why.trim() || "Not written yet.",
      showWhy: true,
      linkLabel: "Open article",
    };
  }
  const line = moment.entry.brief.trim().split("\n").find((item) => item.trim())?.replace(/^#+\s*/, "") || "Desk snapshot";
  return {
    kicker: "Saved from Brief",
    title: line.slice(0, 140),
    date: stamp(moment.entry.at),
    url: "",
    caption: moment.entry.brief.trim().slice(0, 320) || "No brief was written.",
    showWhy: false,
    linkLabel: "Open article",
  };
}

function momentLabel(moment: Moment): string {
  if (moment.kind === "vote") return `${moment.vote.vote === 1 ? "Liked" : "Disliked"}: ${moment.vote.title}`;
  if (moment.kind === "link") return `${linkKindLabel(moment.link.kind)}: ${moment.link.title}`;
  return `Saved desk ${stamp(moment.entry.at)}`;
}

function sortedEntries(entries: TimelineEntry[]): TimelineEntry[] {
  return [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function stamp(iso: string): string {
  return stampET(iso);
}
