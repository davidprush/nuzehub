import { composeBrief } from "@/lib/desk/brief-compose";
import { notifyUnsupportedText } from "@/lib/desk/time";
import { useEffect, useRef, useState } from "react";
import { Bell, ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { askTask } from "@/lib/desk/ai";
import { AUTO_ARCHIVE_DEFAULTS, automationIsDue, breakingMatches } from "@/lib/desk/automate";
import { describeArchive, runAutoArchive } from "@/lib/desk/auto-archive";
import { fetchArticle } from "@/lib/desk/server-fns";
import { useBrain } from "@/lib/brain/store";
import { FOLDERS } from "@/lib/brain/types";
import { formatBriefStories, loadBriefArticles } from "@/lib/desk/brief-context";
import { briefClusters, rankStories } from "@/lib/desk/rank";
import { useDesk } from "@/lib/desk/store";
import { pct, uid } from "@/lib/desk/time";
import type { Automation, AutomationAction, AutomationActionKind, Quote, Story, TimelineHeadline, TimelineQuote } from "@/lib/desk/types";
import { APP_NAME } from "@/lib/brand";
import { describeEvent, hazardContext, newAlerts, type HazardKind } from "@/lib/desk/hazard-sources";
import { allEvents, useHazards } from "@/lib/desk/hazard-store";
import { AutomationNotices } from "@/components/desk/automation-notices";
import { Button, Chip, Empty, IconButton, Panel, TextArea, TextInput } from "@/components/desk/ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const ACTION_LABEL: Record<AutomationActionKind, string> = {
  "breaking-news": "Breaking news",
  "refresh-news": "Refresh feeds",
  "write-brief": "Write the brief",
  "save-history": "Save to history",
  "price-move": "Price move",
  reminder: "Reminder",
  "hazard-quake": "Earthquake alert",
  "hazard-volcano": "Volcano alert",
  "hazard-storm": "Storm alert",
  "auto-archive": "Auto-save top stories",
};

const HAZARD_ACTION: Partial<Record<AutomationActionKind, HazardKind>> = { "hazard-quake": "quake", "hazard-volcano": "volcano", "hazard-storm": "storm" };

function blankAction(kind: AutomationActionKind): AutomationAction {
  const base: AutomationAction = { id: uid(), kind, keywords: "", topicIds: [], sourceIds: [], withinHours: 6, thresholdPct: 2, message: "" };
  if (kind === "hazard-quake") return { ...base, minMagnitude: 6, region: "" };
  if (kind === "hazard-volcano") return { ...base, minMagnitude: 2, region: "" };
  if (kind === "hazard-storm") return { ...base, minMagnitude: 0, region: "" };
  if (kind === "auto-archive") return { ...base, withinHours: 24, ...AUTO_ARCHIVE_DEFAULTS };
  return base;
}

function blankRule(partial: Partial<Automation> = {}): Automation {
  return {
    id: uid(),
    name: "New automation",
    enabled: true,
    mode: "interval",
    everyMinutes: 15,
    time: "07:30",
    days: [1, 2, 3, 4, 5],
    onceAt: "",
    windowStart: "",
    windowEnd: "",
    notify: true,
    actions: [blankAction("breaking-news")],
    lastRunAt: new Date().toISOString(),
    lastNote: "",
    seenUrls: [],
    ...partial,
  };
}

function ping(title: string, body: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body: body.slice(0, 240) });
  } catch {
    /* the in-app notice still lands */
  }
}

