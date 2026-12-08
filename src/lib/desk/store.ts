import { create } from "zustand";
import { persist } from "zustand/middleware";
import { migrateDeskStorage } from "@/lib/brand";
import { DEFAULT_PREFS, DEFAULT_WATCHLIST, SYMBOL_PATTERN, isLegacyWatchlist, starterTasks, topicsOrDefault, withCatalogSources, withCatalogTopics } from "@/lib/desk/defaults";
import { readTimeline, readVotes } from "@/lib/desk/history";
import { readSavedLink, readSavedLinks } from "@/lib/desk/links";
import { readMapSnapshot, readPlacements } from "@/lib/desk/map-file";
import { readXAccount } from "@/lib/desk/x";
import { canManageHost } from "@/lib/host/mode";
import { DEFAULT_LOOK_SIG, stampLook } from "@/lib/desk/look-sync";
import type {
  CalEvent,
  ChatLog,
  ChatTurn,
  FocusSession,
  Idea,
  LinkKind,
  MapArticle,
  MapPin,
  MapPlacement,
  ModelStatus,
  NewsClipping,
  NewsVote,
  PreferenceExample,
  Prefs,
  Automation,
  AutomationNotice,
  PriceAlert,
  Recurrence,
  SavedBrief,
  SavedLink,
  Task,
  TaskPriority,
  TimelineEntry,
  TimelineHeadline,
  TimelineQuote,
  ViewId,
  XAccount,
} from "@/lib/desk/types";
import {
  isThemeId,
  liftTheme,
  readAppearance,
  readFont,
  readGlass,
  readInk,
  readShade,
  type Appearance,
  type FontName,
  type Glass,
  type Ink,
  type Shade,
  type ThemeId,
} from "@/lib/desk/theme";
import { readAutomations } from "@/lib/desk/automate";
import { isTaskDone, uid } from "@/lib/desk/time";
import { liveNotices, readClearedAt } from "@/lib/desk/notices";

type Snapshot = {
  version: 1;
  prefs: Prefs;
  tasks: Task[];
  events: CalEvent[];
  ideas: Idea[];
  alerts: PriceAlert[];
  appearance: Appearance;
  darkTheme: ThemeId;
  lightTheme: ThemeId;
  font: FontName;
  ink: Ink;
  shade: Shade;
  glass: Glass;
  watchlist: string[];
  marketPins: string[];
  brief: SavedBrief;
  clippings: NewsClipping[];
  quoteNotes: NewsClipping[];
  newsVotes: NewsVote[];
  timeline: TimelineEntry[];
  savedLinks: SavedLink[];
  xAccount: XAccount | null;
  mapPins: MapPin[];
  mapPlacements: MapPlacement[];
  mapArchive: MapArticle[];
  preferences: PreferenceExample[];
  automations: Automation[];
  automationNotices: AutomationNotice[];
  /** "Clear all" watermark: notices fired at or before this time stay cleared on every tab and device. */
  automationNoticesClearedAt: string | null;
};

