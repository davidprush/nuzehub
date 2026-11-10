import { useState } from "react";
import { HudOptBox } from "@/components/hud/controls";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { parseIcs } from "@/lib/desk/ics";
import { askTask } from "@/lib/desk/ai";
import { AiControls } from "@/components/desk/ai-controls";
import { useDesk } from "@/lib/desk/store";
import { clock, dayKey, dueTone, isSameDay, isTaskDone } from "@/lib/desk/time";
import type { Recurrence, Task, TaskPriority } from "@/lib/desk/types";
import { Markdown } from "@/components/desk/markdown";
import { Button, Chip, Empty, Panel, TextInput } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { postOnX } from "@/components/desk/x-account";

export function Day() {
  const tasks = useDesk((s) => s.tasks);
  const events = useDesk((s) => s.events);
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const addTask = useDesk((s) => s.addTask);
  const patchTask = useDesk((s) => s.patchTask);
  const toggleTask = useDesk((s) => s.toggleTask);
  const removeTask = useDesk((s) => s.removeTask);
  const moveTask = useDesk((s) => s.moveTask);
  const reorderTasks = useDesk((s) => s.reorderTasks);
  const setTaskOrder = useDesk((s) => s.setTaskOrder);
  const addEvent = useDesk((s) => s.addEvent);
  const removeEvent = useDesk((s) => s.removeEvent);
  const importEvents = useDesk((s) => s.importEvents);
  const clearEvents = useDesk((s) => s.clearEvents);
  const xAccount = useDesk((s) => s.xAccount);

  const startFocus = useDesk((s) => s.startFocus);
  const [title, setTitle] = useState("");
  const [recurrence, setRecurrence] = useState<Recurrence>("once");
  const [priority, setPriority] = useState<TaskPriority>("none");
  const [due, setDue] = useState("");
  const [filter, setFilter] = useState<"all" | "open" | "due" | "high">("all");
  const [eventTitle, setEventTitle] = useState("");
  const [eventWhen, setEventWhen] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [advice, setAdvice] = useState("");
  const [adviceError, setAdviceError] = useState<string | null>(null);
  const [pending, setPending] = useState<"order" | "steps" | null>(null);
  const [goal, setGoal] = useState("");
  const [steps, setSteps] = useState("");

  const todayKey = dayKey();
  const doneCount = tasks.filter((task) => isTaskDone(task)).length;
  const shownTasks = tasks.filter((task) => {
    if (filter === "open") return !isTaskDone(task);
    if (filter === "due") return Boolean(task.due) && !isTaskDone(task);
    if (filter === "high") return task.priority === "high" && !isTaskDone(task);
    return true;
  });
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + index);
    const key = dayKey(date);
    return {
      key,
      label: date.toLocaleDateString(undefined, { weekday: "narrow" }),
      day: date.getDate(),
      events: events.filter((event) => isSameDay(event.start, date)).length,
      due: tasks.filter((task) => task.due === key && !isTaskDone(task, date)).length,
      today: key === todayKey,
    };
  });
  const today = events
    .filter((event) => isSameDay(event.start))
    .slice()
    .sort((a, b) => a.start.localeCompare(b.start));

  async function suggestOrder() {
    setPending("order");
    setAdviceError(null);
    const open = tasks.filter((task) => !isTaskDone(task));
    const result = await askTask(
      prefs,
      "dayOrder",
      ["Calendar:", today.map((event) => `- ${clock(event.start, event.allDay)} ${event.title}`).join("\n") || "- none", "Tasks:", open.map((task) => `- ${task.title}`).join("\n") || "- none"].join("\n"),
    );
    setPending(null);
    if (!result.ok) {
      setAdviceError(result.error);
      return;
    }
    setAdvice(result.text);
  }

  function applyAdvice() {
    const lines = advice
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*#{1,6}\s+/, "")
          .replace(/^\s*\d+[.)\-\s]+/, "")
          .replace(/^[-*•]\s+/, "")
          .replace(/\*\*([^*]+)\*\*/g, "$1")
          .replace(/__([^_\n]+)__/g, "$1")
          .replace(/`([^`]+)`/g, "$1")
          .trim(),
      )
      .filter((line) => line.length > 1 && !/^[-*_|]{3,}$/.test(line));
    const remaining = [...tasks];
    const next: Task[] = [];
    for (const line of lines) {
      const index = remaining.findIndex((task) => task.title.toLowerCase() === line.toLowerCase());
      if (index >= 0) next.push(remaining.splice(index, 1)[0]);
    }
    if (next.length === 0) {
      setAdviceError("None of those lines matched a task title, so the list was left as it is.");
      return;
    }
    setTaskOrder([...next, ...remaining]);
  }

  async function breakGoal() {
    const text = goal.trim();
    if (!text) return;
    setPending("steps");
    setAdviceError(null);
    const result = await askTask(prefs, "daySteps", `Goal: ${text}`);
    setPending(null);
    if (!result.ok) {
      setAdviceError(result.error);
      return;
    }
    setSteps(result.text);
  }

  function addSteps() {
    const lines = steps
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*#{1,6}\s+/, "")
          .replace(/^\s*\d+[.)\-\s]+/, "")
          .replace(/^[-*•]\s+/, "")
          .replace(/\*\*([^*]+)\*\*/g, "$1")
          .replace(/__([^_\n]+)__/g, "$1")
          .replace(/`([^`]+)`/g, "$1")
          .trim(),
      )
      .filter((line) => line.length > 1 && !/^[-*_|]{3,}$/.test(line));
    for (const line of lines.reverse()) addTask(line, "once");
    setSteps("");
    setGoal("");
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">Checklist and calendar</p>
          <h1 className="text-2xl font-semibold tracking-tight">The day</h1>
          <p className="mt-1 text-sm text-muted">
            {doneCount} of {tasks.length} done
            {tasks.some((task) => dueTone(task.due) === "overdue" && !isTaskDone(task)) ? " · overdue items first in the brief" : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button tone="ghost" onClick={() => startFocus(25)}>
            Focus 25
          </Button>
          <Button tone="ghost" onClick={() => startFocus(50)}>
            Focus 50
          </Button>
          {xAccount ? (
            <Button
              tone="ghost"
              onClick={() =>
                postOnX(
                  tasks
                    .filter((task) => !isTaskDone(task))
                    .slice(0, 8)
                    .map((task) => task.title)
                    .join("\n") || "Today is clear.",
                )
              }
            >
              Post on X
            </Button>
          ) : null}
        </div>
      </div>
      <SectionStack page="day" reorder={false}>
      <Section id="week" label="Week">
      <div className="grid grid-cols-7 gap-1">
        {week.map((item) => (
          <div
            key={item.key}
            title={[item.events ? `${item.events} events` : "", item.due ? `${item.due} due` : ""].filter(Boolean).join(", ") || "Clear"}
            className={`rounded-md border px-1 py-2 text-center ${item.today ? "border-accent bg-surface" : "border-line"}`}
          >
            <p className="text-xs text-muted uppercase">{item.label}</p>
            <p className="text-sm text-fg">{item.day}</p>
            <p className="text-xs text-muted">{item.events + item.due || "·"}</p>
          </div>
        ))}
      </div>
      </Section>
      <Section id="model" label="What the day model is told">
      {prefs.showDayModel !== true ? (
        <div className="flex justify-end">
          <Button tone="quiet" onClick={() => patchPrefs({ showDayModel: true })}>
            Show what the day model is told
          </Button>
        </div>
      ) : (
        <AiControls
          tasks={["dayOrder", "daySteps"]}
          title="What the day model is told"
          action={
            <Button tone="quiet" onClick={() => patchPrefs({ showDayModel: false })}>
              Hide
            </Button>
          }
        />
      )}
      </Section>
      </SectionStack>
      <div className="grid items-start gap-4 @min-[64rem]:grid-cols-2">
      <Section id="tasks" label="Tasks">
        <Panel title="Tasks">
          <form
            className="mb-4 grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              addTask(title, recurrence, { priority, due: due || null });
              setTitle("");
              setDue("");
              setPriority("none");
            }}
          >
            <label className="text-sm text-muted" htmlFor="task-title">
              Add a task
            </label>
            <TextInput
              id="task-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What needs doing"
            />
            <div className="flex flex-wrap gap-2">
              {(["none", "low", "normal", "high"] as TaskPriority[]).map((item) => (
                <Chip key={item} active={priority === item} onClick={() => setPriority(item)}>
                  {item}
                </Chip>
              ))}
            </div>
            <TextInput aria-label="Due date" type="date" value={due} onChange={(event) => setDue(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              {(["once", "daily", "weekly"] as Recurrence[]).map((item) => (
                <Chip key={item} active={recurrence === item} onClick={() => setRecurrence(item)}>
                  {item}
                </Chip>
              ))}
              <Button tone="solid" type="submit">
                Add
              </Button>
            </div>
          </form>
          <div className="mb-3 flex flex-wrap gap-2">
            {(
              [
                ["all", "All"],
                ["open", "Open"],
                ["due", "Due"],
                ["high", "High"],
              ] as const
            ).map(([id, label]) => (
              <Chip key={id} active={filter === id} onClick={() => setFilter(id)}>
                {label}
              </Chip>
            ))}
          </div>
          {tasks.length === 0 ? (
            <Empty>No tasks yet.</Empty>
          ) : shownTasks.length === 0 ? (
            <Empty>Nothing in this filter.</Empty>
          ) : (
            <ul className="grid gap-2">
              {shownTasks.map((task) => {
                const done = isTaskDone(task);
                const index = tasks.findIndex((item) => item.id === task.id);
                const tone = dueTone(task.due);
                const dueText = tone === "overdue" ? "Overdue" : tone === "today" ? "Due today" : task.due ?? "";
                return (
                  <li
                    key={task.id}
                    draggable={filter === "all"}
                    onDragStart={() => setDragId(task.id)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => {
                      if (dragId && filter === "all") reorderTasks(dragId, task.id);
                      setDragId(null);
                    }}
                    className="flex flex-wrap items-center gap-1.5 border-b border-[color-mix(in_srgb,var(--color-line)_60%,transparent)] px-1 py-1 hover:bg-surface-2"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={done}
                      onClick={() => toggleTask(task.id)}
                      aria-label={`Done: ${task.title}`}
                      className="hud-opt size-7 shrink-0 justify-center !px-0"
                    >
                      <HudOptBox checked={done} />
                    </button>
                    <div className="min-w-0 flex-1 basis-56">
                      <p className={`text-sm break-words ${done ? "text-muted line-through" : "text-fg"}`}>{task.title}</p>
                      <p className="text-xs text-muted">
                        {task.recurrence}
                        {task.priority && task.priority !== "none" ? ` · ${task.priority}` : ""}
                        {dueText ? <span className={tone === "overdue" ? " text-down" : ""}> · {dueText}</span> : ""}
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className="hud-btn"
                      onClick={() => patchTask(task.id, { priority: nextPriority(task.priority) })}
                    >
                      {task.priority && task.priority !== "none" ? task.priority : "Priority"}
                    </button>
                    <input
                      aria-label={`Due date for ${task.title}`}
                      type="date"
                      value={task.due ?? ""}
                      onChange={(event) => patchTask(task.id, { due: event.target.value || null })}
                      className="hud-input w-34"
                    />
                    <button
                      type="button"
                      className="hud-btn hud-btn--primary"
                      onClick={() => startFocus(25, task)}
                    >
                      Focus
                    </button>
                    <button
                      type="button"
                      aria-label="Move up"
                      disabled={index === 0 || filter !== "all"}
                      onClick={() => moveTask(task.id, -1)}
                      className="hud-btn hud-btn--quiet hud-btn--icon"
                    >
                      <ChevronUp className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Move down"
                      disabled={index === tasks.length - 1 || filter !== "all"}
                      onClick={() => moveTask(task.id, 1)}
                      className="hud-btn hud-btn--quiet hud-btn--icon"
                    >
                      <ChevronDown className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${task.title}`}
                      onClick={() => removeTask(task.id)}
                      className="hud-btn hud-btn--quiet hud-btn--danger hud-btn--icon"
                    >
                      <Trash2 className="size-4" />
                    </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button tone="ghost" onClick={() => void suggestOrder()} disabled={pending !== null}>
              {pending === "order" ? "Asking your model…" : "Suggest an order"}
            </Button>
            {advice ? (
              <Button tone="solid" onClick={applyAdvice}>
                Apply matching titles
              </Button>
            ) : null}
          </div>
          {adviceError ? <p className="mt-2 text-sm text-down">{adviceError}</p> : null}
          {advice ? <div className="mt-3"><Markdown text={advice} /></div> : null}
        </Panel>
      </Section>
      <div className="grid gap-4">
      <Section id="today" label="Today">
          <Panel title="Today">
            {today.length === 0 ? (
              <Empty>Nothing on the calendar for today. Add one, or import an .ics file.</Empty>
            ) : (
              <ul className="grid gap-2">
                {today.map((event) => (
                  <li key={event.id} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-fg">{event.title}</p>
                      <p className="text-xs text-muted">{clock(event.start, event.allDay)}</p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${event.title}`}
                      onClick={() => removeEvent(event.id)}
                      className="hud-btn hud-btn--quiet hud-btn--danger hud-btn--icon"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="mt-4 grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!eventTitle.trim() || !eventWhen) return;
                addEvent({
                  title: eventTitle.trim(),
                  start: new Date(eventWhen).toISOString(),
                  end: null,
                  allDay: false,
                });
                setEventTitle("");
                setEventWhen("");
              }}
            >
              <label className="text-sm text-muted" htmlFor="event-title">
                Add an event
              </label>
              <TextInput
                id="event-title"
                value={eventTitle}
                onChange={(event) => setEventTitle(event.target.value)}
                placeholder="Title"
              />
              <TextInput
                aria-label="When"
                type="datetime-local"
                value={eventWhen}
                onChange={(event) => setEventWhen(event.target.value)}
              />
              <Button tone="solid" type="submit">
                Add event
              </Button>
            </form>
            <div className="mt-3 flex flex-wrap gap-2">
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-line bg-surface-2 px-3 text-sm">
                Import .ics
                <input
                  type="file"
                  accept=".ics,text/calendar"
                  className="sr-only"
                  data-hud-ok="file-input"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    void file.text().then((text) => importEvents(parseIcs(text)));
                    event.target.value = "";
                  }}
                />
              </label>
              {events.length > 0 ? (
                <Button tone="quiet" onClick={clearEvents}>
                  Clear calendar
                </Button>
              ) : null}
            </div>
            {events.length > today.length ? (
              <p className="mt-2 text-xs text-muted">{events.length} events stored on this device.</p>
            ) : null}
          </Panel>
      </Section>
      <Section id="goal" label="Break a goal down">
          <Panel title="Break a goal down">
            <label className="text-sm text-muted" htmlFor="goal">
              A larger goal
            </label>
            <TextInput
              id="goal"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="Something too big for one checkbox"
              className="mt-2"
            />
            <div className="mt-2">
              <Button tone="ghost" onClick={() => void breakGoal()} disabled={pending !== null || !goal.trim()}>
                {pending === "steps" ? "Asking your model…" : "Make steps"}
              </Button>
            </div>
            {steps ? (
              <>
                <div className="mt-3"><Markdown text={steps} /></div>
                <div className="mt-2">
                  <Button tone="solid" onClick={addSteps}>
                    Add these as tasks
                  </Button>
                </div>
              </>
            ) : null}
          </Panel>
      </Section>
      </div>
      </div>
    </div>
  );
}

function nextPriority(current: TaskPriority | undefined): TaskPriority {
  const order: TaskPriority[] = ["none", "low", "normal", "high"];
  const index = order.indexOf(current ?? "none");
  return order[(index + 1) % order.length] ?? "none";
}