async function runRule(rule: Automation, stories: Story[], quotes: Quote[], reloadNews: () => void) {
  const desk = useDesk.getState();
  const notes: string[] = [];
  let seen = [...(rule.seenUrls ?? [])];
  let hazardsFresh = false;
  for (const action of rule.actions) {
    const hazardKind = HAZARD_ACTION[action.kind];
    if (hazardKind) {
      // Reload the feeds once per run (the host caches them), then alert on anything new or stronger.
      if (!hazardsFresh) {
        await useHazards.getState().refresh();
        hazardsFresh = true;
      }
      const hz = useHazards.getState();
      const loaded = hz.results[hazardKind];
      if (!loaded || loaded.error) {
        notes.push(`${ACTION_LABEL[action.kind]}: feeds unavailable${loaded?.error ? ` (${loaded.error.slice(0, 120)})` : ""}.`);
        continue;
      }
      const cut = Date.now() - Math.max(1, action.withinHours || 6) * 3_600_000;
      const pool = allEvents(hz.results, "30d").filter((e) => e.kind === hazardKind && (e.ongoing || e.time >= cut));
      const result = newAlerts(pool, { kind: hazardKind, minMagnitude: action.minMagnitude ?? 0, region: action.region ?? "" }, seen);
      seen = result.seen;
      if (result.fresh.length === 0) notes.push(`${ACTION_LABEL[action.kind]}: nothing new.`);
      else {
        const verb = hazardKind === "storm" ? "new or strengthening" : hazardKind === "volcano" ? "new or elevated" : "new";
        const body = `${result.fresh.length} ${verb}: ${result.fresh.slice(0, 5).map(describeEvent).join(" · ")}`;
        notes.push(body);
        desk.addAutomationNotice({ automationId: rule.id, title: rule.name, body });
        if (rule.notify) ping(rule.name, body);
      }
      continue;
    }
    if (action.kind === "refresh-news") {
      reloadNews();
      notes.push("Asked the feeds to refresh. New stories are ready on the next run.");
    } else if (action.kind === "breaking-news") {
      const fresh = stories.filter((story) => !seen.includes(story.url) && breakingMatches(story, action, desk.prefs));
      seen = [...fresh.map((story) => story.url), ...seen].slice(0, 200);
      if (fresh.length === 0) {
        notes.push("No new stories matched.");
      } else {
        const body = fresh
          .slice(0, 5)
          .map((story) => story.title)
          .join(" · ");
        notes.push(`${fresh.length} new ${fresh.length === 1 ? "story" : "stories"}.`);
        desk.addAutomationNotice({ automationId: rule.id, title: rule.name, body });
        if (rule.notify) ping(rule.name, body);
      }
    } else if (action.kind === "write-brief") {
      const ranked = rankStories(stories, desk.prefs, "7", Date.now(), desk.newsVotes ?? []).slice(0, 40);
      const clusters = briefClusters(ranked, desk.prefs, 8);
      const articles = await loadBriefArticles(clusters, desk.clippings ?? []);
      const topics = [...desk.prefs.topics]
        .sort((a, b) => b.weight - a.weight)
        .map((topic) => `- ${topic.name} (weight ${topic.weight})`)
        .join("\n");
      const hz = useHazards.getState();
      const context = [`Date: ${new Date().toDateString()}`, "Topics by weight:", topics || "- none", formatBriefStories(clusters, articles), hz.loadedAt ? hazardContext(allEvents(hz.results, "7d")) : ""].filter(Boolean).join("\n");
      const result = await askTask(desk.prefs, "brief", context);
      if (!result.ok) notes.push(result.error);
      else {
        useDesk.getState().setBrief(composeBrief(result.text, clusters));
        notes.push("Wrote the brief.");
        if (rule.notify) ping(rule.name, "The brief is ready.");
      }
    } else if (action.kind === "save-history") {
      const brief = useDesk.getState().brief?.text ?? "";
      const headlines: TimelineHeadline[] = rankStories(stories, desk.prefs, "3", Date.now(), desk.newsVotes ?? [])
        .slice(0, 6)
        .map((story) => ({
          title: story.title,
          url: story.url,
          source: story.sourceName,
          summary: story.summary,
          why: "",
          publishedAt: story.publishedAt,
        }));
      const markets: TimelineQuote[] = quotes
        .filter((quote) => !quote.error)
        .slice(0, 8)
        .map((quote) => ({
          symbol: quote.symbol,
          name: quote.name ?? quote.symbol,
          price: quote.price,
          changePct: quote.changePct,
          currency: quote.currency,
        }));
      useDesk.getState().addTimeline({ brief, headlines, markets });
      notes.push("Saved the current brief and headlines to History.");
    } else if (action.kind === "auto-archive") {
      // Same rank score as News, then the same keyword / topic / source / age filters as breaking news.
      const ranked = rankStories(stories, desk.prefs, "all", Date.now(), desk.newsVotes ?? []).filter((story) => breakingMatches(story, action, desk.prefs));
      const minScore = action.minScore ?? AUTO_ARCHIVE_DEFAULTS.minScore;
      const brain = useBrain.getState;
      const report = await runAutoArchive(
        ranked,
        {
          minScore,
          para: action.para ?? AUTO_ARCHIVE_DEFAULTS.para,
          analyzeMissing: action.analyzeMissing === true,
          maxAnalyses: action.maxAnalyses ?? AUTO_ARCHIVE_DEFAULTS.maxAnalyses,
          maxSaves: action.maxSaves ?? AUTO_ARCHIVE_DEFAULTS.maxSaves,
        },
        seen,
        {
          notes: () => brain().notes,
          fetchArticle: async (url) => {
            const res = await fetchArticle({ data: { url } });
            return { text: res.text ?? "", access: res.access, note: res.note ?? "" };
          },
          analyze: (material) => askTask(useDesk.getState().prefs, "newsNote", material),
          // Same capture() / updateNote() path as Save to Brain on News. capture() also marks the note to open on
          // the Brain page; a background save should not do that, so the previous value is put back.
          capture: async (input) => {
            const pending = brain().pendingNoteId;
            const id = await brain().capture(input);
            brain().setPendingNoteId(pending);
            return id;
          },
          update: (id, patch) => brain().updateNote(id, patch),
        },
      );
      seen = report.seen;
      const body = describeArchive(report, minScore);
      notes.push(body);
      if (report.saved + report.stubbed + report.upgraded + report.failed > 0) {
        const titles = report.titles.slice(0, 5).join(" · ");
        desk.addAutomationNotice({ automationId: rule.id, title: rule.name, body: titles ? `${body} ${titles}` : body });
        if (rule.notify) ping(rule.name, body);
      }
    } else if (action.kind === "price-move") {
      const moved = quotes.filter((quote) => !quote.error && Math.abs(quote.changePct) >= action.thresholdPct);
      if (moved.length === 0) notes.push(`No symbol moved ${action.thresholdPct}% or more.`);
      else {
        const body = moved.map((quote) => `${quote.symbol} ${pct(quote.changePct)}`).join(", ");
        notes.push(body);
        desk.addAutomationNotice({ automationId: rule.id, title: rule.name, body });
        if (rule.notify) ping(rule.name, body);
      }
    } else {
      const body = action.message.trim() || rule.name;
      notes.push(body);
      desk.addAutomationNotice({ automationId: rule.id, title: rule.name, body });
      if (rule.notify) ping(rule.name, body);
    }
  }
  useDesk.getState().patchAutomation(rule.id, {
    lastRunAt: new Date().toISOString(),
    lastNote: notes.join(" ").slice(0, 500),
    seenUrls: seen.slice(0, 600),
  });
}