type DeskState = Snapshot & {
  /** Time (ms) of the latest explicit look choice; the newer choice wins over the host copy (1.2.6). */
  lookAt?: number;
  /** Signature of the look this desk last tracked; a mismatch means a choice made outside the setters. */
  lookSig?: string;
  view: ViewId;
  model: ModelStatus;
  setView: (view: ViewId) => void;
  setAppearance: (appearance: Appearance) => void;
  setDarkTheme: (theme: ThemeId) => void;
  setLightTheme: (theme: ThemeId) => void;
  setFont: (font: FontName) => void;
  setInk: (ink: Ink) => void;
  setShade: (shade: Shade) => void;
  setGlass: (glass: Glass) => void;
  setModel: (model: ModelStatus) => void;
  patchPrefs: (patch: Partial<Prefs>) => void;
  focus: FocusSession | null;
  startFocus: (minutes: number, task?: { id: string; title: string }) => void;
  stopFocus: () => void;
  addTask: (title: string, recurrence: Recurrence, extra?: { priority?: TaskPriority; due?: string | null }) => void;
  patchTask: (id: string, patch: Partial<Pick<Task, "priority" | "due">>) => void;
  toggleTask: (id: string) => void;
  removeTask: (id: string) => void;
  moveTask: (id: string, dir: -1 | 1) => void;
  reorderTasks: (fromId: string, toId: string) => void;
  setTaskOrder: (tasks: Task[]) => void;
  addEvent: (event: Omit<CalEvent, "id">) => void;
  removeEvent: (id: string) => void;
  importEvents: (events: CalEvent[]) => void;
  clearEvents: () => void;
  addIdea: (idea: Omit<Idea, "id" | "createdAt" | "rating" | "saved">) => string;
  setIdeaBody: (id: string, body: string) => void;
  rateIdea: (id: string, rating: -1 | 0 | 1) => void;
  toggleSaveIdea: (id: string) => void;
  removeIdea: (id: string) => void;
  addSymbol: (symbol: string) => boolean;
  removeSymbol: (symbol: string) => void;
  pinSymbol: (symbol: string) => void;
  unpinSymbol: (symbol: string) => void;
  addAlert: (alert: Omit<PriceAlert, "id">) => void;
  removeAlert: (id: string) => void;
  addAutomation: (automation: Automation) => void;
  patchAutomation: (id: string, patch: Partial<Automation>) => void;
  removeAutomation: (id: string) => void;
  addAutomationNotice: (notice: Omit<AutomationNotice, "id" | "at">) => void;
  dismissAutomationNotice: (id: string) => void;
  /** Clears every notice (synced to the host) and returns what was cleared plus the previous watermark, for Undo. */
  clearAutomationNotices: () => { cleared: AutomationNotice[]; previousClearedAt: string | null };
  /** Undo for clearAutomationNotices: puts the cleared notices back alongside any that fired since. */
  restoreAutomationNotices: (cleared: AutomationNotice[], previousClearedAt: string | null) => void;
  setBrief: (text: string) => void;
  addClipping: (clipping: NewsClipping) => void;
  removeClipping: (url: string) => void;
  addQuoteNote: (note: NewsClipping) => void;
  removeQuoteNote: (url: string) => void;
  setNewsVote: (vote: {
    url: string;
    title: string;
    summary: string;
    vote: 1 | -1;
    why?: string;
    source?: string;
    publishedAt?: string | null;
  }) => void;
  patchNewsVote: (url: string, patch: Partial<Pick<NewsVote, "title" | "summary" | "why" | "vote" | "source" | "publishedAt">>) => void;
  removeNewsVote: (url: string) => void;
  restoreNewsVote: (vote: NewsVote) => boolean;
  addTimeline: (entry: { brief: string; headlines: TimelineHeadline[]; markets: TimelineQuote[]; chat?: ChatTurn[] }) => string;
  removeTimeline: (id: string) => void;
  restoreTimeline: (entry: TimelineEntry) => boolean;
  exportHistory: () => {
    kind: "nuzehub-history";
    version: 2;
    exportedAt: string;
    timeline: TimelineEntry[];
    votes: NewsVote[];
    links: SavedLink[];
  };
  importHistory: (raw: unknown) => string | null;
  addPreference: (input: {
    task: PreferenceExample["task"];
    aspect: PreferenceExample["aspect"];
    verdict: PreferenceExample["verdict"];
    note: string;
    prompt: string;
    output: string;
  }) => void;
  removePreference: (id: string) => void;
  addSavedLink: (link: { url: string; title: string; kind: LinkKind; note?: string; author?: string }) => string | null;
  patchSavedLink: (id: string, patch: Partial<Pick<SavedLink, "title" | "note" | "kind" | "author">>) => void;
  removeSavedLink: (id: string) => void;
  restoreSavedLink: (link: SavedLink) => boolean;
  setXAccount: (account: { handle: string; name?: string }) => string | null;
  clearXAccount: () => void;
  addMapPin: (pin: { lon: number; lat: number; title?: string; note?: string }) => string;
  patchMapPin: (id: string, patch: Partial<Pick<MapPin, "title" | "note">>) => void;
  removeMapPin: (id: string) => void;
  setMapPlacement: (url: string, countryId: string) => void;
  importMap: (raw: unknown) => string | null;
  exportMap: () => {
    kind: "nuzehub-map";
    version: 1;
    exportedAt: string;
    id: string;
    at: string;
    pins: MapPin[];
    placements: MapPlacement[];
    articles: MapArticle[];
  };
  adoptNewsTopics: () => boolean;
  adoptWatchlist: () => boolean;
  adoptCollapsedPanels: () => boolean;
  adoptHud: () => boolean;
  briefChat: ChatTurn[];
  setBriefChat: (turns: ChatTurn[]) => void;
  chatLogs: ChatLog[];
  saveChatLog: (turns: ChatTurn[]) => string;
  removeChatLog: (id: string) => void;
  exportSnapshot: () => Snapshot;
  importSnapshot: (raw: unknown) => string | null;
  exportSettings: () => Record<string, unknown>;
  importSettings: (raw: unknown) => string | null;
};

const idleModel: ModelStatus = {
  state: "idle",
  detail: "Not checked yet. Briefs run only when you ask, and only at the address you set.",
  checkedAt: null,
  models: [],
};

const LEGACY_BRIEF_INSTRUCTION =
  "Write a morning or evening brief in markdown. Separate the day, what deserves attention, and what can wait. Do not add stories that are not listed.";
const LEGACY_BRIEF_CHAT_INSTRUCTION =
  "Answer only from the desk context and the written brief in the user message. If it is not there, say so.";
const PREVIOUS_BRIEF_CHAT_INSTRUCTION =
  "Answer from the desk context, the written brief, and any live search results in the user message. If a current fact is missing, reply with only a ```search fence containing one query per line. Otherwise answer in markdown and keep a markdown link for every story or search result you rely on. If it is not in the context or the results, say so.";
const PREVIOUS_BRIEF_INSTRUCTION =
  "Write an in-depth desk brief in markdown. Do not aim for a word count and do not stop early. Order the principal topics by the weights above and spend more of the brief on the higher weights. Under each topic, summarize the leading stories: what happened, why it matters, and which other loaded stories it connects to. Stories kept from News include the article read from the link. Use that article for what happened and why it matters, and keep its link. If the item says the article could not be read, say so. Then name the likely connections between those narratives and the market quotes, symbol by symbol. If a move has no loaded story behind it, say so. When live search results are present, use them for what the desk feeds do not already say, and keep each result's link. Every story or search result you rely on must stay as a markdown link so the reader can open the source. Do not invent prices, filings, quotes, or sources. If a fact is not in the desk context or the search results, say it was not in front of you. If you still need one missing current fact, reply with only a ```search fence containing one query per line and nothing else. Otherwise write the brief now.";

