/**
 * Modular Plan Stage B12 (YTT Stage 4): manual download of one video or one playlist, above the inbox list. It talks only
 * to client.ts (host -> port); the host checks the cooldown before YouTube is asked and the reply says so. The status line
 * is short-lived: it clears itself after a few seconds and whenever the link is edited, so no message lingers.
 * Existing theme tokens, components and classes only.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { HudButton, HudInput } from "@/components/hud/controls";
import { postDownload } from "@/lib/youtube/client";
import type { Snapshot } from "@/lib/youtube/snapshot-core";

export const DOWNLOAD_NOTE_MS = 6000;

export function YttDownload({ onSnapshot }: { onSnapshot?: (snapshot: Snapshot) => void }) {
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "wait" | "warn" } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function show(text: string, tone: "ok" | "wait" | "warn") {
    window.clearTimeout(timer.current);
    setNote({ text, tone });
    timer.current = window.setTimeout(() => setNote(null), DOWNLOAD_NOTE_MS);
  }

  async function submit() {
    if (busy || !ref.trim()) return;
    setBusy(true);
    try {
      const res = await postDownload(ref.trim());
      if (res.snapshot && onSnapshot) onSnapshot(res.snapshot);
      show(res.message, res.cooling ? "wait" : res.ok ? "ok" : "warn");
      if (res.ok) setRef("");
    } catch (error) {
      show("The download could not start: " + (error instanceof Error ? error.message : String(error)).slice(0, 160), "warn");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-1 border-b border-line px-3 py-2"
      data-ytt-download
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex min-w-0 items-center gap-1">
        <HudInput
          className="min-w-0 flex-1"
          value={ref}
          disabled={busy}
          aria-label="Video or playlist URL"
          placeholder="Video or playlist URL"
          onChange={(event) => {
            setRef(event.target.value);
            if (note) setNote(null);
          }}
        />
        <HudButton
          type="submit"
          icon
          disabled={busy || !ref.trim()}
          aria-label={busy ? "Downloading…" : "Download"}
          title="Download one video or playlist"
        >
          <Download className="size-3.5" />
        </HudButton>
      </div>
      {note ? (
        <p role="status" data-ytt-download-status={note.tone} className={"hud-label !normal-case tracking-normal break-words " + (note.tone === "warn" ? "text-down" : note.tone === "wait" ? "text-warn" : "")}>
          {note.text}
        </p>
      ) : null}
    </form>
  );
}