let latestStories: Story[] = [];
let latestQuotes: Quote[] = [];
let latestReload = () => {};

export function AutomateRunner({
  stories,
  quotes,
  reloadNews,
}: {
  stories: Story[];
  quotes: Quote[];
  reloadNews: () => void;
}) {
  const reloadRef = useRef(reloadNews);
  const storiesRef = useRef(stories);
  const quotesRef = useRef(quotes);
  reloadRef.current = reloadNews;
  storiesRef.current = stories;
  quotesRef.current = quotes;
  latestStories = stories;
  latestQuotes = quotes;
  latestReload = reloadNews;

  useEffect(() => {
    let dead = false;
    let running = false;
    const tick = async () => {
      if (dead || running) return;
      running = true;
      try {
        const due = (useDesk.getState().automations ?? []).filter((rule) => automationIsDue(rule));
        for (const rule of due) {
          if (dead) return;
          await runRule(rule, storiesRef.current, quotesRef.current, () => reloadRef.current());
        }
      } finally {
        running = false;
      }
    };
    const first = window.setTimeout(() => void tick(), 4000);
    const id = window.setInterval(() => void tick(), 30000);
    return () => {
      dead = true;
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);

  return null;
}

export function Automate() {
  const automations = useDesk((s) => s.automations) ?? [];
  const prefs = useDesk((s) => s.prefs);
  const addAutomation = useDesk((s) => s.addAutomation);
  const patchAutomation = useDesk((s) => s.patchAutomation);
  const removeAutomation = useDesk((s) => s.removeAutomation);
  const storiesReady = useDesk((s) => s.prefs.sources.filter((source) => source.enabled).length);
  const [openId, setOpenId] = useState<string | null>(automations[0]?.id ?? null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [asking, setAsking] = useState(false);
  const [askNote, setAskNote] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof Notification === "undefined" || !window.isSecureContext) {
      setPermission("unsupported");
      return;
    }
    setPermission(Notification.permission);
    let status: PermissionStatus | null = null;
    const sync = () => {
      if (!status) return;
      setPermission(status.state === "prompt" ? "default" : status.state);
    };
    void navigator.permissions
      ?.query({ name: "notifications" })
      .then((next) => {
        status = next;
        sync();
        next.onchange = sync;
      })
      .catch(() => undefined);
    return () => {
      if (status) status.onchange = null;
    };
  }, []);

  function allowNotifications() {
    if (typeof Notification === "undefined" || !window.isSecureContext) {
      setPermission("unsupported");
      setAskNote(null);
      return;
    }
    setAsking(true);
    setAskNote(null);
    const started = performance.now();
    const finish = (result: NotificationPermission) => {
      setAsking(false);
      const current = typeof Notification === "undefined" ? result : Notification.permission;
      if (result === "granted" || current === "granted") {
        setPermission("granted");
        setAskNote(null);
        try {
          new Notification(APP_NAME, { body: "Notifications are on. Automations can ping this device while the desk is open." });
        } catch {
          setAskNote("Permission was granted, but this window could not post one. Alerts still collect on this page.");
        }
        return;
      }
      if (result === "denied" || current === "denied") {
        setPermission("denied");
        setAskNote("The browser blocked notifications. Allow this site in the browser's site settings, then try again. Alerts still collect on this page.");
        return;
      }
      setPermission("default");
      if (performance.now() - started < 250) {
        setAskNote("This window did not open a notification prompt. Open the desk in its own browser tab and allow them there. Alerts still collect on this page.");
        return;
      }
      setAskNote("The prompt was closed before a choice. Press Allow notifications and choose Allow.");
    };
    try {
      const pending = Notification.requestPermission();
      if (pending && typeof pending.then === "function") {
        void pending.then(finish).catch(() => {
          setAsking(false);
          setAskNote("This window cannot ask for notifications. Open the desk in its own browser tab and allow them there. Alerts still collect on this page.");
        });
        return;
      }
      setAsking(false);
      setAskNote("This browser did not open a notification prompt. Alerts still collect on this page.");
    } catch {
      setAsking(false);
      setAskNote("This window cannot ask for notifications. Open the desk in its own browser tab and allow them there. Alerts still collect on this page.");
    }
  }

  function patchAction(rule: Automation, actionId: string, patch: Partial<AutomationAction>) {
    patchAutomation(rule.id, {
      actions: rule.actions.map((action) => (action.id === actionId ? { ...action, ...patch } : action)),
    });
  }

  function moveAction(rule: Automation, actionId: string, dir: -1 | 1) {
    const index = rule.actions.findIndex((action) => action.id === actionId);
    const next = index + dir;
    if (index < 0 || next < 0 || next >= rule.actions.length) return;
    const actions = [...rule.actions];
    const [item] = actions.splice(index, 1);
    actions.splice(next, 0, item!);
    patchAutomation(rule.id, { actions });
  }

  async function runNow(rule: Automation) {
    setRunningId(rule.id);
    try {
      await runRule(rule, latestStories, latestQuotes, latestReload);
    } finally {
      setRunningId(null);
    }
  }

  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">While this desk is open</p>
          <h1 className="text-2xl font-semibold tracking-tight">Automate</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Each automation can run one or several actions on a timer, at a time of day, or once. Breaking news uses the feeds already loaded
            {storiesReady ? ` from ${storiesReady} sources` : ""}. A refresh is picked up on the following run. Nothing here runs after you close the desk.
          </p>
        </div>
        {/* 1.2.11 fix 5: status lines are left-aligned like the intro beside them. */}
        <div className="grid max-w-xs justify-items-start gap-1" data-notify-status>
          {permission === "granted" ? (
            <p className="text-sm text-muted">Notifications are on.</p>
          ) : permission === "unsupported" ? (
            <p className="max-w-xs text-left text-sm text-muted" data-notify-unsupported>{notifyUnsupportedText()}</p>
          ) : (
            <Button tone="ghost" onClick={allowNotifications} disabled={asking}>
              <Bell className="size-4" />
              {asking ? "Asking…" : "Allow notifications"}
            </Button>
          )}
          {askNote ? <p className="max-w-xs text-left text-sm text-muted">{askNote}</p> : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          tone="solid"
          onClick={() => {
            const rule = blankRule({
              name: "Breaking news",
              mode: "interval",
              everyMinutes: 15,
              windowStart: "07:00",
              windowEnd: "22:00",
              actions: [
                blankAction("refresh-news"),
                {
                  ...blankAction("breaking-news"),
                  topicIds: [...prefs.topics].sort((a, b) => b.weight - a.weight).slice(0, 3).map((topic) => topic.id),
                  withinHours: 6,
                },
              ],
            });
            addAutomation(rule);
            setOpenId(rule.id);
          }}
        >
          Breaking news
        </Button>
        <Button
          tone="ghost"
          onClick={() => {
            const rule = blankRule({
              name: "Morning brief",
              mode: "clock",
              time: "07:30",
              days: [1, 2, 3, 4, 5],
              lastRunAt: null,
              actions: [blankAction("write-brief"), blankAction("save-history")],
            });
            addAutomation(rule);
            setOpenId(rule.id);
          }}
        >
          Weekday brief
        </Button>
        <Button
          tone="ghost"
          onClick={() => {
            const rule = blankRule({
              name: "Price moves",
              mode: "interval",
              everyMinutes: 30,
              actions: [{ ...blankAction("price-move"), thresholdPct: 2 }],
            });
            addAutomation(rule);
            setOpenId(rule.id);
          }}
        >
          Price moves
        </Button>
        <Button
          tone="ghost"
          onClick={() => {
            const rule = blankRule({
              name: "Hazard alerts",
              mode: "interval",
              everyMinutes: 15,
              actions: [blankAction("hazard-quake"), blankAction("hazard-volcano"), blankAction("hazard-storm")],
            });
            addAutomation(rule);
            setOpenId(rule.id);
          }}
        >
          Hazard alerts
        </Button>
        <Button
          tone="ghost"
          onClick={() => {
            const rule = blankRule({
              name: "Auto-save top stories",
              mode: "interval",
              everyMinutes: 60,
              // First timed run an hour from now, so the threshold can be set first (Run now tries it at once).
              actions: [blankAction("auto-archive")],
            });
            addAutomation(rule);
            setOpenId(rule.id);
          }}
        >
          Auto-save top stories
        </Button>
        <Button
          tone="quiet"
          onClick={() => {
            const rule = blankRule({ name: "Custom", actions: [blankAction("reminder")] });
            addAutomation(rule);
            setOpenId(rule.id);
          }}
        >
          Custom
        </Button>
      </div>

      <AutomationNotices />

      {automations.length === 0 ? (
        <Panel title="Nothing scheduled">
          <Empty>Start with breaking news, a weekday brief, or a custom reminder. You can stack several actions on one schedule.</Empty>
        </Panel>
      ) : (
        automations.map((rule) => {
          const open = openId === rule.id;
          return (
            <Panel
              key={rule.id}
              title={rule.name || "Automation"}
              kicker={scheduleLabel(rule)}
              action={
                <div className="flex items-center gap-2">
                  <Chip kind="checkbox" active={rule.enabled} onClick={() => patchAutomation(rule.id, { enabled: !rule.enabled })}>
                    {rule.enabled ? "On" : "Off"}
                  </Chip>
                  <IconButton label={open ? "Collapse" : "Edit"} onClick={() => setOpenId(open ? null : rule.id)}>
                    {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                  </IconButton>
                </div>
              }
            >
              {rule.lastNote ? <p className="text-sm text-muted">{rule.lastNote}</p> : <p className="text-sm text-muted">Has not run yet.</p>}
              {open ? (
                <div className="mt-3 grid gap-3">
                  <label className="grid gap-1 text-xs text-muted">
                    Name
                    <TextInput value={rule.name} onChange={(event) => patchAutomation(rule.id, { name: event.target.value })} />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ["interval", "Every"],
                        ["clock", "Time of day"],
                        ["once", "Once"],
                      ] as const
                    ).map(([id, label]) => (
                      <Chip key={id} active={rule.mode === id} onClick={() => patchAutomation(rule.id, id === "once" ? { mode: id, lastRunAt: null } : { mode: id })}>
                        {label}
                      </Chip>
                    ))}
                  </div>
                  {rule.mode === "interval" ? (
                    <label className="grid max-w-xs gap-1 text-xs text-muted">
                      Minutes between runs
                      <TextInput
                        type="number"
                        min={1}
                        max={10080}
                        value={rule.everyMinutes}
                        onChange={(event) => patchAutomation(rule.id, { everyMinutes: Number(event.target.value) || 1 })}
                      />
                    </label>
                  ) : null}
                  {rule.mode === "clock" ? (
                    <div className="grid gap-2">
                      <label className="grid max-w-xs gap-1 text-xs text-muted">
                        Local time
                        <TextInput type="time" value={rule.time} onChange={(event) => patchAutomation(rule.id, { time: event.target.value })} />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {DAYS.map((label, index) => (
                          <Chip
                            kind="checkbox"
                            key={label}
                            active={rule.days.includes(index)}
                            onClick={() =>
                              patchAutomation(rule.id, {
                                days: rule.days.includes(index) ? rule.days.filter((day) => day !== index) : [...rule.days, index].sort(),
                              })
                            }
                          >
                            {label}
                          </Chip>
                        ))}
                      </div>
                      <p className="text-xs text-muted">No day selected means every day.</p>
                    </div>
                  ) : null}
                  {rule.mode === "once" ? (
                    <label className="grid max-w-xs gap-1 text-xs text-muted">
                      Run at
                      <TextInput type="datetime-local" value={rule.onceAt} onChange={(event) => patchAutomation(rule.id, { onceAt: event.target.value, lastRunAt: null })} />
                    </label>
                  ) : null}
                  {rule.mode !== "once" ? (
                    <div className="grid gap-2 @min-[40rem]:grid-cols-2">
                      <label className="grid gap-1 text-xs text-muted">
                        Only after
                        <TextInput type="time" value={rule.windowStart} onChange={(event) => patchAutomation(rule.id, { windowStart: event.target.value })} />
                      </label>
                      <label className="grid gap-1 text-xs text-muted">
                        Only before
                        <TextInput type="time" value={rule.windowEnd} onChange={(event) => patchAutomation(rule.id, { windowEnd: event.target.value })} />
                      </label>
                    </div>
                  ) : null}
                  <label className="flex items-center gap-2 text-sm text-fg">
                    <input
                      type="checkbox"
                      className="hud-checkbox"
                      checked={rule.notify}
                      onChange={(event) => patchAutomation(rule.id, { notify: event.target.checked })}
                    />
                    Also send a browser notification
                  </label>
                  <div className="grid gap-3">
                    {rule.actions.map((action, index) => (
                      <div key={action.id} className="grid gap-2 rounded-md border border-line p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-medium text-fg">
                            {index + 1}. {ACTION_LABEL[action.kind]}
                          </p>
                          <div className="flex items-center gap-1">
                            <IconButton label="Move action up" disabled={index === 0} onClick={() => moveAction(rule, action.id, -1)}>
                              <ChevronUp className="size-4" />
                            </IconButton>
                            <IconButton label="Move action down" disabled={index === rule.actions.length - 1} onClick={() => moveAction(rule, action.id, 1)}>
                              <ChevronDown className="size-4" />
                            </IconButton>
                            <IconButton
                              label="Remove action"
                              disabled={rule.actions.length === 1}
                              onClick={() => patchAutomation(rule.id, { actions: rule.actions.filter((item) => item.id !== action.id) })}
                            >
                              <Trash2 className="size-4" />
                            </IconButton>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(Object.keys(ACTION_LABEL) as AutomationActionKind[]).map((kind) => (
                            <Chip key={kind} active={action.kind === kind} onClick={() =>
                                patchAction(
                                  rule,
                                  action.id,
                                  action.kind === kind
                                    ? { kind }
                                    : HAZARD_ACTION[kind]
                                      ? { kind, minMagnitude: blankAction(kind).minMagnitude, region: action.region ?? "" }
                                      : kind === "auto-archive"
                                        ? { kind, ...AUTO_ARCHIVE_DEFAULTS, ...pickArchive(action) }
                                        : { kind },
                                )
                              }>
                              {ACTION_LABEL[kind]}
                            </Chip>
                          ))}
                        </div>
                        {action.kind === "auto-archive" ? <AutoArchiveFields action={action} onPatch={(patch) => patchAction(rule, action.id, patch)} /> : null}
                        {action.kind === "breaking-news" || action.kind === "auto-archive" ? (
                          <div className="grid gap-2">
                            <label className="grid gap-1 text-xs text-muted">
                              {action.kind === "auto-archive" ? "Optional: only stories with these keywords or ticked topics. Leave both empty for any story over the score." : "Keywords, comma-separated. Leave empty to use only the topics you tick."}
                              <TextInput
                                value={action.keywords}
                                placeholder="ceasefire, earnings, outage"
                                onChange={(event) => patchAction(rule, action.id, { keywords: event.target.value })}
                              />
                            </label>
                            <div className="flex flex-wrap gap-2">
                              {prefs.topics.map((topic) => (
                                <Chip
                                  kind="checkbox"
                                  key={topic.id}
                                  active={action.topicIds.includes(topic.id)}
                                  onClick={() =>
                                    patchAction(rule, action.id, {
                                      topicIds: action.topicIds.includes(topic.id)
                                        ? action.topicIds.filter((id) => id !== topic.id)
                                        : [...action.topicIds, topic.id],
                                    })
                                  }
                                >
                                  {topic.name}
                                </Chip>
                              ))}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {prefs.sources
                                .filter((source) => source.enabled)
                                .map((source) => (
                                  <Chip
                                    kind="checkbox"
                                    key={source.id}
                                    active={action.sourceIds.includes(source.id)}
                                    onClick={() =>
                                      patchAction(rule, action.id, {
                                        sourceIds: action.sourceIds.includes(source.id)
                                          ? action.sourceIds.filter((id) => id !== source.id)
                                          : [...action.sourceIds, source.id],
                                      })
                                    }
                                  >
                                    {source.name}
                                  </Chip>
                                ))}
                            </div>
                            <p className="text-xs text-muted">No source selected means every enabled feed. No keyword and no topic means any {action.kind === "auto-archive" ? "story over the score" : "new story"}.</p>
                            <label className="grid max-w-xs gap-1 text-xs text-muted">
                              Only if published within hours. 0 ignores age.
                              <TextInput
                                type="number"
                                min={0}
                                max={168}
                                value={action.withinHours}
                                onChange={(event) => patchAction(rule, action.id, { withinHours: Number(event.target.value) || 0 })}
                              />
                            </label>
                          </div>
                        ) : null}
                        {action.kind === "price-move" ? (
                          <label className="grid max-w-xs gap-1 text-xs text-muted">
                            Notify when a watchlist symbol moves at least this percent
                            <TextInput
                              type="number"
                              min={0.1}
                              step={0.1}
                              value={action.thresholdPct}
                              onChange={(event) => patchAction(rule, action.id, { thresholdPct: Number(event.target.value) || 1 })}
                            />
                          </label>
                        ) : null}
                        {HAZARD_ACTION[action.kind] ? (
                          <div className="grid gap-2 sm:grid-cols-3" data-hazard-action={action.kind}>
                            <label className="grid gap-1 text-xs text-muted">
                              {action.kind === "hazard-quake" ? "Magnitude at least" : action.kind === "hazard-storm" ? "Max wind at least (kt, 0 = any storm)" : "Alert level at least (1 minor, 2 orange/watch, 3 red/warning)"}
                              <TextInput
                                type="number"
                                min={0}
                                step={action.kind === "hazard-quake" ? 0.1 : 1}
                                value={action.minMagnitude ?? 0}
                                onChange={(event) => patchAction(rule, action.id, { minMagnitude: Number(event.target.value) || 0 })}
                              />
                            </label>
                            <label className="grid gap-1 text-xs text-muted">
                              Region (optional: words like "japan, chile" or "lat,lon,km")
                              <TextInput value={action.region ?? ""} placeholder="anywhere" onChange={(event) => patchAction(rule, action.id, { region: event.target.value })} />
                            </label>
                            <label className="grid gap-1 text-xs text-muted">
                              Only events from the last hours
                              <TextInput type="number" min={1} max={168} value={action.withinHours} onChange={(event) => patchAction(rule, action.id, { withinHours: Number(event.target.value) || 6 })} />
                            </label>
                            <p className="text-xs text-muted sm:col-span-3">
                              {action.kind === "hazard-quake"
                                ? "One notice per new quake. Feeds come from the GEO sources in Settings."
                                : action.kind === "hazard-storm"
                                  ? "Fires for a new storm and again when it moves up a category (tropical storm → hurricane/typhoon → major)."
                                  : "Fires for a volcano newly at that level and again when its level rises."}
                            </p>
                          </div>
                        ) : null}
                        {action.kind === "reminder" ? (
                          <label className="grid gap-1 text-xs text-muted">
                            Message
                            <TextArea rows={2} value={action.message} onChange={(event) => patchAction(rule, action.id, { message: event.target.value })} />
                          </label>
                        ) : null}
                        {action.kind === "write-brief" ? (
                          <p className="text-sm text-muted">Writes the brief from the stories loaded at that moment, using the brief instruction in Settings.</p>
                        ) : null}
                        {action.kind === "save-history" ? (
                          <p className="text-sm text-muted">Stores the current brief, top headlines, and watchlist on History.</p>
                        ) : null}
                        {action.kind === "refresh-news" ? (
                          <p className="text-sm text-muted">Reloads feeds. Put breaking news after this if you want the next run to see the new stories.</p>
                        ) : null}
                      </div>
                    ))}
                    <Button tone="ghost" onClick={() => patchAutomation(rule.id, { actions: [...rule.actions, blankAction("reminder")] })}>
                      Add an action
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button tone="ghost" disabled={runningId !== null} onClick={() => void runNow(rule)}>
                      {runningId === rule.id ? "Running…" : "Run now"}
                    </Button>
                    <Button tone="quiet" onClick={() => removeAutomation(rule.id)}>
                      Delete automation
                    </Button>
                  </div>
                </div>
              ) : null}
            </Panel>
          );
        })
      )}
    </div>
  );
}

