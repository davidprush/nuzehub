import { useCallback, useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { hudButtonClass } from "@/components/hud/controls";
import { copyLegacyKeychain, keychainStatus } from "@/lib/host/api";
import { canManageHost } from "@/lib/host/mode";
import { useUi } from "@/lib/desk/ui-store";

type Status = {
  mode: "off" | "nuzehub" | "second-brain-fallback" | "custom";
  service: string | null;
  legacyService: string | null;
  keys: Record<string, string | null>;
  legacyOnly: string[];
};
type CopyResult = { copied: string[]; already: string[]; keptExisting: string[]; skipped: string[]; status: Status };

/**
 * D2 (Decision 7): which macOS Keychain service the API keys come from. Renders nothing while NUZEHUB_KEYCHAIN is
 * off (keys in data/instance.json), so the default Settings page is unchanged. The copy button appears only while
 * keys are being read from the legacy "second-brain" service, and copies only when pressed (never deletes).
 */
export function KeychainStatusCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const remote = !canManageHost();

  const refresh = useCallback(async () => {
    try {
      setStatus((await keychainStatus()) as Status);
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // A saved or cleared key can change where keys come from.
    return useUi.subscribe((state, previous) => {
      if (state.cloudKeys !== previous.cloudKeys) void refresh();
    });
  }, [refresh]);

  if (!status || status.mode === "off") return null;

  async function copy() {
    setBusy(true);
    try {
      const result = (await copyLegacyKeychain()) as CopyResult;
      setStatus(result.status);
      const parts = [
        result.copied.length ? `copied ${result.copied.join(", ")}` : "",
        result.already.length ? `already in nuzehub: ${result.already.join(", ")}` : "",
        result.keptExisting.length ? `kept the nuzehub key for ${result.keptExisting.join(", ")}` : "",
        result.skipped.length ? `skipped ${result.skipped.join(", ")}` : "",
      ].filter(Boolean);
      setNote(`${parts.length ? parts.join(" · ") : "Nothing to copy"}. The second-brain entries were kept.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not copy the keys.");
    }
    setBusy(false);
  }

  const legacy = status.legacyOnly;
  const label = status.mode === "custom" ? `service ${status.service}` : status.mode === "second-brain-fallback" ? "nuzehub · second-brain fallback" : "service nuzehub";
  const tone = status.mode === "custom" ? "text-accent" : status.mode === "second-brain-fallback" ? "text-warn" : "text-up";
  const detail =
    status.mode === "custom"
      ? `NUZEHUB_KEYCHAIN_SERVICE: API keys are read from and saved to the Keychain service “${status.service}” only (no second-brain fallback).`
      : status.mode === "second-brain-fallback"
        ? `${legacy.length} key${legacy.length === 1 ? "" : "s"} read from the legacy “second-brain” service (read-only): ${legacy.join(", ")}. New keys are saved to “nuzehub”. Nothing is copied unless you copy it.`
        : "API keys are read from and saved to the macOS Keychain service “nuzehub”.";

  return (
    <div className="hud-card grid gap-1.5 p-2.5" data-keychain-status={status.mode}>
      <p className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] tracking-[0.06em] uppercase">
        <KeyRound aria-hidden className="size-3.5 text-muted" />
        <span className="text-muted">Keychain</span>
        <span className={tone} data-keychain-service={status.service ?? ""}>
          {label}
        </span>
      </p>
      <p className="text-xs text-muted">{detail}</p>
      {legacy.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-keychain-copy className={hudButtonClass("default", false, "hud-btn--sm")} disabled={busy || remote} onClick={() => void copy()}>
            {busy ? "Copying…" : `Copy ${legacy.length === 1 ? "key" : "keys"} to nuzehub`}
          </button>
          <span className="text-xs text-muted">Copies only; the second-brain entries are kept.</span>
        </div>
      ) : null}
      {note ? (
        <p className="text-xs text-muted" data-keychain-note>
          {note}
        </p>
      ) : null}
    </div>
  );
}