function readPreferences(raw: unknown): PreferenceExample[] {
  if (!Array.isArray(raw)) return [];
  const aspects = new Set(["freshness", "sources", "markets", "topics", "other"]);
  const items: PreferenceExample[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const item = row as Partial<PreferenceExample>;
    if (item.task !== "brief" && item.task !== "briefChat") continue;
    if (item.verdict !== "up" && item.verdict !== "down") continue;
    if (typeof item.output !== "string" || !item.output.trim()) continue;
    const aspect = aspects.has(String(item.aspect)) ? (item.aspect as PreferenceExample["aspect"]) : "other";
    items.push({
      id: typeof item.id === "string" && item.id ? item.id : uid(),
      at: typeof item.at === "string" ? item.at : new Date().toISOString(),
      task: item.task,
      aspect,
      verdict: item.verdict,
      note: typeof item.note === "string" ? item.note.slice(0, 1000) : "",
      prompt: typeof item.prompt === "string" ? item.prompt.slice(0, 500) : "",
      output: item.output,
    });
  }
  return items.slice(0, 40);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

migrateDeskStorage();

export const useDesk = create<DeskState>()(
  persist(
    (set, get) => ({
      version: 1,
      prefs: DEFAULT_PREFS,
      tasks: starterTasks(),
      events: [],
      ideas: [],
      alerts: [],
      appearance: "dark",
      darkTheme: "hud",
      lightTheme: "primer",
      font: "system",
      ink: "theme",
      shade: "flat",
      glass: "solid",
      lookAt: 0,
      lookSig: DEFAULT_LOOK_SIG,
      watchlist: DEFAULT_WATCHLIST,
      marketPins: [],
      brief: null,
      clippings: [],
      quoteNotes: [],
      newsVotes: [],
      timeline: [],
      savedLinks: [],
      xAccount: null,
      mapPins: [],
      mapPlacements: [],
      mapArchive: [],
      preferences: [],
      automations: [],
      automationNotices: [],
      automationNoticesClearedAt: null,
      briefChat: [],
      chatLogs: [],
      view: "ops",
      model: idleModel,
      focus: null,
      startFocus: (minutes, task) =>
        set({
          focus: {
            taskId: task?.id ?? null,
            label: task?.title?.trim() || "Focus",
            endsAt: Date.now() + Math.max(1, minutes) * 60_000,
          },
        }),
      stopFocus: () => set({ focus: null }),
      setView: (view) => set({ view }),
      setAppearance: (appearance) => set(stampLook(get(), { appearance }, Date.now())),
      setDarkTheme: (darkTheme) => set(stampLook(get(), { darkTheme }, Date.now())),
      setLightTheme: (lightTheme) => set(stampLook(get(), { lightTheme }, Date.now())),
      setFont: (font) => set(stampLook(get(), { font }, Date.now())),
      setInk: (ink) => set(stampLook(get(), { ink }, Date.now())),
      setShade: (shade) => set(stampLook(get(), { shade }, Date.now())),
      setGlass: (glass) => set(stampLook(get(), { glass }, Date.now())),
      setModel: (model) => set({ model }),
      patchPrefs: (patch) => {
        const current = get().prefs;
        const next = { ...current, ...patch };
        if (!canManageHost()) next.llmBaseUrl = current.llmBaseUrl;
        set({ prefs: next });
      },
      addTask: (title, recurrence, extra) => {
        const trimmed = title.trim();
        if (!trimmed) return;
        set({
          tasks: [
            {
              id: uid(),
              title: trimmed,
              notes: "",
              recurrence,
              doneOn: null,
              createdAt: new Date().toISOString(),
              priority: extra?.priority ?? "none",
              due: extra?.due || null,
            },
            ...get().tasks,
          ],
        });
      },
      patchTask: (id, patch) =>
        set({
          tasks: get().tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)),
        }),
      toggleTask: (id) =>
        set({
          tasks: get().tasks.map((task) => {
            if (task.id !== id) return task;
            const done = isTaskDone(task);
            return { ...task, doneOn: done ? null : new Date().toISOString() };
          }),
        }),
      removeTask: (id) => set({ tasks: get().tasks.filter((task) => task.id !== id) }),
      moveTask: (id, dir) => {
        const tasks = [...get().tasks];
        const index = tasks.findIndex((task) => task.id === id);
        const next = index + dir;
        if (index < 0 || next < 0 || next >= tasks.length) return;
        const [item] = tasks.splice(index, 1);
        tasks.splice(next, 0, item);
        set({ tasks });
      },
      reorderTasks: (fromId, toId) => {
        if (fromId === toId) return;
        const tasks = [...get().tasks];
        const from = tasks.findIndex((task) => task.id === fromId);
        const to = tasks.findIndex((task) => task.id === toId);
        if (from < 0 || to < 0) return;
        const [item] = tasks.splice(from, 1);
        tasks.splice(to, 0, item);
        set({ tasks });
      },
      setTaskOrder: (tasks) => set({ tasks }),
      addEvent: (event) => set({ events: [{ ...event, id: uid() }, ...get().events] }),
      removeEvent: (id) => set({ events: get().events.filter((event) => event.id !== id) }),
      importEvents: (events) => set({ events: [...events, ...get().events].slice(0, 200) }),
      clearEvents: () => set({ events: [] }),
      addIdea: (idea) => {
        const id = uid();
        set({
          ideas: [{ ...idea, id, rating: 0, saved: false, createdAt: new Date().toISOString() }, ...get().ideas],
        });
        return id;
      },
      setIdeaBody: (id, body) =>
        set({ ideas: get().ideas.map((idea) => (idea.id === id ? { ...idea, body } : idea)) }),
      rateIdea: (id, rating) =>
        set({ ideas: get().ideas.map((idea) => (idea.id === id ? { ...idea, rating } : idea)) }),
      toggleSaveIdea: (id) =>
        set({
          ideas: get().ideas.map((idea) => (idea.id === id ? { ...idea, saved: !idea.saved } : idea)),
        }),
      removeIdea: (id) => set({ ideas: get().ideas.filter((idea) => idea.id !== id) }),
      addSymbol: (symbol) => {
        const next = symbol.trim().toUpperCase();
        if (!SYMBOL_PATTERN.test(next)) return false;
        if (get().watchlist.includes(next) || get().watchlist.length >= 20) return false;
        set({ watchlist: [...get().watchlist, next] });
        return true;
      },
      removeSymbol: (symbol) =>
        set({
          watchlist: get().watchlist.filter((item) => item !== symbol),
          marketPins: (get().marketPins ?? []).filter((item) => item !== symbol),
        }),
      pinSymbol: (symbol) => {
        if (!get().watchlist.includes(symbol)) return;
        const rest = (get().marketPins ?? []).filter((item) => item !== symbol && get().watchlist.includes(item));
        set({ marketPins: [symbol, ...rest] });
      },
      unpinSymbol: (symbol) => set({ marketPins: (get().marketPins ?? []).filter((item) => item !== symbol) }),
      addAlert: (alert) => set({ alerts: [...get().alerts, { ...alert, id: uid() }] }),
      removeAlert: (id) => set({ alerts: get().alerts.filter((alert) => alert.id !== id) }),
      addAutomation: (automation) => set({ automations: [automation, ...(get().automations ?? [])].slice(0, 40) }),
      patchAutomation: (id, patch) =>
        set({ automations: (get().automations ?? []).map((item) => (item.id === id ? { ...item, ...patch } : item)) }),
      removeAutomation: (id) => set({ automations: (get().automations ?? []).filter((item) => item.id !== id) }),
      addAutomationNotice: (notice) =>
        set({
          automationNotices: [
            { ...notice, id: uid(), at: new Date().toISOString() },
            ...liveNotices(get().automationNotices, get().automationNoticesClearedAt),
          ].slice(0, 40),
        }),
      dismissAutomationNotice: (id) =>
        set({ automationNotices: (get().automationNotices ?? []).filter((item) => item.id !== id) }),
      clearAutomationNotices: () => {
        const state = get();
        const cleared = liveNotices(state.automationNotices, state.automationNoticesClearedAt);
        const previousClearedAt = state.automationNoticesClearedAt ?? null;
        const newest = cleared.reduce((max, item) => (Date.parse(item.at) > max ? Date.parse(item.at) : max), 0);
        // The watermark is "now", but never earlier than the newest cleared notice (guards a skewed clock).
        const at = new Date(Math.max(Date.now(), newest)).toISOString();
        set({ automationNotices: [], automationNoticesClearedAt: at });
        return { cleared, previousClearedAt };
      },
      restoreAutomationNotices: (cleared, previousClearedAt) => {
        const since = get().automationNotices ?? [];
        const ids = new Set(since.map((item) => item.id));
        const merged = [...since, ...cleared.filter((item) => !ids.has(item.id))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
        set({ automationNotices: merged, automationNoticesClearedAt: previousClearedAt });
      },
      setBrief: (text) => set({ brief: { text, at: new Date().toISOString() } }),
      addClipping: (clipping) => {
        const rest = (get().clippings ?? []).filter((item) => item.url !== clipping.url);
        set({ clippings: [{ ...clipping, text: clipping.text.trim() }, ...rest].slice(0, 24) });
      },
      removeClipping: (url) => set({ clippings: (get().clippings ?? []).filter((item) => item.url !== url) }),
      addQuoteNote: (note) => {
        const rest = (get().quoteNotes ?? []).filter((item) => item.url !== note.url);
        set({ quoteNotes: [{ ...note, text: note.text.trim() }, ...rest].slice(0, 20) });
      },
      removeQuoteNote: (url) => set({ quoteNotes: (get().quoteNotes ?? []).filter((item) => item.url !== url) }),
      setNewsVote: (vote) => {
        const current = get().newsVotes ?? [];
        const existing = current.find((item) => item.url === vote.url);
        const rest = current.filter((item) => item.url !== vote.url);
        if (existing?.vote === vote.vote) {
          set({ newsVotes: rest });
          return;
        }
        set({
          newsVotes: [
            {
              url: vote.url,
              title: (vote.title || existing?.title || "").trim().slice(0, 240),
              summary: (vote.summary || existing?.summary || "").trim().slice(0, 280),
              vote: vote.vote,
              at: existing?.at ?? new Date().toISOString(),
              why: (vote.why?.trim() || existing?.why || "").slice(0, 4000),
              source: (vote.source || existing?.source || "").slice(0, 120),
              publishedAt: vote.publishedAt ?? existing?.publishedAt ?? null,
            },
            ...rest,
          ].slice(0, 80),
        });
      },
      patchNewsVote: (url, patch) =>
        set({
          newsVotes: (get().newsVotes ?? []).map((item) => {
            if (item.url !== url) return item;
            return {
              ...item,
              title: patch.title !== undefined ? patch.title.trim().slice(0, 240) : item.title,
              summary: patch.summary !== undefined ? patch.summary.trim().slice(0, 280) : item.summary,
              why: patch.why !== undefined ? patch.why.trim().slice(0, 4000) : item.why ?? "",
              vote: patch.vote === 1 || patch.vote === -1 ? patch.vote : item.vote,
              source: patch.source !== undefined ? patch.source.slice(0, 120) : item.source ?? "",
              publishedAt: patch.publishedAt !== undefined ? patch.publishedAt : item.publishedAt ?? null,
            };
          }),
        }),
      removeNewsVote: (url) => set({ newsVotes: (get().newsVotes ?? []).filter((item) => item.url !== url) }),
      restoreNewsVote: (vote) => {
        const current = get().newsVotes ?? [];
        if (current.some((item) => item.url === vote.url)) return false;
        set({ newsVotes: [vote, ...current].slice(0, 80) });
        return true;
      },
      addTimeline: (entry) => {
        const item: TimelineEntry = {
          id: uid(),
          at: new Date().toISOString(),
          brief: entry.brief,
          headlines: entry.headlines.slice(0, 8),
          markets: entry.markets.slice(0, 8),
          ...(entry.chat?.length ? { chat: entry.chat.slice(-80) } : {}),
        };
        set({ timeline: [item, ...(get().timeline ?? [])].slice(0, 60) });
        return item.id;
      },
      removeTimeline: (id) => set({ timeline: (get().timeline ?? []).filter((item) => item.id !== id) }),
      restoreTimeline: (entry) => {
        const current = get().timeline ?? [];
        if (!entry.id || current.some((item) => item.id === entry.id)) return false;
        set({ timeline: [entry, ...current].slice(0, 60) });
        return true;
      },
      exportHistory: () => ({
        kind: "nuzehub-history" as const,
        version: 2 as const,
        exportedAt: new Date().toISOString(),
        timeline: get().timeline ?? [],
        votes: get().newsVotes ?? [],
        links: get().savedLinks ?? [],
      }),
      importHistory: (raw) => {
        if (!isRecord(raw) || (raw.kind !== "nuzehub-history" && raw.kind !== "dprdesk-history" && raw.kind !== "inkdesk-history")) return "That file is not a history export.";
        const timeline = readTimeline(raw.timeline);
        const votes = readVotes(raw.votes);
        if (!timeline || !votes) return "The history file is missing the timeline or the votes.";
        const links = raw.links === undefined ? (get().savedLinks ?? []) : readSavedLinks(raw.links);
        if (!links) return "The history file has a links list this desk cannot read.";
        const seen = new Set<string>();
        set({
          timeline: timeline.filter((item) => {
            if (seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
          }),
          newsVotes: votes,
          savedLinks: links,
        });
        return null;
      },
      addPreference: (input) => {
        const example: PreferenceExample = {
          id: uid(),
          at: new Date().toISOString(),
          task: input.task,
          aspect: input.aspect,
          verdict: input.verdict,
          note: input.note.trim().slice(0, 1000),
          prompt: input.prompt.trim().slice(0, 500),
          output: input.output.trim(),
        };
        if (!example.output) return;
        set({ preferences: [example, ...(get().preferences ?? [])].slice(0, 40) });
      },
      removePreference: (id) => set({ preferences: (get().preferences ?? []).filter((item) => item.id !== id) }),
      addSavedLink: (link) => {
        const parsed = readSavedLink({
          ...link,
          id: uid(),
          at: new Date().toISOString(),
          note: link.note ?? "",
          author: link.author ?? "",
        });
        if (!parsed) return null;
        const rest = (get().savedLinks ?? []).filter((item) => item.url !== parsed.url);
        set({ savedLinks: [parsed, ...rest].slice(0, 80) });
        return parsed.id;
      },
      patchSavedLink: (id, patch) =>
        set({
          savedLinks: (get().savedLinks ?? []).map((item) => {
            if (item.id !== id) return item;
            const kind = patch.kind ?? item.kind;
            return {
              ...item,
              title: patch.title !== undefined ? patch.title.trim().slice(0, 240) || item.title : item.title,
              note: patch.note !== undefined ? patch.note.slice(0, 4000) : item.note,
              author: patch.author !== undefined ? patch.author.replace(/^@/, "").slice(0, 80) : item.author,
              kind,
            };
          }),
        }),
      removeSavedLink: (id) => set({ savedLinks: (get().savedLinks ?? []).filter((item) => item.id !== id) }),
      restoreSavedLink: (link) => {
        const parsed = readSavedLink(link);
        if (!parsed) return false;
        const current = get().savedLinks ?? [];
        if (current.some((item) => item.url === parsed.url)) return false;
        if (!parsed.id) parsed.id = uid();
        set({ savedLinks: [parsed, ...current].slice(0, 80) });
        return true;
      },
      setXAccount: (account) => {
        const parsed = readXAccount({ handle: account.handle, name: account.name ?? "", linkedAt: new Date().toISOString() });
        if (!parsed) return "Use the X handle only, up to 15 letters, numbers, or underscores.";
        const existing = get().xAccount;
        set({ xAccount: { ...parsed, linkedAt: existing?.handle === parsed.handle ? existing.linkedAt : parsed.linkedAt } });
        return null;
      },
      clearXAccount: () => set({ xAccount: null }),
      addMapPin: (pin) => {
        const item: MapPin = {
          id: uid(),
          lon: pin.lon,
          lat: pin.lat,
          title: (pin.title ?? "Pin").trim().slice(0, 140) || "Pin",
          note: (pin.note ?? "").slice(0, 4000),
          at: new Date().toISOString(),
        };
        set({ mapPins: [item, ...(get().mapPins ?? [])].slice(0, 80) });
        return item.id;
      },
      patchMapPin: (id, patch) =>
        set({
          mapPins: (get().mapPins ?? []).map((item) =>
            item.id === id
              ? {
                  ...item,
                  title: patch.title !== undefined ? patch.title.trim().slice(0, 140) || "Pin" : item.title,
                  note: patch.note !== undefined ? patch.note.slice(0, 4000) : item.note,
                }
              : item,
          ),
        }),
      removeMapPin: (id) => set({ mapPins: (get().mapPins ?? []).filter((item) => item.id !== id) }),
      setMapPlacement: (url, countryId) => {
        const rest = (get().mapPlacements ?? []).filter((item) => item.url !== url);
        const placements = readPlacements(countryId ? [...rest, { url, countryId }] : rest);
        set({ mapPlacements: placements });
      },
      exportMap: () => ({
        kind: "nuzehub-map" as const,
        version: 1 as const,
        exportedAt: new Date().toISOString(),
        id: "desk",
        at: new Date().toISOString(),
        pins: get().mapPins ?? [],
        placements: get().mapPlacements ?? [],
        articles: get().mapArchive ?? [],
      }),
      importMap: (raw) => {
        const snapshot = readMapSnapshot(raw);
        if (!snapshot) return "That file is not a map export.";
        set({
          mapPins: snapshot.pins,
          mapPlacements: snapshot.placements,
          mapArchive: snapshot.articles,
        });
        return null;
      },
      adoptNewsTopics: () => {
        const prefs = get().prefs;
        const normalized = topicsOrDefault(prefs.topics);
        const topicPass = withCatalogTopics(normalized, prefs.topicCatalog);
        const sourcePass = withCatalogSources(prefs.sources, prefs.briefSourceIds, prefs.sourceCatalog);
        const sameTopics =
          topicPass.topics.length === prefs.topics.length &&
          topicPass.topics.every(
            (topic, index) =>
              topic.id === prefs.topics[index]?.id && topic.name === prefs.topics[index]?.name && topic.weight === prefs.topics[index]?.weight,
          );
        const sameSources =
          sourcePass.sources.length === prefs.sources.length &&
          sourcePass.sources.every((source, index) => source.id === prefs.sources[index]?.id && source.url === prefs.sources[index]?.url);
        const sameBrief =
          sourcePass.briefSourceIds.length === (prefs.briefSourceIds ?? []).length &&
          sourcePass.briefSourceIds.every((id, index) => id === prefs.briefSourceIds?.[index]);
        const sameCatalog = topicPass.catalog === prefs.topicCatalog && sourcePass.catalog === prefs.sourceCatalog;
        if (sameTopics && sameSources && sameBrief && sameCatalog) return false;
        set({
          prefs: {
            ...get().prefs,
            topics: topicPass.topics,
            topicCatalog: topicPass.catalog,
            sources: sourcePass.sources,
            briefSourceIds: sourcePass.briefSourceIds,
            sourceCatalog: sourcePass.catalog,
          },
        });
        return true;
      },
      adoptWatchlist: () => {
        if (!isLegacyWatchlist(get().watchlist)) return false;
        const watchlist = [...DEFAULT_WATCHLIST];
        set({
          watchlist,
          marketPins: (get().marketPins ?? []).filter((item) => watchlist.includes(item)),
        });
        return true;
      },
      adoptHud: () => {
        const prefs = get().prefs;
        if (prefs.hudCatalog === 1) return false;
        set({
          darkTheme: "hud",
          appearance: get().appearance === "light" ? "light" : "dark",
          prefs: { ...prefs, hudCatalog: 1 },
        });
        return true;
      },
      adoptCollapsedPanels: () => {
        const prefs = get().prefs;
        if (prefs.panelsStart === 1) return false;
        set({
          prefs: {
            ...prefs,
            showBriefSources: false,
            showNewsFilters: false,
            showNewsLayout: false,
            showSymbolLayout: false,
            showDayModel: false,
            showHistoryLink: false,
            panelsStart: 1,
          },
        });
        return true;
      },
      setBriefChat: (briefChat) => set({ briefChat: briefChat.slice(-80) }),
      saveChatLog: (turns) => {
        const clean = turns
          .filter((turn) => (turn.role === "user" || turn.role === "assistant") && turn.content.trim())
          .slice(-80)
          .map((turn) => ({ role: turn.role, content: turn.content }));
        if (clean.length === 0) return "";
        const key = JSON.stringify(clean);
        const logs = get().chatLogs ?? [];
        const existing = logs.find((log) => JSON.stringify(log.turns) === key);
        if (existing) {
          set({ chatLogs: logs.filter((log) => log.id !== existing.id) });
          return "";
        }
        const first = clean.find((turn) => turn.role === "user")?.content ?? clean[0]?.content ?? "Chat";
        const title = first.replace(/\s+/g, " ").trim().slice(0, 80) || "Chat";
        const item: ChatLog = { id: uid(), title, at: new Date().toISOString(), turns: clean };
        set({ chatLogs: [item, ...logs].slice(0, 40) });
        return item.id;
      },
      removeChatLog: (id) => set({ chatLogs: (get().chatLogs ?? []).filter((log) => log.id !== id) }),
      exportSnapshot: () => {
        const s = get();
        return {
          version: 1,
          prefs: s.prefs,
          tasks: s.tasks,
          events: s.events,
          ideas: s.ideas,
          alerts: s.alerts,
          appearance: s.appearance,
          darkTheme: s.darkTheme,
          lightTheme: s.lightTheme,
          font: s.font,
          ink: s.ink,
          shade: s.shade,
          glass: s.glass,
          watchlist: s.watchlist,
          marketPins: s.marketPins,
          brief: s.brief,
          clippings: s.clippings,
          quoteNotes: s.quoteNotes,
          newsVotes: s.newsVotes ?? [],
          timeline: s.timeline ?? [],
          savedLinks: s.savedLinks ?? [],
          xAccount: s.xAccount ?? null,
          mapPins: s.mapPins ?? [],
          mapPlacements: s.mapPlacements ?? [],
          mapArchive: s.mapArchive ?? [],
          preferences: s.preferences ?? [],
          automations: s.automations ?? [],
          automationNotices: liveNotices(s.automationNotices, s.automationNoticesClearedAt),
          automationNoticesClearedAt: s.automationNoticesClearedAt ?? null,
        };
      },
      importSnapshot: (raw) => {
        if (!isRecord(raw)) return "That file was not a desk profile.";
        const prefs = isRecord(raw.prefs) ? (raw.prefs as Prefs) : null;
        if (!prefs || !Array.isArray(prefs.topics) || !Array.isArray(prefs.sources)) {
          return "The profile is missing topics or sources.";
        }
        const merged: Prefs = {
          ...DEFAULT_PREFS,
          ...prefs,
          topics: topicsOrDefault(prefs.topics),
          widgets: { ...DEFAULT_PREFS.widgets, ...(isRecord(prefs.widgets) ? prefs.widgets : {}) },
        };
        if (!canManageHost()) merged.llmBaseUrl = get().prefs.llmBaseUrl;
        const font = readFont(raw.font);
        const appearance = readAppearance(raw.appearance, raw.theme);
        const darkTheme = isThemeId(liftTheme(raw.darkTheme)) ? (liftTheme(raw.darkTheme) as ThemeId) : appearance === "dark" && raw.theme === "dark" ? "neon" : "neon";
        const lightTheme = isThemeId(raw.lightTheme) ? raw.lightTheme : raw.theme === "light" ? "daylight" : "frost";
        const watchlist = Array.isArray(raw.watchlist)
          ? (raw.watchlist as string[]).filter((item) => typeof item === "string").slice(0, 20)
          : get().watchlist;
        const marketPins = (Array.isArray(raw.marketPins) ? (raw.marketPins as string[]) : (get().marketPins ?? [])).filter(
          (item) => typeof item === "string" && watchlist.includes(item),
        );
        set({
          prefs: merged,
          tasks: Array.isArray(raw.tasks) ? (raw.tasks as Task[]) : get().tasks,
          events: Array.isArray(raw.events) ? (raw.events as CalEvent[]) : get().events,
          ideas: Array.isArray(raw.ideas) ? (raw.ideas as Idea[]) : get().ideas,
          alerts: Array.isArray(raw.alerts) ? (raw.alerts as PriceAlert[]) : get().alerts,
          appearance,
          darkTheme,
          lightTheme,
          font,
          ink: readInk(raw.ink),
          shade: readShade(raw.shade),
          glass: readGlass(raw.glass),
          watchlist,
          marketPins,
          brief: isRecord(raw.brief) && typeof raw.brief.text === "string" ? (raw.brief as SavedBrief) : get().brief,
          clippings: Array.isArray(raw.clippings) ? (raw.clippings as NewsClipping[]) : get().clippings,
          quoteNotes: Array.isArray(raw.quoteNotes) ? (raw.quoteNotes as NewsClipping[]) : (get().quoteNotes ?? []),
          newsVotes: readVotes(raw.newsVotes) ?? get().newsVotes ?? [],
          timeline: readTimeline(raw.timeline) ?? get().timeline ?? [],
          savedLinks: raw.savedLinks === undefined ? (get().savedLinks ?? []) : (readSavedLinks(raw.savedLinks) ?? []),
          xAccount: raw.xAccount === undefined ? (get().xAccount ?? null) : readXAccount(raw.xAccount),
          mapPins: raw.mapPins === undefined ? (get().mapPins ?? []) : (readMapSnapshot({ pins: raw.mapPins, articles: raw.mapArchive, placements: raw.mapPlacements })?.pins ?? []),
          mapPlacements: raw.mapPlacements === undefined ? (get().mapPlacements ?? []) : readPlacements(raw.mapPlacements),
          mapArchive: raw.mapArchive === undefined ? (get().mapArchive ?? []) : (readMapSnapshot({ articles: raw.mapArchive })?.articles ?? []),
          preferences: raw.preferences === undefined ? (get().preferences ?? []) : readPreferences(raw.preferences),
          automations: raw.automations === undefined ? (get().automations ?? []) : readAutomations(raw.automations),
          automationNotices: Array.isArray(raw.automationNotices) ? (raw.automationNotices as AutomationNotice[]).slice(0, 40) : (get().automationNotices ?? []),
          automationNoticesClearedAt: Array.isArray(raw.automationNotices)
            ? readClearedAt(raw.automationNoticesClearedAt)
            : (get().automationNoticesClearedAt ?? null),
        });
        return null;
      },
      exportSettings: () => {
        const s = get();
        return {
          kind: "nuzehub-settings",
          version: 1,
          prefs: s.prefs,
          appearance: s.appearance,
          darkTheme: s.darkTheme,
          lightTheme: s.lightTheme,
          font: s.font,
          ink: s.ink,
          shade: s.shade,
          glass: s.glass,
          watchlist: s.watchlist,
          marketPins: s.marketPins,
          xAccount: s.xAccount ?? null,
        };
      },
      importSettings: (raw) => {
        if (!isRecord(raw)) return "That file was not a settings file.";
        const prefs = isRecord(raw.prefs) ? (raw.prefs as Prefs) : null;
        if (!prefs || !Array.isArray(prefs.topics) || !Array.isArray(prefs.sources)) {
          return "The file is missing topics or sources.";
        }
        const merged: Prefs = {
          ...DEFAULT_PREFS,
          ...prefs,
          topics: topicsOrDefault(prefs.topics),
          widgets: { ...DEFAULT_PREFS.widgets, ...(isRecord(prefs.widgets) ? prefs.widgets : {}) },
        };
        if (!canManageHost()) merged.llmBaseUrl = get().prefs.llmBaseUrl;
        const appearance = readAppearance(raw.appearance, raw.theme);
        const watchlist = Array.isArray(raw.watchlist)
          ? (raw.watchlist as string[]).filter((item) => typeof item === "string").slice(0, 20)
          : get().watchlist;
        const marketPins = (Array.isArray(raw.marketPins) ? (raw.marketPins as string[]) : get().marketPins ?? []).filter(
          (item) => typeof item === "string" && watchlist.includes(item),
        );
        set({
          prefs: merged,
          appearance,
          darkTheme: isThemeId(liftTheme(raw.darkTheme)) ? (liftTheme(raw.darkTheme) as ThemeId) : get().darkTheme,
          lightTheme: isThemeId(raw.lightTheme) ? raw.lightTheme : get().lightTheme,
          font: readFont(raw.font),
          ink: readInk(raw.ink),
          shade: readShade(raw.shade),
          glass: readGlass(raw.glass),
          watchlist,
          marketPins,
          xAccount: raw.xAccount === undefined ? (get().xAccount ?? null) : readXAccount(raw.xAccount),
        });
        return null;
      },
    }),
    {
      name: "nuzehub",
      skipHydration: true,
      version: 12,
      migrate: (persisted, from) => {
        if (!persisted || typeof persisted !== "object") {
          return { ...(persisted as Snapshot & { view: ViewId; briefChat: ChatTurn[]; focus: FocusSession | null }), chatLogs: [] };
        }
        const state = persisted as Snapshot & { view?: ViewId; prefs?: Prefs; theme?: string; briefChat?: ChatTurn[]; chatLogs?: ChatLog[]; focus?: FocusSession | null };
        state.font = readFont(state.font);
        if (from < 2 && state.prefs) {
          if (!state.prefs.widgets) state.prefs.widgets = { ...DEFAULT_PREFS.widgets };
          state.prefs.widgets = { ...DEFAULT_PREFS.widgets, ...state.prefs.widgets, geo: state.prefs.widgets.geo ?? true };
          const sources = state.prefs.sources ?? [];
          if (!sources.some((source) => source.id === "guardian-world")) {
            state.prefs.sources = [
              {
                id: "guardian-world",
                name: "Guardian World",
                url: "https://www.theguardian.com/world/rss",
                enabled: true,
              },
              ...sources,
            ];
          }
        }
        if (from < 3) {
          state.appearance = state.theme === "light" ? "light" : state.theme === "dark" ? "dark" : readAppearance(state.appearance, state.theme);
          state.darkTheme = isThemeId(liftTheme(state.darkTheme)) ? (liftTheme(state.darkTheme) as ThemeId) : "neon";
          state.lightTheme = isThemeId(state.lightTheme) ? state.lightTheme : state.theme === "light" ? "daylight" : "frost";
          state.ink = readInk(state.ink);
          state.shade = readShade(state.shade);
          state.glass = readGlass(state.glass);
        }
        if (from < 4) {
          if (!state.darkTheme || state.darkTheme === "neon") state.darkTheme = "github";
          if (!state.lightTheme || state.lightTheme === "frost") state.lightTheme = "primer";
          if (state.font === "sans") state.font = "system";
          if (state.shade === "soft") state.shade = "flat";
          if (state.prefs) {
            state.prefs = {
              ...DEFAULT_PREFS,
              ...state.prefs,
              widgets: { ...DEFAULT_PREFS.widgets, ...(state.prefs.widgets ?? {}) },
              pins: state.prefs.pins ?? [],
              homeOrder: state.prefs.homeOrder?.length ? state.prefs.homeOrder : DEFAULT_PREFS.homeOrder,
              llmTimeoutSec: state.prefs.llmTimeoutSec && state.prefs.llmTimeoutSec >= 180 ? state.prefs.llmTimeoutSec : 600,
              density: state.prefs.density === "compact" ? "compact" : "comfortable",
              accent: state.prefs.accent ?? "theme",
              displayName: state.prefs.displayName ?? "",
            };
          }
        }
        if (from < 5 && state.prefs?.ai?.tasks) {
          for (const task of Object.values(state.prefs.ai.tasks)) {
            if (task && typeof task.instruction === "string" && !task.instruction.trim()) delete task.instruction;
          }
        }
        if (from < 6 && state.prefs) {
          state.prefs.topics = topicsOrDefault(state.prefs.topics);
          const bag = state as Snapshot;
          if (!Array.isArray(bag.newsVotes)) bag.newsVotes = [];
        }
        if (from < 7) {
          const bag = state as Snapshot;
          if (!Array.isArray(bag.timeline)) bag.timeline = [];
          if (Array.isArray(bag.newsVotes)) bag.newsVotes = readVotes(bag.newsVotes) ?? [];
        }
        if (from < 8) {
          const bag = state as Snapshot;
          if (!Array.isArray(bag.savedLinks)) bag.savedLinks = [];
          else bag.savedLinks = readSavedLinks(bag.savedLinks) ?? [];
          bag.xAccount = readXAccount(bag.xAccount);
          if (!Array.isArray(bag.mapPins)) bag.mapPins = [];
          if (!Array.isArray(bag.mapPlacements)) bag.mapPlacements = [];
          if (!Array.isArray(bag.mapArchive)) bag.mapArchive = [];
        }
        if (from < 9) {
          const bag = state as Snapshot;
          bag.preferences = readPreferences(bag.preferences);
          if (state.prefs) {
            if (typeof state.prefs.liveSearch !== "boolean") state.prefs.liveSearch = true;
            const briefTask = state.prefs.ai?.tasks?.brief;
            if (briefTask?.instruction === LEGACY_BRIEF_INSTRUCTION) delete briefTask.instruction;
            const chatTask = state.prefs.ai?.tasks?.briefChat;
            if (chatTask?.instruction === LEGACY_BRIEF_CHAT_INSTRUCTION) delete chatTask.instruction;
          }
        }
        if (from < 10 && state.prefs) {
          if (!state.prefs.llmTimeoutSec || state.prefs.llmTimeoutSec < 600) state.prefs.llmTimeoutSec = 600;
        }
        if (from < 11 && state.prefs?.ai?.tasks?.briefChat) {
          const chatTask = state.prefs.ai.tasks.briefChat;
          if (chatTask.instruction === LEGACY_BRIEF_CHAT_INSTRUCTION || chatTask.instruction === PREVIOUS_BRIEF_CHAT_INSTRUCTION) {
            delete chatTask.instruction;
          }
        }
        if (from < 12 && state.prefs?.ai?.tasks?.brief) {
          const briefTask = state.prefs.ai.tasks.brief;
          if (briefTask.instruction === PREVIOUS_BRIEF_INSTRUCTION || briefTask.instruction === LEGACY_BRIEF_INSTRUCTION) {
            delete briefTask.instruction;
          }
        }
        const look = state as { lookAt?: number; lookSig?: string };
        return {
          ...state,
          lookAt: typeof look.lookAt === "number" ? look.lookAt : 0,
          lookSig: typeof look.lookSig === "string" ? look.lookSig : DEFAULT_LOOK_SIG,
          view: (state.view as string) === "map" ? "pts" : state.view ?? "ops",
          briefChat: state.briefChat ?? [],
          chatLogs: state.chatLogs ?? [],
          focus: state.focus ?? null,
        };
      },
      partialize: (s) => ({
        prefs: s.prefs,
        tasks: s.tasks,
        events: s.events,
        ideas: s.ideas,
        alerts: s.alerts,
        appearance: s.appearance,
        darkTheme: s.darkTheme,
        lightTheme: s.lightTheme,
        font: s.font,
        ink: s.ink,
        shade: s.shade,
        glass: s.glass,
        ...(s.lookAt ? { lookAt: s.lookAt } : {}),
        ...(s.lookSig ? { lookSig: s.lookSig } : {}),
        view: s.view,
        watchlist: s.watchlist,
        marketPins: s.marketPins,
        brief: s.brief,
        clippings: s.clippings,
        quoteNotes: s.quoteNotes,
        newsVotes: s.newsVotes ?? [],
        timeline: s.timeline ?? [],
        savedLinks: s.savedLinks ?? [],
        xAccount: s.xAccount ?? null,
        mapPins: s.mapPins ?? [],
        mapPlacements: s.mapPlacements ?? [],
        mapArchive: s.mapArchive ?? [],
        preferences: s.preferences ?? [],
        automations: s.automations ?? [],
        automationNotices: s.automationNotices ?? [],
        automationNoticesClearedAt: s.automationNoticesClearedAt ?? null,
        briefChat: s.briefChat,
        chatLogs: s.chatLogs ?? [],
        focus: s.focus,
      }),
    },
  ),
);