function scheduleLabel(rule: Automation): string {
  if (rule.mode === "once") return rule.onceAt ? `Once at ${rule.onceAt.replace("T", " ")}` : "Once, time not set";
  if (rule.mode === "clock") {
    const days = rule.days.length === 0 ? "every day" : rule.days.map((day) => DAYS[day]).join(", ");
    return `${rule.time} · ${days}`;
  }
  const window = rule.windowStart || rule.windowEnd ? ` · ${rule.windowStart || "00:00"}–${rule.windowEnd || "23:59"}` : "";
  return `Every ${rule.everyMinutes} min${window}`;
}

function pickArchive(action: AutomationAction): Partial<AutomationAction> {
  const out: Partial<AutomationAction> = {};
  if (action.minScore !== undefined) out.minScore = action.minScore;
  if (action.para !== undefined) out.para = action.para;
  if (action.analyzeMissing !== undefined) out.analyzeMissing = action.analyzeMissing;
  if (action.maxAnalyses !== undefined) out.maxAnalyses = action.maxAnalyses;
  if (action.maxSaves !== undefined) out.maxSaves = action.maxSaves;
  return out;
}

function AutoArchiveFields({ action, onPatch }: { action: AutomationAction; onPatch: (patch: Partial<AutomationAction>) => void }) {
  const prefs = useDesk((s) => s.prefs);
  const votes = useDesk((s) => s.newsVotes);
  const minScore = action.minScore ?? AUTO_ARCHIVE_DEFAULTS.minScore;
  const ranked = rankStories(latestStories, prefs, "all", undefined, votes ?? []).filter((story) => breakingMatches(story, action, prefs));
  const over = ranked.filter((story) => story.score >= minScore).length;
  const top = ranked[0]?.score;
  return (
    <div className="grid gap-2" data-auto-archive>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-xs text-muted">
          Save stories with a News score of at least
          <TextInput type="number" min={0} step={0.5} value={minScore} onChange={(event) => onPatch({ minScore: Math.max(0, Number(event.target.value) || 0) })} />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          Most articles fetched per run
          <TextInput type="number" min={1} max={25} value={action.maxSaves ?? AUTO_ARCHIVE_DEFAULTS.maxSaves} onChange={(event) => onPatch({ maxSaves: Math.min(25, Math.max(1, Math.round(Number(event.target.value) || 1))) })} />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          Brain folder
          <select className="hud-input hud-input--select" value={action.para ?? AUTO_ARCHIVE_DEFAULTS.para} onChange={(event) => onPatch({ para: event.target.value as AutomationAction["para"] })}>
            {FOLDERS.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted">
        {latestStories.length
          ? `${over} of ${ranked.length} matching loaded ${ranked.length === 1 ? "story is" : "stories are"} at or above ${minScore} now${top !== undefined ? ` (top score ${top.toFixed(1)})` : ""}.`
          : "Open News once so stories are loaded; the score is the same one News shows."}{" "}
        Each story is saved once, tagged auto-saved. If the full article cannot be read (paywall or a dead link), the note keeps the title, date, source, summary and link, and says the full text was unavailable.
      </p>
      <label className="flex items-center gap-2 text-sm text-fg">
        <input type="checkbox" className="hud-checkbox" checked={action.analyzeMissing === true} onChange={(event) => onPatch({ analyzeMissing: event.target.checked })} />
        When the full text is missing, add a short model analysis from the title and summary
      </label>
      {action.analyzeMissing ? (
        <label className="grid max-w-xs gap-1 text-xs text-muted">
          Most model analyses per run
          <TextInput type="number" min={0} max={10} value={action.maxAnalyses ?? AUTO_ARCHIVE_DEFAULTS.maxAnalyses} onChange={(event) => onPatch({ maxAnalyses: Math.min(10, Math.max(0, Math.round(Number(event.target.value) || 0))) })} />
        </label>
      ) : null}
    </div>
  );
}
