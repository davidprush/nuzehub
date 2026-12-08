import { useEffect, useState } from "react";
import { hazardContext } from "@/lib/desk/hazard-sources";
import { allEvents, useHazards } from "@/lib/desk/hazard-store";

/** Live natural-hazard context for the model (from the GEO feeds already loaded on this desk). */
function withHazards(text: string): string {
  const hz = useHazards.getState();
  return hz.loadedAt ? `${text}\n\n${hazardContext(allEvents(hz.results, "7d"))}` : text;
}
import { Bookmark, Brain, Download, Lightbulb, Save } from "lucide-react";
import { useBrain } from "@/lib/brain/store";
import { AiControls } from "@/components/desk/ai-controls";
import { Markdown } from "@/components/desk/markdown";
import { askTask } from "@/lib/desk/ai";
import { deskSnapshot } from "@/lib/desk/desk-context";
import { formatHits, searchQueries, searchRequest, searchWeb, withSources, withoutSearchFence, type SearchHit } from "@/lib/desk/live-search";
import { rankStories } from "@/lib/desk/rank";
import { useDesk } from "@/lib/desk/store";
import type { ChatTurn, Quote, Story } from "@/lib/desk/types";
import { Button, IconButton, Panel } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { openTarget } from "@/components/hud/use-nav-landing";
import { useUi } from "@/lib/desk/ui-store";
import { cloudReady } from "@/lib/desk/ai-route";
import { installedModelFor, isLocalEngineUrl } from "@/lib/desk/model-advice";

