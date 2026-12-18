import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, ShieldAlert } from "lucide-react";
import { HudCheckbox, HudInput, HudSelect, hudButtonClass } from "@/components/hud/controls";
import { CLOUD_PROVIDERS, cleanModelName, cloudProvidersOrDefault, type CloudId, type CloudPref } from "@/lib/desk/cloud-llm";
import { aiKeyStatus, cloudStatus, listCloudModels, saveAiKey, testCloudProvider } from "@/lib/host/api";
import { canManageHost } from "@/lib/host/mode";
import { useDesk } from "@/lib/desk/store";
import { useUi } from "@/lib/desk/ui-store";
import { predictActive } from "@/lib/desk/ai-route";
import { relTime } from "@/lib/desk/time";
import { KeychainStatusCard } from "@/components/desk/keychain-status";

type Health = { lastOkAt: number | null; lastError: string | null; lastErrorKind: string | null; lastErrorAt: number | null; cooldownUntil: number; lastModel: string | null };
type TestResult = { ok: true; ms: number; text: string; model: string } | { ok: false; ms: number; kind: string; error: string; model: string };

function when(at: number | null): string {
  return at ? relTime(new Date(at).toISOString()) : "";
}

/** The privacy note shown in Settings and in the model popup. */
export function CloudPrivacyNote({ className = "" }: { className?: string }) {
  return (
    <p data-cloud-privacy className={`flex items-start gap-2 rounded-[2px] border border-warn/60 bg-[color-mix(in_srgb,var(--color-warn)_8%,transparent)] px-2.5 py-2 text-xs text-muted ${className}`}>
      <ShieldAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warn" />
      <span>
        <span className="text-warn">Privacy:</span> when a cloud model answers, your chat messages and the headlines, snippets and desk context used
        for that request (for example the brief) are sent to that provider (xAI, OpenAI or Anthropic) and handled under its terms. Local engines
        always go first; cloud is only used when you turn a provider on and save its key.
      </span>
    </p>
  );
}

/**
 * Settings → AI model → Cloud providers. Order, on/off and model live in desk prefs (no secrets);
 * keys go straight to the host's instance file through saveAiKey and only their presence comes back.
 */
