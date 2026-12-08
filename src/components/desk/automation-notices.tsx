import { stampET } from "@/lib/desk/time";
import { useEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { Panel } from "@/components/desk/ui";
import { liveNotices } from "@/lib/desk/notices";
import { useDesk } from "@/lib/desk/store";
import type { AutomationNotice } from "@/lib/desk/types";

const UNDO_MS = 8000;

type Undo = { cleared: AutomationNotice[]; previousClearedAt: string | null; seq: number };

/**
 * Notices from automations that fired. "Clear all" acts at once (no dialog) and offers Undo for a few seconds.
 * The clear is written to the store, so it syncs to the host (data/instance.json) and survives reloads; a watermark
 * keeps stale tabs from re-sending cleared notices, while notices fired afterwards still land.
 */
export function AutomationNotices() {
  const raw = useDesk((s) => s.automationNotices);
  const clearedAt = useDesk((s) => s.automationNoticesClearedAt);
  const dismiss = useDesk((s) => s.dismissAutomationNotice);
  const clearAll = useDesk((s) => s.clearAutomationNotices);
  const restore = useDesk((s) => s.restoreAutomationNotices);
  const notices = liveNotices(raw, clearedAt);
  const [undo, setUndo] = useState<Undo | null>(null);
  const seq = useRef(0);
  const [hold, setHold] = useState(false);

  // The Undo offer expires after a few seconds, but not while the pointer or focus is on it.
  useEffect(() => {
    if (!undo || hold) return;
    const timer = window.setTimeout(() => setUndo((current) => (current?.seq === undo.seq ? null : current)), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo, hold]);

  if (notices.length === 0 && !undo) return null;

  const onClear = () => {
    const result = clearAll();
    if (result.cleared.length) {
      setHold(false);
      setUndo({ ...result, seq: ++seq.current });
    }
  };

  return (
    <Panel
      title="Notices"
      kicker="From automations that fired"
      action={
        notices.length > 0 ? (
          <button type="button" className="hud-btn hud-btn--danger" onClick={onClear} title="Clear every notice (you can undo for a few seconds)">
            <X className="size-3" aria-hidden />
            Clear all <span className="hud-num text-fg">{notices.length}</span>
          </button>
        ) : null
      }
    >
      {undo ? (
        <div
          role="status"
          onMouseEnter={() => setHold(true)}
          onMouseLeave={() => setHold(false)}
          onFocus={() => setHold(true)}
          onBlur={() => setHold(false)}
          className="hud-in mb-2 flex items-center gap-3 rounded-[2px] border border-line bg-surface-2/60 px-3 py-2 text-sm">
          <span className="hud-pulse size-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
          <span className="min-w-0 flex-1 text-muted">
            Cleared <span className="hud-num text-fg">{undo.cleared.length}</span> {undo.cleared.length === 1 ? "notice" : "notices"}.
          </span>
          <button
            type="button"
            className="hud-btn hud-btn--primary"
            onClick={() => {
              restore(undo.cleared, undo.previousClearedAt);
              setUndo(null);
              setHold(false);
            }}
          >
            <RotateCcw className="size-3" aria-hidden /> Undo
          </button>
          <button type="button" aria-label="Hide" className="hud-btn hud-btn--quiet hud-btn--icon hud-btn--sm" onClick={() => {
              setUndo(null);
              setHold(false);
            }}>
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
      {notices.length > 0 ? (
        <ul className="grid">
          {notices.map((notice) => (
            <li key={notice.id} className="group flex items-start justify-between gap-3 border-b border-line py-2 first:pt-0 last:border-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">{notice.title}</p>
                <p className="text-sm break-words text-muted">{notice.body}</p>
                <p className="hud-num text-[11px] text-muted">{stampET(notice.at)}</p>
              </div>
              <button
                type="button"
                aria-label={`Dismiss notice: ${notice.title}`}
                title="Dismiss"
                onClick={() => dismiss(notice.id)}
                className="hud-btn hud-btn--quiet hud-btn--danger hud-btn--icon shrink-0 opacity-60 hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No notices. New ones appear here when a rule fires.</p>
      )}
    </Panel>
  );
}
