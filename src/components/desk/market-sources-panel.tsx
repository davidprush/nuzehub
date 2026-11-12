import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { HudCheckbox, HudInput, hudButtonClass } from "@/components/hud/controls";
import { MARKET_SOURCES, marketSourcesOrDefault, type MarketSourceId, type MarketSourcePref, type SourceHealth } from "@/lib/desk/market-sources";
import { marketSourceStatus, testMarketSource } from "@/lib/desk/server-fns";
import { marketKeyStatus, saveMarketKey } from "@/lib/host/api";
import { canManageHost } from "@/lib/host/mode";
import { useDesk } from "@/lib/desk/store";
import { relTime } from "@/lib/desk/time";

type TestResult =
  | { ok: true; symbol: string; ms: number; price: number; currency: string | null; points: number; partial: boolean }
  | { ok: false; symbol: string; ms: number; error: string };

function when(at: number | null): string {
  return at ? relTime(new Date(at).toISOString()) : "";
}

/**
 * Settings → Markets data source. Order and on/off live in desk prefs (no secrets); API keys go
 * straight to the host's instance file through saveMarketKey and only their presence comes back.
 */
export function MarketSourcesPanel() {
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const list = marketSourcesOrDefault(prefs.marketSources);
  // Key fields are host powers: the host computer or a trusted device (NUZEHUB_TRUSTED_IPS).
  const remote = !canManageHost();
  const [health, setHealth] = useState<Record<string, SourceHealth>>({});
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [tests, setTests] = useState<Record<string, TestResult | "running">>({});
  const [keyNote, setKeyNote] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [status, keyState] = await Promise.all([marketSourceStatus(), marketKeyStatus()]);
      setHealth(status.health ?? {});
      setKeys((keyState ?? {}) as Record<string, boolean>);
    } catch {
      // Status is a convenience; the list still works without it.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  function save(next: MarketSourcePref[]) {
    patchPrefs({ marketSources: next });
  }

  function move(id: string, to: number) {
    const from = list.findIndex((item) => item.id === id);
    if (from < 0 || to < 0 || to >= list.length || from === to) return;
    const next = [...list];
    const [row] = next.splice(from, 1);
    next.splice(to, 0, row!);
    save(next);
  }

  async function runTest(id: MarketSourceId) {
    setTests((current) => ({ ...current, [id]: "running" }));
    try {
      const result = (await testMarketSource({ data: { id } })) as TestResult;
      setTests((current) => ({ ...current, [id]: result }));
    } catch (error) {
      setTests((current) => ({ ...current, [id]: { ok: false, symbol: "", ms: 0, error: error instanceof Error ? error.message : "Test failed" } }));
    }
    void refresh();
  }

  async function storeKey(id: MarketSourceId, key: string) {
    try {
      const result = (await saveMarketKey({ data: { id, key } })) as { ok?: boolean; error?: string } | undefined;
      if (result && result.ok === false) {
        setKeyNote((current) => ({ ...current, [id]: result.error || "Could not save the key." }));
        return;
      }
      setDrafts((current) => ({ ...current, [id]: "" }));
      setKeyNote((current) => ({ ...current, [id]: key ? "Key saved on the host computer." : "Key removed." }));
      if (key && !list.find((item) => item.id === id)?.enabled) save(list.map((item) => (item.id === id ? { ...item, enabled: true } : item)));
      void refresh();
    } catch (error) {
      setKeyNote((current) => ({ ...current, [id]: error instanceof Error ? error.message : "Could not save the key." }));
    }
  }

  return (
    <div className="grid gap-3" data-market-sources>
      <p className="text-sm text-muted">
        Tried top to bottom for every symbol. When a source fails, is rate limited, or returns empty or broken data, the next enabled source
        serves it, and Markets shows which one did. Keys stay in this computer's instance file and are only sent to their own provider.
      </p>
      <ol className="grid gap-2">
        {list.map((item, index) => {
          const info = MARKET_SOURCES.find((source) => source.id === item.id)!;
          const h = health[item.id];
          const test = tests[item.id];
          const hasKey = Boolean(keys[item.id]);
          const cooling = h && h.cooldownUntil > Date.now();
          return (
            <li
              key={item.id}
              data-source-row={item.id}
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
                <HudCheckbox
                  checked={item.enabled}
                  onChange={() => save(list.map((row) => (row.id === item.id ? { ...row, enabled: !row.enabled } : row)))}
                  title={item.enabled ? `Stop using ${info.label}` : `Use ${info.label}`}
                >
                  {info.label}
                </HudCheckbox>
                <span className="text-xs text-muted">{info.covers}</span>
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" aria-label={`Move ${info.label} up`} className={hudButtonClass("quiet", true, "hud-btn--sm")} disabled={index === 0} onClick={() => move(item.id, index - 1)}>
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${info.label} down`}
                    className={hudButtonClass("quiet", true, "hud-btn--sm")}
                    disabled={index === list.length - 1}
                    onClick={() => move(item.id, index + 1)}
                  >
                    <ArrowDown className="size-3.5" />
                  </button>
                  <button type="button" className={hudButtonClass("default", false, "hud-btn--sm")} disabled={test === "running"} onClick={() => void runTest(item.id)}>
                    {test === "running" ? "Testing…" : "Test"}
                  </button>
                </span>
              </div>
              <p className="font-mono text-[10.5px] tracking-[0.04em] text-muted" data-source-status>
                {h?.lastOkAt ? <span className="text-up">OK {when(h.lastOkAt)}</span> : <span>No successful fetch yet</span>}
                {h?.lastErrorAt ? (
                  <span className={h.lastErrorAt > (h.lastOkAt ?? 0) ? "text-down" : ""}>
                    {" · "}last error {when(h.lastErrorAt)}: {h.lastError}
                  </span>
                ) : null}
                {cooling ? <span className="text-warn"> · paused {Math.ceil((h.cooldownUntil - Date.now()) / 1000)} s</span> : null}
              </p>
              {test && test !== "running" ? (
                <p data-source-test className={`font-mono text-[10.5px] ${test.ok ? "text-up" : "text-down"}`}>
                  {test.ok
                    ? `Test ${test.symbol}: ${test.price.toLocaleString(undefined, { maximumFractionDigits: 4 })}${test.currency ? ` ${test.currency}` : ""} · ${test.points} points${test.partial ? " · quote only" : ""} · ${test.ms} ms`
                    : `Test ${test.symbol}: ${test.error}`}
                </p>
              ) : null}
              {info.needsKey ? (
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
                  {info.keyUrl ? (
                    <a className="text-xs text-accent hover:underline" href={info.keyUrl} target="_blank" rel="noreferrer">
                      Get a key
                    </a>
                  ) : null}
                  {remote ? <span className="w-full text-xs text-muted">Keys can only be changed on the computer that hosts NuzeHub or a trusted device.</span> : null}
                  {keyNote[item.id] ? <span className="w-full text-xs text-muted">{keyNote[item.id]}</span> : null}
                </form>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
