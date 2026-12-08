import { createJSONStorage } from "zustand/middleware";
import { useBrain } from "@/lib/brain/store";
import type { BrainNote, BrainPrefs, BrainTurn } from "@/lib/brain/types";
import { useDesk } from "@/lib/desk/store";
import { withoutStaleChatInstruction } from "@/lib/desk/ai";
import { loadInstance, saveInstance } from "@/lib/host/api";
import { setHostSession, setSyncEnabled, syncEnabled, wipeClientPresence, type HostMode } from "@/lib/host/mode";
import { type InstanceSnapshot } from "@/lib/host/revision";
import { liveNotices, pruneDeskNotices } from "@/lib/desk/notices";
import { resolveIncomingLook, stampLook, stampUntracked } from "@/lib/desk/look-sync";

const silent = createJSONStorage(() => ({
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
}));

let seenRev = 0;
let baseline: InstanceSnapshot | null = null;

export function getSeenRev(): number {
  return seenRev;
}

export function setSeenRev(value: number): void {
  seenRev = value;
}

export function getBaseline(): InstanceSnapshot | null {
  return baseline;
}

export function setBaseline(next: InstanceSnapshot | null): void {
  baseline = next;
}

/**
 * Apply a host snapshot. The look group follows the newer explicit choice
 * (look-sync.ts); returns true when the local look won, so the host is behind.
 */
export function applyInstance(stored: { desk: object | null; brain: object | null }): boolean {
  const was = syncEnabled();
  setSyncEnabled(false);
  const pruned = stored.desk ? pruneDeskNotices(stored.desk as Record<string, unknown>) : null;
  const { desk, localWon } = resolveIncomingLook(useDesk.getState() as unknown as Record<string, unknown>, pruned);
  const brain = stored.brain as { notes?: BrainNote[]; prefs?: BrainPrefs; chat?: BrainTurn[] } | null;
  if (desk) useDesk.setState(desk as never);
  if (brain) {
    useBrain.setState({
      notes: Array.isArray(brain.notes) ? brain.notes : useBrain.getState().notes,
      chat: Array.isArray(brain.chat) ? brain.chat : useBrain.getState().chat,
      prefs: { ...useBrain.getState().prefs, ...(brain.prefs ?? {}) },
    });
  }
  setSyncEnabled(was);
  // The host copy is older than this desk's look: nudge the push so the host gets the newer choice.
  if (localWon && was) useDesk.setState({ lookAt: useDesk.getState().lookAt });
  return localWon;
}

export async function bootHost(session: { remote: boolean; key: string | null; trusted?: boolean }): Promise<void> {
  const mode: HostMode = session.remote ? "remote" : "local";
  setHostSession({ mode, key: session.key, trusted: session.remote && Boolean(session.trusted) });
  setSyncEnabled(false);
  if (session.remote) {
    wipeClientPresence();
    useDesk.persist.setOptions({ storage: silent as never });
    useBrain.persist.setOptions({ storage: silent as never });
  }
  await Promise.all([useDesk.persist.rehydrate(), useBrain.persist.rehydrate()]);
  const untracked = stampUntracked(useDesk.getState() as unknown as Record<string, unknown>, Date.now());
  if (untracked) useDesk.setState(untracked as never);
  const stored = await loadInstance();
  const desk = stored.desk as Record<string, unknown> | null;
  const brain = stored.brain as { notes?: BrainNote[]; prefs?: BrainPrefs; chat?: BrainTurn[] } | null;
  const lookWon = desk || brain ? applyInstance({ desk, brain }) : false;
  const refreshed = withoutStaleChatInstruction(useDesk.getState().prefs);
  if (refreshed?.ai) useDesk.getState().patchPrefs({ ai: refreshed.ai });
  const topicsChanged = useDesk.getState().adoptNewsTopics();
  const watchlistChanged = useDesk.getState().adoptWatchlist();
  const panelsChanged = useDesk.getState().adoptCollapsedPanels();
  const hudChanged = useDesk.getState().adoptHud();
  const timelineMissing = Boolean(desk) && !Array.isArray((desk as { timeline?: unknown }).timeline);
  const mapMissing = Boolean(desk) && !Array.isArray((desk as { mapPins?: unknown }).mapPins);
  const preferencesMissing = Boolean(desk) && !Array.isArray((desk as { preferences?: unknown }).preferences);
  const shouldSave =
    (!desk && !session.remote) ||
    lookWon ||
    topicsChanged ||
    watchlistChanged ||
    panelsChanged ||
    hudChanged ||
    timelineMissing ||
    mapMissing ||
    Boolean(refreshed) ||
    (preferencesMissing && (!session.remote || (useDesk.getState().preferences ?? []).length > 0));
  if (shouldSave) {
    const saved = await saveInstance({ data: { ...currentInstance(), baseRev: stored.rev ?? 0 } });
    if (saved.ok) setSeenRev(saved.rev);
    else {
      applyInstance(saved);
      setSeenRev(saved.rev);
    }
  } else {
    setSeenRev(stored.rev ?? 0);
  }
  setBaseline(currentInstance());
  setSyncEnabled(true);
  if (typeof window !== "undefined") {
    (window as Window & { __nuzehubTheme?: (id: string) => void }).__nuzehubTheme = (id) => {
      if (id === "godseye") id = "hud";
      if (id !== "hud" && id !== "github" && id !== "slate") return;
      useDesk.setState(stampLook(useDesk.getState() as unknown as Record<string, unknown>, { darkTheme: id, appearance: "dark" }, Date.now()) as never);
    };
  }
}

export function currentInstance(): InstanceSnapshot {
  const desk = useDesk.getState();
  const brain = useBrain.getState();
  return {
    desk: {
      version: desk.version,
      prefs: desk.prefs,
      tasks: desk.tasks,
      events: desk.events,
      ideas: desk.ideas,
      alerts: desk.alerts,
      appearance: desk.appearance,
      darkTheme: desk.darkTheme,
      lightTheme: desk.lightTheme,
      font: desk.font,
      ink: desk.ink,
      shade: desk.shade,
      glass: desk.glass,
      lookAt: desk.lookAt ?? 0,
      lookSig: desk.lookSig,
      watchlist: desk.watchlist,
      marketPins: desk.marketPins ?? [],
      brief: desk.brief,
      clippings: desk.clippings ?? [],
      quoteNotes: desk.quoteNotes ?? [],
      newsVotes: desk.newsVotes ?? [],
      timeline: desk.timeline ?? [],
      savedLinks: desk.savedLinks ?? [],
      xAccount: desk.xAccount ?? null,
      mapPins: desk.mapPins ?? [],
      mapPlacements: desk.mapPlacements ?? [],
      mapArchive: desk.mapArchive ?? [],
      preferences: desk.preferences ?? [],
      automations: desk.automations ?? [],
      automationNotices: liveNotices(desk.automationNotices, desk.automationNoticesClearedAt),
      automationNoticesClearedAt: desk.automationNoticesClearedAt ?? null,
      briefChat: desk.briefChat ?? [],
      chatLogs: desk.chatLogs ?? [],
      focus: desk.focus,
    },
    brain: { notes: brain.notes, prefs: brain.prefs, chat: brain.chat },
  };
}