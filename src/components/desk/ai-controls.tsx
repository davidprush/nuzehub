import { useState, type ReactNode } from "react";
import { AI_LABEL, AI_TASKS, aiSettings, defaultTaskSetting, samplingFor, systemFor, type AiTaskId } from "@/lib/desk/ai";
import { useDesk } from "@/lib/desk/store";
import type { AiTaskSetting } from "@/lib/desk/types";
import { Button, Chip, Panel } from "@/components/desk/ui";

export function AiControls({
  tasks = AI_TASKS,
  title = "What the model is told",
  kicker = "This is the system text for the action you pick. Your notes and feeds are attached separately, each time you ask.",
  action,
}: {
  tasks?: AiTaskId[];
  title?: string;
  kicker?: string;
  action?: ReactNode;
}) {
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const [task, setTask] = useState<AiTaskId>(tasks[0] ?? "brief");
  const selected = tasks.includes(task) ? task : (tasks[0] ?? "brief");
  const ai = aiSettings(prefs);
  const spec = ai.tasks[selected];
  const sampling = samplingFor(prefs, selected);

  function write(next: typeof ai) {
    patchPrefs({ ai: next });
  }

  function patchTask(patch: Partial<AiTaskSetting>) {
    write({ ...ai, tasks: { ...ai.tasks, [selected]: { ...spec, ...patch } } });
  }

  return (
    <Panel title={title} kicker={kicker} action={action}>
      <label className="block text-sm text-muted" htmlFor={`ai-system-${selected}`}>
        Voice for every action. Leave this blank to keep tone, length, and the desk rules.
      </label>
      <textarea
        id={`ai-system-${selected}`}
        value={ai.customSystem}
        onChange={(event) => write({ ...ai, customSystem: event.target.value })}
        placeholder="You are the desk model..."
        className="hud-input hud-input--area mt-2 min-h-24 w-full"
      />
      <div className="mt-3 grid gap-3 @min-[40rem]:grid-cols-2">
        <label className="text-sm text-muted">
          Default temperature {ai.temperature.toFixed(2)}
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={ai.temperature}
            onChange={(event) => write({ ...ai, temperature: Number(event.target.value) })}
            className="hud-range mt-1 w-full"
          />
        </label>
        <label className="text-sm text-muted">
          Default max tokens
          <input
            type="number"
            min={80}
            max={32768}
            value={ai.maxTokens}
            onChange={(event) => write({ ...ai, maxTokens: Number(event.target.value) || 700 })}
            className="hud-input mt-1 w-full"
          />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {tasks.map((id) => (
          <Chip key={id} active={id === selected} onClick={() => setTask(id)}>
            {AI_LABEL[id]}
          </Chip>
        ))}
      </div>
      <label className="mt-4 block text-sm text-muted" htmlFor={`ai-task-${selected}`}>
        Instruction for {AI_LABEL[selected]}
      </label>
      <textarea
        id={`ai-task-${selected}`}
        value={spec.instruction}
        onChange={(event) => patchTask({ instruction: event.target.value })}
        className="hud-input hud-input--area mt-2 min-h-28 w-full"
      />
      <div className="mt-3 grid gap-3 @min-[40rem]:grid-cols-2">
        <label className="text-sm text-muted">
          Temperature for this action
          <input
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={spec.temperature ?? ""}
            placeholder={`Default ${ai.temperature.toFixed(2)}`}
            onChange={(event) => patchTask({ temperature: event.target.value === "" ? null : Number(event.target.value) })}
            className="hud-input mt-1 w-full"
          />
        </label>
        <label className="text-sm text-muted">
          Max tokens for this action
          <input
            type="number"
            min={40}
            max={32768}
            value={spec.maxTokens ?? ""}
            placeholder={selected === "brief" ? "16384" : selected === "briefChat" ? "8192" : "Default"}
            onChange={(event) => patchTask({ maxTokens: event.target.value === "" ? null : Number(event.target.value) })}
            className="hud-input mt-1 w-full"
          />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Chip kind="checkbox" active={spec.includeTopics} onClick={() => patchTask({ includeTopics: !spec.includeTopics })}>
          Topics
        </Chip>
        <Chip kind="checkbox" active={spec.includeConcerns} onClick={() => patchTask({ includeConcerns: !spec.includeConcerns })}>
          Concerns
        </Chip>
        <Chip kind="checkbox" active={spec.includeFocus} onClick={() => patchTask({ includeFocus: !spec.includeFocus })}>
          Focus note
        </Chip>
        <Chip kind="checkbox" active={spec.includeHoldings} onClick={() => patchTask({ includeHoldings: !spec.includeHoldings })}>
          Holdings
        </Chip>
        <Button tone="quiet" onClick={() => patchTask(defaultTaskSetting(selected))}>
          Reset this action
        </Button>
      </div>
      <p className="mt-4 text-xs font-medium tracking-widest text-muted uppercase">Sent as the system message</p>
      <p className="mt-1 text-xs text-muted">
        Temperature {sampling.temperature.toFixed(2)}. At most {sampling.maxTokens} tokens. The written brief is not held to a word count. Notes, feeds, quotes, and live search results go in the user message, not in this text.
      </p>
      <pre className="mt-2 overflow-x-auto border-l border-line pl-3 font-mono text-[11.5px] whitespace-pre-wrap text-fg">{systemFor(prefs, selected)}</pre>
    </Panel>
  );
}
