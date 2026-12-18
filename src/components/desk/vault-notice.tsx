import { useEffect, useState } from "react";
import { readVaultNotice } from "@/lib/host/vault-api";
import { vaultSkippedMessage, type VaultNotice as Notice } from "@/lib/host/vault-access";

const POLL_MS = 3000;

/**
 * Shown at the top of the pages that list notes (Brain, Ideas) only while macOS refuses to list part of the notes folder (data-vault-notice). A healthy notes folder, or none at all,
 * renders nothing. It asks the host for the notice itself (no other module is involved), so the strip appears and clears as
 * access is lost and comes back. It uses the classes and tokens of the Notices undo strip, so both themes follow it.
 */
export function VaultNotice() {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void readVaultNotice()
        .then((next) => {
          if (alive) setNotice((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        })
        .catch(() => undefined);
    read();
    const timer = window.setInterval(read, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  if (!notice) return null;
  return (
    <div
      role="status"
      data-vault-notice
      className="hud-in flex min-w-0 items-center gap-3 rounded-[2px] border border-line bg-surface-2/60 px-3 py-2 text-sm">
      <span className="hud-pulse size-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
      <span className="min-w-0 flex-1 break-words text-muted">{vaultSkippedMessage(notice)}</span>
    </div>
  );
}