export function Chat({ stories, quotes }: { stories: Story[]; quotes: Quote[] }) {
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const cloudKeys = useUi((s) => s.cloudKeys);
  const cloudOn = cloudReady(prefs, cloudKeys);
  const model = useDesk((s) => s.model);
  const brief = useDesk((s) => s.brief);
  const tasks = useDesk((s) => s.tasks);
  const events = useDesk((s) => s.events);
  const ideas = useDesk((s) => s.ideas);
  const alerts = useDesk((s) => s.alerts);
  const watchlist = useDesk((s) => s.watchlist);
  const mapPins = useDesk((s) => s.mapPins) ?? [];
  const mapArchive = useDesk((s) => s.mapArchive) ?? [];
  const timeline = useDesk((s) => s.timeline) ?? [];
  const savedLinks = useDesk((s) => s.savedLinks) ?? [];
  const clippings = useDesk((s) => s.clippings) ?? [];
  const quoteNotes = useDesk((s) => s.quoteNotes) ?? [];
  const votes = useDesk((s) => s.newsVotes) ?? [];
  const xAccount = useDesk((s) => s.xAccount);
  const briefChat = useDesk((s) => s.briefChat);
  const setBriefChat = useDesk((s) => s.setBriefChat);
  const notes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const removeNote = useBrain((s) => s.removeNote);
  const chatLogs = useDesk((s) => s.chatLogs) ?? [];
  const saveChatLog = useDesk((s) => s.saveChatLog);
  const removeChatLog = useDesk((s) => s.removeChatLog);
  const addTimeline = useDesk((s) => s.addTimeline);
  const removeTimeline = useDesk((s) => s.removeTimeline);
  const addIdea = useDesk((s) => s.addIdea);
  const removeIdea = useDesk((s) => s.removeIdea);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [searchNote, setSearchNote] = useState<string | null>(null);

  const listed = model.models;
  // 1.2.11 fix 3: a saved model that the engine does not list is replaced by an installed one (installedModelFor).
  const activeModel = installedModelFor(prefs.llmModel, listed);
  const modelOptions = listed.length ? listed : prefs.llmModel.trim() ? [prefs.llmModel] : [];
  useEffect(() => {
    if (listed.length && activeModel && activeModel !== prefs.llmModel && isLocalEngineUrl(prefs.llmBaseUrl)) patchPrefs({ llmModel: activeModel });
  }, [listed, activeModel, prefs.llmModel, prefs.llmBaseUrl, patchPrefs]);
  const ranked = rankStories(stories, prefs, "7", Date.now(), votes).slice(0, 12);

  function snapshot() {
    return withHazards(deskSnapshot({
      prefs,
      brief: brief?.text ?? "",
      tasks,
      events,
      ideas,
      alerts,
      watchlist,
      stories: ranked,
      quotes,
      mapPins,
      mapArticles: mapArchive,
      timeline,
      savedLinks,
      clippings,
      quoteNotes,
      votes,
      notes,
      xHandle: xAccount?.handle ?? "",
    }));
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
    } catch (reason) {
      setSearchNote(reason instanceof Error ? reason.message : "Live search failed.");
      return [];
    }
  }

  async function send() {
    const asked = question.trim();
    if (!asked || pending) return;
    setQuestion("");
    setPending(true);
    setError(null);
    setDraft("");
    const chosen = installedModelFor(useDesk.getState().prefs.llmModel, useDesk.getState().model.models);
    const hits =
      prefs.liveSearch === false
        ? []
        : await pullSearch(searchQueries({ topics: prefs.topics, headlines: ranked.slice(0, 2).map((story) => story.title), symbols: [], question: asked }));
    const askedWithSearch = hits.length ? `${asked}\n\nLive search results. Keep each URL you use:\n${formatHits(hits)}` : asked;
    const history = briefChat.slice(-16).map((turn) => ({ role: turn.role, content: turn.content }));
    const turns = [...history, { role: "user" as const, content: `Question: ${askedWithSearch}\n\nDesk snapshot, background only. Do not recite it unless the question asks for it.\n${snapshot()}` }];
    const result = await askTask(prefs, "briefChat", askedWithSearch, { turns, model: chosen, onDelta: setDraft });
    if (!result.ok) {
      setPending(false);
      setError(result.error);
      setBriefChat([...briefChat, { role: "user", content: asked }]);
      return;
    }
    const extra = prefs.liveSearch === false ? [] : searchRequest(result.text);
    if (extra.length) {
      const more = await pullSearch(extra);
      const follow = [
        ...turns,
        { role: "assistant" as const, content: withoutSearchFence(result.text) || "Searching." },
        {
          role: "user" as const,
          content: `Further live results:\n${formatHits(more) || "- none"}\n\nAnswer the question now. Do not emit a search fence. Keep markdown links.`,
        },
      ];
      setDraft("");
      const second = await askTask(prefs, "briefChat", asked, { turns: follow, model: chosen, onDelta: setDraft });
      setPending(false);
      setDraft("");
      if (!second.ok) {
        setError(second.error);
        setBriefChat([...briefChat, { role: "user", content: asked }]);
        return;
      }
      setBriefChat([...briefChat, { role: "user", content: asked }, { role: "assistant", content: withSources(withoutSearchFence(second.text), more) }]);
      return;
    }
    setPending(false);
    setDraft("");
    setBriefChat([...briefChat, { role: "user", content: asked }, { role: "assistant", content: withSources(withoutSearchFence(result.text), hits) }]);
  }

  function toggleBrain(clean: ChatTurn[], body: string, on: boolean) {
    const existing = notes.find((item) => item.sourceTag === "chat" && item.body.trim() === body);
    if (on && existing) {
      removeNote(existing.id);
      return;
    }
    void capture({
      title: `Chat · ${chatTitle(clean)}`,
      body,
      sourceKind: "markdown",
      sourceTag: "chat",
      para: "resources",
      tags: ["chat"],
    });
  }

  function toggleHistory(clean: ChatTurn[], body: string, on: boolean) {
    const key = JSON.stringify(clean);
    const existing = timeline.find((entry) => JSON.stringify(cleanTurns(entry.chat ?? [])) === key);
    if (on && existing) {
      removeTimeline(existing.id);
      return;
    }
    addTimeline({ brief: body, headlines: [], markets: [], chat: clean });
  }

  function toggleIdea(clean: ChatTurn[], body: string, on: boolean) {
    const existing = ideas.find((idea) => idea.sourceUrl === "chat" && idea.body.trim() === body);
    if (on && existing) {
      removeIdea(existing.id);
      return;
    }
    addIdea({ kind: "blog", title: chatTitle(clean), body, sourceUrl: "chat" });
  }

  function actionsFor(turns: ChatTurn[]) {
    const clean = cleanTurns(turns);
    const body = transcriptOf(clean);
    const key = JSON.stringify(clean);
    const inBrain = notes.some((item) => item.sourceTag === "chat" && item.body.trim() === body);
    const inHistory = timeline.some((entry) => JSON.stringify(cleanTurns(entry.chat ?? [])) === key && key !== "[]");
    const inIdeas = ideas.some((idea) => idea.sourceUrl === "chat" && idea.body.trim() === body);
    const saved = chatLogs.some((log) => JSON.stringify(log.turns) === key);
    const disabled = clean.length === 0;
    return (
      <div className="flex items-center gap-1">
        <IconButton label="Download" disabled={disabled} onClick={() => downloadChat(clean)}>
          <Download className="size-4" />
        </IconButton>
        <IconButton label={inBrain ? "In brain" : "Save to brain"} pressed={inBrain} disabled={disabled} onClick={() => toggleBrain(clean, body, inBrain)}>
          <Brain className={`size-4 ${inBrain ? "fill-current" : ""}`} />
        </IconButton>
        <IconButton label={inHistory ? "In history" : "Save to history"} pressed={inHistory} disabled={disabled} onClick={() => toggleHistory(clean, body, inHistory)}>
          <Bookmark className={`size-4 ${inHistory ? "fill-current" : ""}`} />
        </IconButton>
        <IconButton label={inIdeas ? "In ideas" : "Start an idea"} pressed={inIdeas} disabled={disabled} onClick={() => toggleIdea(clean, body, inIdeas)}>
          <Lightbulb className={`size-4 ${inIdeas ? "fill-current" : ""}`} />
        </IconButton>
        <IconButton label={saved ? "Saved on this page" : "Save chat"} pressed={saved} disabled={disabled} onClick={() => saveChatLog(clean)}>
          <Save className={`size-4 ${saved ? "fill-current" : ""}`} />
        </IconButton>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">On this desk</p>
          <h1 className="text-2xl font-semibold tracking-tight">Chat</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Ask a question and the reply stays with the conversation. The desk is background, used only when the question needs it.
            {prefs.liveSearch === false ? " Live search is off." : " Live search stays on this machine and keeps links."}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {briefChat.length > 0 ? actionsFor(briefChat) : null}
          <Button tone="quiet" onClick={() => setBriefChat([])} disabled={pending || briefChat.length === 0}>
            Clear
          </Button>
        </div>
      </div>
      <SectionStack page="chat" reorder={false}>
      <Section id="model" label="Model">
      <div className="grid gap-2">
        <label className="text-sm text-muted" htmlFor="chat-model">
          Model
        </label>
        {modelOptions.length > 0 ? (
          <select
            id="chat-model"
            value={activeModel}
            onChange={(event) => patchPrefs({ llmModel: event.target.value })}
            className="hud-input hud-input--select w-full"
          >
            {modelOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-sm text-muted">
            {prefs.llmModel.trim() ? `Using ${prefs.llmModel}. ` : "No model is selected. "}
            <button type="button" className="hud-btn hud-btn--link" onClick={() => openTarget({ view: "settings", section: "model" })}>
              Check model in Settings
            </button>{" "}
            to load the list, then pick one here.
          </p>
        )}
        {modelOptions.length > 0 ? (
          <p className="text-sm text-muted">
            Same list as Settings.{" "}
            <button type="button" className="hud-btn hud-btn--link" onClick={() => openTarget({ view: "settings", section: "model" })}>
              Check model
            </button>{" "}
            if a model you installed is missing.
          </p>
        ) : null}
      </div>
      </Section>
      <Section id="told" label="What the chat model is told">
      {prefs.showChatModel !== true ? (
        <div className="flex justify-end">
          <Button tone="quiet" onClick={() => patchPrefs({ showChatModel: true })}>
            Show what the chat model is told
          </Button>
        </div>
      ) : (
        <AiControls
          tasks={["briefChat"]}
          title="What the chat model is told"
          kicker="This instruction shapes the reply. The desk snapshot is still attached with each question, as background."
          action={
            <Button tone="quiet" onClick={() => patchPrefs({ showChatModel: false })}>
              Hide
            </Button>
          }
        />
      )}
      </Section>
      <Section id="thread" label="Conversation">
      <div className="grid gap-4">
      {searchNote ? <p className="text-sm text-muted">{searchNote}</p> : null}
        {briefChat.length === 0 && !draft ? (
          <p className="max-w-xl text-sm text-muted">
            Ask about a story, a price, a note, the map, or the brief. Replies come from your local model, or from a cloud provider only if you turned one on in Settings → AI model.
          </p>
        ) : (
          <ul className="grid gap-4">
            {briefChat.map((turn, index) => (
              <li key={`${turn.role}-${index}`} className={turn.role === "user" ? "justify-self-end max-w-3xl" : "max-w-3xl"}>
                {turn.role === "assistant" ? (
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium tracking-widest text-muted uppercase">Model</p>
                    {actionsFor(answerSlice(briefChat, index))}
                  </div>
                ) : (
                  <p className="text-xs font-medium tracking-widest text-muted uppercase">You</p>
                )}
                {turn.role === "assistant" ? (
                  <Markdown text={turn.content} />
                ) : (
                  <p className="text-sm whitespace-pre-wrap">{visibleQuestion(turn.content)}</p>
                )}
              </li>
            ))}
            {draft ? (
              <li className="max-w-3xl">
                <p className="text-xs font-medium tracking-widest text-muted uppercase">Model</p>
                <Markdown text={draft} />
              </li>
            ) : null}
          </ul>
        )}
        {error ? <p className="text-sm text-down">{error}</p> : null}
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="Ask about any page on this desk"
            className="hud-input hud-input--area min-h-24 w-full"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button tone="solid" type="submit" disabled={pending || !question.trim() || (!prefs.llmModel.trim() && !cloudOn)}>
              {pending ? "Asking…" : "Send"}
            </Button>
            <p className="text-xs text-muted">Enter sends. Shift+Enter adds a line. Icons on an answer keep that question and reply. Icons beside Clear keep the whole thread.</p>
          </div>
        </form>
      </div>
      </Section>
      <Section id="logs" label="Saved chats">
      <Panel title="Saved chats" kicker="Restore a thread on this page">
        {chatLogs.length === 0 ? (
          <p className="text-sm text-muted">Nothing saved here yet. The save icon keeps a thread on this page. Save to history keeps it on the timeline, and Open in chat brings it back.</p>
        ) : (
          <ul className="grid gap-3">
            {chatLogs.map((log) => (
              <li key={log.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-line p-3">
                <div>
                  <p className="text-sm font-medium text-fg">{log.title}</p>
                  <p className="mt-1 text-xs text-muted">
                    {new Date(log.at).toLocaleString()} · {log.turns.length} turn{log.turns.length === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button tone="ghost" onClick={() => setBriefChat(log.turns)}>
                    Restore
                  </Button>
                  <Button tone="quiet" onClick={() => removeChatLog(log.id)}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      </Section>
      </SectionStack>
    </div>
  );
}

function visibleQuestion(content: string): string {
  if (!content.startsWith("Desk context:") && !content.startsWith("This is the current NuzeHub")) return content;
  const question = content.match(/\nQuestion:\s*([\s\S]+)$/);
  if (!question?.[1]) return content;
  return question[1].replace(/\n\nLive search results[\s\S]*$/, "").trim();
}

function cleanTurns(turns: ChatTurn[]): ChatTurn[] {
  return turns
    .filter((turn) => (turn.role === "user" || turn.role === "assistant") && turn.content.trim())
    .slice(-80)
    .map((turn) => ({ role: turn.role, content: turn.content }));
}

function answerSlice(turns: ChatTurn[], index: number): ChatTurn[] {
  const answer = turns[index];
  if (!answer || answer.role !== "assistant") return [];
  for (let i = index - 1; i >= 0; i -= 1) {
    const prior = turns[i];
    if (prior?.role === "user") return [prior, answer];
  }
  return [answer];
}

function transcriptOf(turns: ChatTurn[]): string {
  return turns
    .map((turn) => `## ${turn.role === "user" ? "You" : "Model"}\n\n${turn.role === "user" ? visibleQuestion(turn.content) : turn.content.trim()}`)
    .join("\n\n");
}

function chatTitle(turns: ChatTurn[]): string {
  const first = turns.find((turn) => turn.role === "user")?.content ?? turns[0]?.content ?? "Chat";
  return visibleQuestion(first).replace(/\s+/g, " ").trim().slice(0, 80) || "Chat";
}

function downloadChat(turns: ChatTurn[]) {
  const blob = new Blob([transcriptOf(turns)], { type: "text/markdown" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `nuzehub-chat-${new Date().toISOString().slice(0, 10)}.md`;
  link.click();
  URL.revokeObjectURL(href);
}