export function AiProvidersPanel() {
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const setCloudKeys = useUi((s) => s.setCloudKeys);
  const list = cloudProvidersOrDefault(prefs.aiProviders);
  // Key fields are host powers: the host computer or a trusted device (NUZEHUB_TRUSTED_IPS).
  const remote = !canManageHost();
  const [health, setHealth] = useState<Record<string, Health>>({});
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [tests, setTests] = useState<Record<string, TestResult | "running">>({});
  const [listed, setListed] = useState<Record<string, string[]>>({});
  const [listNote, setListNote] = useState<Record<string, string>>({});
  const [keyNote, setKeyNote] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const status = (await cloudStatus()) as { keys: Record<string, boolean>; health: Record<string, Health> };
      setHealth(status.health ?? {});
      setKeys(status.keys ?? {});
      setCloudKeys(status.keys ?? {});
    } catch {
      try {
        const k = (await aiKeyStatus()) as Record<string, boolean>;
        setKeys(k);
        setCloudKeys(k);
      } catch {
        // Status is a convenience; the list still works without it.
      }
    }
  }, [setCloudKeys]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    // Each finished request may change a provider's status (ok, error, pause).
    const unsubscribe = useUi.subscribe((state, previous) => {
      if (state.aiActive !== previous.aiActive || state.navIntent !== previous.navIntent) void refresh();
    });
    return () => {
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [refresh]);

  function save(next: CloudPref[]) {
    patchPrefs({ aiProviders: next });
    predictActive({ ...useDesk.getState().prefs, aiProviders: next }, false);
  }

  function patchRow(id: CloudId, patch: Partial<CloudPref>) {
    save(list.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function move(id: string, to: number) {
    const from = list.findIndex((item) => item.id === id);
    if (from < 0 || to < 0 || to >= list.length || from === to) return;
    const next = [...list];
    const [row] = next.splice(from, 1);
    next.splice(to, 0, row!);
    save(next);
  }

  async function runTest(row: CloudPref) {
    setTests((current) => ({ ...current, [row.id]: "running" }));
    try {
      const result = (await testCloudProvider({ data: { id: row.id, model: row.model } })) as TestResult;
      setTests((current) => ({ ...current, [row.id]: result }));
    } catch (error) {
      setTests((current) => ({ ...current, [row.id]: { ok: false, ms: 0, kind: "error", model: row.model, error: error instanceof Error ? error.message : "Test failed" } }));
    }
    void refresh();
  }

  async function loadModels(id: CloudId) {
    setListNote((current) => ({ ...current, [id]: "Loading…" }));
    try {
      const result = (await listCloudModels({ data: { id } })) as { ok: true; models: string[] } | { ok: false; error: string };
      if (result.ok) {
        setListed((current) => ({ ...current, [id]: result.models }));
        setListNote((current) => ({ ...current, [id]: `${result.models.length} models from the provider.` }));
      } else setListNote((current) => ({ ...current, [id]: result.error }));
    } catch (error) {
      setListNote((current) => ({ ...current, [id]: error instanceof Error ? error.message : "Could not list models." }));
    }
  }

  async function storeKey(id: CloudId, key: string) {
    try {
      await saveAiKey({ data: { id, key } });
      setDrafts((current) => ({ ...current, [id]: "" }));
      setKeyNote((current) => ({ ...current, [id]: key ? "Key saved on the host computer. Tick the provider to use it." : "Key removed." }));
      setTests((current) => ({ ...current, [id]: undefined as unknown as TestResult }));
      await refresh();
      predictActive(useDesk.getState().prefs, false);
    } catch (error) {
      setKeyNote((current) => ({ ...current, [id]: error instanceof Error ? error.message : "Could not save the key." }));
    }
  }

  return (
    <div className="grid gap-3" data-ai-providers>
      <p className="text-sm text-muted">
        Optional fallbacks, tried in this order only when no local engine answers (Ollama first, then LM Studio). Off until you tick a provider and
        save its key. On a failure, time-out, rate limit or rejected key the next one answers; the failed one pauses (rate limit 60 s, bad key 5 min).
      </p>
      <CloudPrivacyNote />
      <ol className="grid gap-2">
        {list.map((item, index) => {
          const info = CLOUD_PROVIDERS.find((p) => p.id === item.id)!;
          const h = health[item.id];
          const test = tests[item.id];
          const hasKey = Boolean(keys[item.id]);
          const cooling = h && h.cooldownUntil > Date.now();
          const options = [...new Set([item.model, ...info.suggested, ...(listed[item.id] ?? [])])];
          const live = item.enabled && hasKey;
          return (
            <li
              key={item.id}
              data-provider-row={item.id}
              draggable
              onDragStart={(event) => {
                setDragging(item.id);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(event) => {
                if (dragging && dragging !== item.id) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragging) move(dragging, index);
                setDragging(null);
              }}
              onDragEnd={() => setDragging(null)}
              className={`hud-card grid gap-2 p-2.5 ${dragging === item.id ? "opacity-60" : ""} ${item.enabled ? "" : "opacity-80"}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <GripVertical aria-hidden className="size-4 cursor-grab text-muted" />
                <span className="hud-num w-5 text-[11px] text-accent">{String(index + 1).padStart(2, "0")}</span>
                <HudCheckbox checked={item.enabled} onChange={() => patchRow(item.id, { enabled: !item.enabled })} title={item.enabled ? `Stop using ${info.label}` : `Use ${info.label} as a fallback`}>
                  {info.label}
                </HudCheckbox>
                <span className="text-xs text-muted">{info.vendor}</span>
                <span className={`font-mono text-[10.5px] tracking-[0.06em] uppercase ${live ? "text-up" : "text-muted"}`} data-provider-state={live ? "live" : item.enabled ? "needs-key" : "off"}>
                  {live ? "on" : item.enabled ? "needs key" : "off"}
                </span>
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" aria-label={`Move ${info.label} up`} className={hudButtonClass("quiet", true, "hud-btn--sm")} disabled={index === 0} onClick={() => move(item.id, index - 1)}>
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button type="button" aria-label={`Move ${info.label} down`} className={hudButtonClass("quiet", true, "hud-btn--sm")} disabled={index === list.length - 1} onClick={() => move(item.id, index + 1)}>
                    <ArrowDown className="size-3.5" />
                  </button>
                  <button type="button" className={hudButtonClass("default", false, "hud-btn--sm")} disabled={test === "running" || !hasKey} title={hasKey ? `Send a one-word test to ${info.label}` : "Save a key first"} onClick={() => void runTest(item)}>
                    {test === "running" ? "Testing…" : "Test"}
                  </button>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="hud-label text-muted" htmlFor={`ai-model-${item.id}`}>
                  Model
                </label>
                <HudSelect aria-label={`${info.label} model list`} value={item.model} onChange={(event) => patchRow(item.id, { model: event.target.value })} className="min-w-0 basis-56">
                  {options.map((name) => (
                    <option key={name} value={name}>
                      {name}
                      {name === info.defaultModel ? " (default)" : ""}
                    </option>
                  ))}
                </HudSelect>
                <HudInput
                  id={`ai-model-${item.id}`}
                  spellCheck={false}
                  aria-label={`${info.label} model name`}
                  defaultValue={item.model}
                  key={`${item.id}:${item.model}`}
                  onBlur={(event) => {
                    const value = cleanModelName(event.target.value, item.model);
                    if (value !== item.model) patchRow(item.id, { model: value });
                    else event.target.value = item.model;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                  }}
                  className="min-w-0 flex-1 basis-36"
                />
                <button type="button" className={hudButtonClass("quiet", false, "hud-btn--sm")} disabled={!hasKey} onClick={() => void loadModels(item.id)} title={hasKey ? "Ask the provider which models this key can use" : "Save a key first"}>
                  List models
                </button>
                {listNote[item.id] ? <span className="w-full text-xs text-muted">{listNote[item.id]}</span> : null}
              </div>
              <p className="font-mono text-[10.5px] tracking-[0.04em] text-muted" data-provider-status>
                {h?.lastOkAt ? <span className="text-up">OK {when(h.lastOkAt)}{h.lastModel ? ` · ${h.lastModel}` : ""}</span> : <span>No answer yet</span>}
                {h?.lastErrorAt ? (
                  <span className={h.lastErrorAt > (h.lastOkAt ?? 0) ? "text-down" : ""}>
                    {" · "}last error {when(h.lastErrorAt)}: {h.lastError}
                  </span>
                ) : null}
                {cooling ? <span className="text-warn"> · paused {Math.ceil((h.cooldownUntil - Date.now()) / 1000)} s</span> : null}
              </p>
              {test && test !== "running" ? (
                <p data-provider-test className={`font-mono text-[10.5px] ${test.ok ? "text-up" : "text-down"}`}>
                  {test.ok ? `Test ${test.model}: “${test.text}” · ${test.ms} ms` : `Test ${test.model}: ${test.error}`}
                </p>
              ) : null}
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = (drafts[item.id] ?? "").trim();
                  if (value) void storeKey(item.id, value);
                }}
              >
                <HudInput
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={`${info.label} API key`}
                  placeholder={hasKey ? "Key saved · enter a new one to replace" : `${info.label} API key`}
                  value={drafts[item.id] ?? ""}
                  disabled={remote}
                  onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                  className="min-w-0 flex-1 basis-48"
                />
                <button type="submit" className={hudButtonClass("default", false, "hud-btn--sm")} disabled={remote || !(drafts[item.id] ?? "").trim()}>
                  Save key
                </button>
                {hasKey ? (
                  <button type="button" className={hudButtonClass("quiet", false, "hud-btn--danger hud-btn--sm")} disabled={remote} onClick={() => void storeKey(item.id, "")}>
                    Clear
                  </button>
                ) : null}
                <span className={`font-mono text-[10.5px] ${hasKey ? "text-up" : "text-muted"}`} data-key-state={hasKey ? "saved" : "none"}>
                  {hasKey ? "● key saved" : "○ no key"}
                </span>
                <a className="text-xs text-accent hover:underline" href={info.keyUrl} target="_blank" rel="noreferrer">
                  Get a key · {info.keyHost}
                </a>
                {remote ? <span className="w-full text-xs text-muted">Keys can only be changed on the computer that hosts NuzeHub or a trusted device.</span> : null}
                {keyNote[item.id] ? <span className="w-full text-xs text-muted">{keyNote[item.id]}</span> : null}
              </form>
            </li>
          );
        })}
      </ol>
      <KeychainStatusCard />
    </div>
  );
}
