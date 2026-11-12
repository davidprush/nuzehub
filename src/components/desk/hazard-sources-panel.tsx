import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { HudCheckbox, HudInput, HudRadio, HudRadioGroup, hudButtonClass } from "@/components/hud/controls";
import { HAZARD_KINDS, HAZARD_SOURCES, KIND_LABEL, type HazardHealth, type HazardSourceId } from "@/lib/desk/hazard-sources";
import { useHazards } from "@/lib/desk/hazard-store";
import { hazardSourceStatus, testHazard } from "@/lib/desk/server-fns";
import { saveMarketKey } from "@/lib/host/api";
import { canManageHost } from "@/lib/host/mode";
import { relTime } from "@/lib/desk/time";

type TestResult = { ok: true; ms: number; count: number; sample: { title: string; lat: number; lon: number } | null } | { ok: false; ms: number; error: string };

const REFRESH_CHOICES = [0, 5, 10, 30, 60];

/**
 * Settings → Hazard sources (GEO). Per hazard type, sources are tried in this order. Earthquakes use
 * the first that answers; volcanoes and storms merge every answering source (they cover different
 * regions/basins) and drop duplicates. Failing sources pause with backoff. The only key-based source
 * (Xweather) keeps its client id and secret in the host's instance file.
 */
export function HazardSourcesPanel() {
  const sources = useHazards((s) => s.sources);
  const setSources = useHazards((s) => s.setSources);
  const refreshMin = useHazards((s) => s.refreshMin);
  const setRefreshMin = useHazards((s) => s.setRefreshMin);
  // Key fields are host powers: the host computer or a trusted device (NUZEHUB_TRUSTED_IPS).
  const remote = !canManageHost();
  const [health, setHealth] = useState<Record<string, HazardHealth>>({});
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  const [tests, setTests] = useState<Record<string, TestResult | "running">>({});
  const [draftId, setDraftId] = useState("");
  const [draftSecret, setDraftSecret] = useState("");
  const [note, setNote] = useState("");

  const refresh = useCallback(async () => {
    try {
      const res = await hazardSourceStatus();
      setHealth(res.health ?? {});
      setKeys(res.keys ?? {});
    } catch {
      /* status is optional */
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  function move(id: HazardSourceId, dir: -1 | 1) {
    const kind = HAZARD_SOURCES.find((s) => s.id === id)!.kind;
    const same = sources.map((row, index) => ({ row, index })).filter(({ row }) => HAZARD_SOURCES.find((s) => s.id === row.id)!.kind === kind);
    const at = same.findIndex(({ row }) => row.id === id);
    const other = same[at + dir];
    if (!other) return;
    const next = [...sources];
    const a = same[at]!.index;
    [next[a], next[other.index]] = [next[other.index]!, next[a]!];
    setSources(next);
  }

  async function runTest(id: HazardSourceId) {
    setTests((t) => ({ ...t, [id]: "running" }));
    try {
      const result = (await testHazard({ data: { id } })) as TestResult;
      setTests((t) => ({ ...t, [id]: result }));
    } catch (error) {
      setTests((t) => ({ ...t, [id]: { ok: false, ms: 0, error: error instanceof Error ? error.message : "Test failed" } }));
    }
    void refresh();
  }

  async function saveXweather(clear = false) {
    try {
      for (const [id, value] of [["xweather_id", clear ? "" : draftId.trim()], ["xweather_secret", clear ? "" : draftSecret.trim()]] as const) {
        if (!clear && !value) continue;
        const res = (await saveMarketKey({ data: { id, key: value } })) as { ok?: boolean; error?: string } | undefined;
        if (res && res.ok === false) throw new Error(res.error || "Could not save");
      }
      setDraftId("");
      setDraftSecret("");
      setNote(clear ? "Xweather keys removed." : "Saved on the host computer.");
      if (!clear) setSources(sources.map((row) => (row.id === "xweather" ? { ...row, enabled: true } : row)));
      void refresh();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not save the key.");
    }
  }

  return (
    <div className="grid gap-3" data-hazard-sources>
      <p className="text-sm text-muted">
        GEO loads hazards on this computer, never in the browser. Earthquakes use the first source that answers. Volcanoes and storms
        combine every source that answers, because each covers different regions, and drop duplicates. A source that fails is paused
        (1 min, then 2, 4 … up to 30 min) and the next one serves.
      </p>
      <div>
        <p className="hud-label mb-1 !text-[9.5px]">Background refresh</p>
        <HudRadioGroup label="Hazard refresh interval">
          {REFRESH_CHOICES.map((m) => (
            <HudRadio key={m} checked={refreshMin === m} onChange={() => setRefreshMin(m)}>
              {m === 0 ? "Off" : `${m} min`}
            </HudRadio>
          ))}
        </HudRadioGroup>
      </div>
      {HAZARD_KINDS.map((kind) => {
        const rows = sources.filter((row) => HAZARD_SOURCES.find((s) => s.id === row.id)!.kind === kind);
        return (
          <div key={kind} className="grid gap-1.5">
            <p className="hud-label !text-[9.5px]">{KIND_LABEL[kind]}</p>
            <ol className="grid gap-1.5">
              {rows.map((row, index) => {
                const info = HAZARD_SOURCES.find((s) => s.id === row.id)!;
                const h = health[row.id];
                const test = tests[row.id];
                const cooling = h && h.cooldownUntil > Date.now();
                return (
                  <li key={row.id} data-hazard-source={row.id} className="hud-card grid gap-1.5 p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="hud-num w-5 text-[11px] text-accent">{String(index + 1).padStart(2, "0")}</span>
                      <HudCheckbox checked={row.enabled} onChange={() => setSources(sources.map((r) => (r.id === row.id ? { ...r, enabled: !r.enabled } : r)))}>
                        {info.label}
                      </HudCheckbox>
                      <span className="text-xs text-muted">{info.covers}</span>
                      <span className="ml-auto flex items-center gap-1">
                        <button type="button" aria-label={`Move ${info.label} up`} className={hudButtonClass("quiet", true, "hud-btn--sm")} disabled={index === 0} onClick={() => move(row.id, -1)}>
                          <ArrowUp className="size-3.5" />
                        </button>
                        <button type="button" aria-label={`Move ${info.label} down`} className={hudButtonClass("quiet", true, "hud-btn--sm")} disabled={index === rows.length - 1} onClick={() => move(row.id, 1)}>
                          <ArrowDown className="size-3.5" />
                        </button>
                        <button type="button" className={hudButtonClass("default", false, "hud-btn--sm")} disabled={test === "running"} onClick={() => void runTest(row.id)}>
                          {test === "running" ? "Testing…" : "Test"}
                        </button>
                      </span>
                    </div>
                    <p className="font-mono text-[10.5px] tracking-[0.04em] text-muted">
                      {h?.lastOkAt ? <span className="text-up">OK {relTime(new Date(h.lastOkAt).toISOString())}</span> : <span>No fetch yet</span>}
                      {h?.lastErrorAt ? <span className={h.lastErrorAt > (h.lastOkAt ?? 0) ? "text-down" : ""}> · last error {relTime(new Date(h.lastErrorAt).toISOString())}: {h.lastError}</span> : null}
                      {cooling ? <span className="text-warn"> · paused {Math.ceil((h.cooldownUntil - Date.now()) / 1000)} s</span> : null}
                    </p>
                    {test && test !== "running" && "ok" in test ? (
                      <p data-hazard-test className={`font-mono text-[10.5px] ${test.ok ? "text-up" : "text-down"}`}>
                        {test.ok ? `Test: ${test.count} events · ${test.ms} ms${test.sample ? ` · e.g. ${test.sample.title} @ ${test.sample.lat.toFixed(2)}, ${test.sample.lon.toFixed(2)}` : ""}` : `Test: ${test.error}`}
                      </p>
                    ) : null}
                    {info.needsKey ? (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void saveXweather();
                        }}
                      >
                        <HudInput type="password" autoComplete="off" spellCheck={false} aria-label="Xweather client id" placeholder={keys.xweather_id ? "Client id saved" : "Client id"} value={draftId} disabled={remote} onChange={(e) => setDraftId(e.target.value)} className="min-w-0 flex-1 basis-40" />
                        <HudInput type="password" autoComplete="off" spellCheck={false} aria-label="Xweather client secret" placeholder={keys.xweather_secret ? "Secret saved" : "Client secret"} value={draftSecret} disabled={remote} onChange={(e) => setDraftSecret(e.target.value)} className="min-w-0 flex-1 basis-40" />
                        <button type="submit" className={hudButtonClass("default", false, "hud-btn--sm")} disabled={remote || !(draftId.trim() || draftSecret.trim())}>
                          Save keys
                        </button>
                        {keys.xweather_id || keys.xweather_secret ? (
                          <button type="button" className={hudButtonClass("quiet", false, "hud-btn--danger hud-btn--sm")} disabled={remote} onClick={() => void saveXweather(true)}>
                            Clear
                          </button>
                        ) : null}
                        <span className={`font-mono text-[10.5px] ${keys.xweather_id && keys.xweather_secret ? "text-up" : "text-muted"}`}>{keys.xweather_id && keys.xweather_secret ? "● keys saved" : "○ no keys"}</span>
                        {info.keyUrl ? (
                          <a className="text-xs text-accent hover:underline" href={info.keyUrl} target="_blank" rel="noreferrer">
                            Plans
                          </a>
                        ) : null}
                        <span className="w-full text-xs text-muted">Optional, paid. Not verified live in this build (no account). {note}</span>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
    </div>
  );
}
