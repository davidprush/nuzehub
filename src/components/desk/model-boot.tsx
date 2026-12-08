import { useEffect, useState } from "react";
import { probeEngines } from "@/lib/host/api";
import { useDesk } from "@/lib/desk/store";
import {
  isLocalEngineUrl,
  OLLAMA_URL,
  PREFERRED_MODEL,
  resolveStartupChoice,
  shouldApplyStartup,
} from "@/lib/desk/model-advice";
import { Button } from "@/components/desk/ui";
import { useUi } from "@/lib/desk/ui-store";
import { X } from "lucide-react";
import { openTarget } from "@/components/hud/use-nav-landing";
import { CloudPrivacyNote } from "@/components/desk/ai-providers-panel";
import { CLOUD_PROVIDERS, providerChip } from "@/lib/desk/cloud-llm";
import { cloudReady, refreshAiRoute } from "@/lib/desk/ai-route";

const DISMISS_KEY = "nuzehub-model-help-dismissed";

/**
 * Probes the local engines on startup. When neither answers it no longer blocks the desk:
 * the status bar shows MODEL OFFLINE and a small dismissible card explains the setup.
 */
export function ModelBoot() {
  const open = useUi((s) => s.modelHelp);
  const setUiOpen = useUi((s) => s.setModelHelp);
  const setEngines = useUi((s) => s.setEngines);
  const engines = useUi((s) => s.engines);
  const active = useUi((s) => s.aiActive);
  const [checking, setChecking] = useState(false);
  const setOpen = (next: boolean) => {
    setUiOpen(next);
    if (!next) {
      try {
        window.sessionStorage.setItem(DISMISS_KEY, "1");
      } catch {
        /* private mode */
      }
    }
  };

  async function resolve() {
    setChecking(true);
    setEngines("checking");
    let dismissed = false;
    try {
      // On desktop the status bar's MODEL chip carries the state; only phones get the card unasked.
      dismissed = window.sessionStorage.getItem(DISMISS_KEY) === "1" || window.matchMedia("(min-width: 768px)").matches;
    } catch {
      /* private mode */
    }
    try {
      const probed = await probeEngines();
      useUi.getState().setEngineProbe({ ollama: probed.ollama, lmstudio: probed.studio, savedOk: probed.savedOk, at: Date.now() });
      const choice = resolveStartupChoice(probed);
      // 1.2.11 fix 3: Chat and Settings list what the engine in use has installed, without a manual Check model.
      const engineModels = probed.ollama.ok ? probed.ollama.models : probed.studio.ok ? probed.studio.models : [];
      const status = useDesk.getState().model;
      if (engineModels.length && status.state !== "checking") {
        useDesk.getState().setModel({ state: "online", detail: `Found ${engineModels.length} model${engineModels.length === 1 ? "" : "s"}.`, checkedAt: Date.now(), models: engineModels });
      }
      const prefs = useDesk.getState().prefs;
      const customDown = probed.savedOk === false;
      if (choice && (customDown || shouldApplyStartup(prefs, choice, probed))) {
        useDesk.getState().patchPrefs({ llmBaseUrl: choice.url, llmModel: choice.model });
      } else if (!choice && isLocalEngineUrl(prefs.llmBaseUrl)) {
        const model = prefs.llmModel.trim().toLowerCase();
        if (!model || model === "llama3.2" || model === "llama3.2:latest" || model === "local-model") {
          useDesk.getState().patchPrefs({ llmBaseUrl: OLLAMA_URL, llmModel: PREFERRED_MODEL });
        }
      }
      // Cloud only counts once a provider is ticked and its key is saved on the host.
      const route = await refreshAiRoute(true);
      const offline = !choice && probed.savedOk !== true && !route.cloud;
      setEngines(offline ? "offline" : "online");
      if (offline && !dismissed) setUiOpen(true);
      if (!offline) setUiOpen(false);
    } catch {
      const cloud = cloudReady(useDesk.getState().prefs, useUi.getState().cloudKeys);
      setEngines(cloud ? "online" : "offline");
      if (!cloud && !dismissed) setUiOpen(true);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void resolve();
  }, []);

  if (!open) return null;
  return (
    <div className="pointer-events-none fixed right-3 bottom-20 z-[60] w-[min(26rem,calc(100vw-1.5rem))] md:right-auto md:bottom-[8.5rem] md:left-[calc(50%+1.75rem)] md:-translate-x-1/2">
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="model-boot-title"
        className="hud-panel hud-in pointer-events-auto grid max-h-[70vh] w-full gap-3 overflow-y-auto p-4 text-fg"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            {engines === "online" ? (
              <>
                <p className="hud-label text-up">AI model · {active ? providerChip(active.id) : "online"}</p>
                <h2 id="model-boot-title" className="text-lg font-semibold tracking-tight">
                  Model setup
                </h2>
              </>
            ) : (
              <>
                <p className="hud-label text-warn">AI model · offline</p>
                <h2 id="model-boot-title" className="text-lg font-semibold tracking-tight">
                  Ollama and LM Studio are not running
                </h2>
              </>
            )}
          </div>
          <button type="button" aria-label="Dismiss" onClick={() => setOpen(false)} className="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted hover:text-fg">
            <X className="size-4" />
          </button>
        </div>
        <p className="text-sm text-muted">News, map, markets, and the day all work without it. Only writing and explain buttons need the model.</p>
        <p className="text-sm text-muted">No local engine? Grok, ChatGPT or Claude can stand in once you add a key and turn one on (see the steps).</p>
        <details className="group text-sm">
          <summary className="hud-label cursor-pointer list-none text-accent hover:text-fg">▸ Setup steps</summary>
          <div className="mt-3 grid gap-3">
        <p className="text-sm text-muted">
          NuzeHub writes briefs and drafts with a model on this computer first. The default is {PREFERRED_MODEL}. If that model is not installed, an installed chat model from the server list is used instead.
        </p>
        <div className="grid gap-2 text-sm">
          <p className="font-medium">Ollama</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>
              Install Ollama from{" "}
              <a className="text-accent" href="https://ollama.com" target="_blank" rel="noreferrer">
                ollama.com
              </a>
              .
            </li>
            <li>
              In Terminal, run <span className="text-fg">ollama serve</span>. If this page is not on the same address, set <span className="text-fg">OLLAMA_ORIGINS</span> to this page first, then start Ollama again.
            </li>
            <li>
              Pull the default model: <span className="text-fg">ollama pull {PREFERRED_MODEL}</span>
            </li>
          </ol>
          <p className="mt-2 font-medium">LM Studio</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>
              Install LM Studio from{" "}
              <a className="text-accent" href="https://lmstudio.ai" target="_blank" rel="noreferrer">
                lmstudio.ai
              </a>
              .
            </li>
            <li>Download a model and load it.</li>
            <li>Open the Developer tab and start the local server on port 1234.</li>
          </ol>
          <p className="mt-2 font-medium" data-cloud-steps>
            Optional: a cloud model (Grok, ChatGPT, Claude)
          </p>
          <p className="text-muted">Used only when no local engine answers, and only after you opt in. Off by default.</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>
              Create an API key:{" "}
              {CLOUD_PROVIDERS.map((p, index) => (
                <span key={p.id}>
                  {index ? ", " : ""}
                  {p.label} at{" "}
                  <a className="text-accent" href={p.keyUrl} target="_blank" rel="noreferrer">
                    {p.keyHost}
                  </a>
                </span>
              ))}
              .
            </li>
            <li>
              On the computer that hosts NuzeHub (or a trusted device), open Settings → AI model → Cloud providers, paste the key and press <span className="text-fg">Save key</span>.
            </li>
            <li>Tick the provider to enable it, then press Test. Drag to change the order (default Grok → ChatGPT → Claude).</li>
          </ol>
        </div>
          </div>
        </details>
        <CloudPrivacyNote />
        <div className="flex flex-wrap justify-end gap-2">
          <Button tone="quiet" onClick={() => setOpen(false)}>
            Close
          </Button>
          <Button
            tone="ghost"
            data-open-model-settings
            onClick={() => {
              setOpen(false);
              openTarget({ view: "settings", section: "model" });
            }}
          >
            AI model settings
          </Button>
          <Button tone="solid" disabled={checking} onClick={() => void resolve()}>
            {checking ? "Checking…" : "Recheck"}
          </Button>
        </div>
      </div>
    </div>
  );
}
