import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/desk/ui";
import { extractPdfText, markdownToNotes, parseEml, parseMbox, sourceKindForName } from "@/lib/brain/files";
import { useBrain } from "@/lib/brain/store";
import type { SourceKind } from "@/lib/brain/types";

export function CaptureModal({
  open,
  seed,
  onClose,
  onSaved,
}: {
  open: boolean;
  seed?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const capture = useBrain((s) => s.capture);
  const addImported = useBrain((s) => s.addImported);
  const [body, setBody] = useState("");
  const [tag, setTag] = useState("quick");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);

  useEffect(() => {
    if (!open) return;
    setBody(seed ?? "");
    setUrl(seed && /^https?:\/\//.test(seed) ? seed.split(/\s/)[0] ?? "" : "");
    setError(null);
  }, [open, seed]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function saveText() {
    const text = body.trim();
    if (!text && !url.trim()) {
      setError("Write something, paste a URL, or attach a file.");
      return;
    }
    await capture({
      body: text || url.trim(),
      url: url.trim(),
      sourceKind: url.trim() ? "url" : "text",
      sourceTag: tag || "quick",
    });
    setBody("");
    onSaved();
    onClose();
  }

  async function ingest(files: FileList | File[]) {
    setError(null);
    const imported: { title?: string; body: string; sourceKind: SourceKind; sourceTag: string; url?: string }[] = [];
    for (const file of Array.from(files)) {
      const kind = sourceKindForName(file.name);
      if (kind === "image") {
        await capture({
          title: file.name,
          body: file.name,
          sourceKind: "image",
          sourceTag: tag || "image",
          blob: file,
          mime: file.type || "image/*",
          filename: file.name,
        });
        continue;
      }
      if (kind === "pdf") {
        const text = extractPdfText(new Uint8Array(await file.arrayBuffer()));
        imported.push({
          title: file.name.replace(/\.pdf$/i, ""),
          body: text || `${file.name} had no selectable text. Paste the page if it is a scan.`,
          sourceKind: "pdf",
          sourceTag: tag || "pdf",
        });
        continue;
      }
      const raw = await file.text();
      if (file.name.toLowerCase().endsWith(".mbox")) {
        imported.push(...parseMbox(raw).map((item) => ({ ...item, sourceKind: "email" as const, sourceTag: item.sourceTag || tag })));
        continue;
      }
      if (file.name.toLowerCase().endsWith(".eml")) {
        const mail = parseEml(raw);
        imported.push({ ...mail, sourceKind: "email", sourceTag: mail.sourceTag || tag });
        continue;
      }
      imported.push(
        ...markdownToNotes(raw).map((item) => ({
          ...item,
          sourceKind: "markdown" as const,
          sourceTag: item.sourceTag || tag || "markdown",
        })),
      );
    }
    if (imported.length) await addImported(imported);
    onSaved();
    onClose();
  }

  async function toggleMic() {
    if (recording && recorder.current) {
      recorder.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const media = new MediaRecorder(stream);
      chunks.current = [];
      media.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      media.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks.current, { type: media.mimeType || "audio/webm" });
        void capture({
          title: "Voice memo",
          body: body.trim() || "Voice memo",
          sourceKind: "voice",
          sourceTag: tag || "voice",
          blob,
          mime: blob.type,
          filename: "memo.webm",
        }).then(() => {
          onSaved();
          onClose();
        });
      };
      recorder.current = media;
      media.start();
      setRecording(true);
    } catch {
      setError("The browser did not allow the microphone.");
    }
  }

  const bookmarklet = `javascript:void(window.open(${JSON.stringify(window.location.origin)}+'/#capture='+encodeURIComponent(document.title+' '+location.href)))`;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/40 p-4 pt-[12vh]" role="dialog" aria-label="Quick capture">
      <form
        className="desk-solid w-full max-w-xl rounded-md border border-line p-4 shadow-panel"
        onSubmit={(event) => {
          event.preventDefault();
          void saveText();
        }}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Quick capture</h2>
          <Button tone="quiet" type="button" onClick={onClose}>
            Close
          </Button>
        </div>
        <textarea
          autoFocus
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder="A note, a quote, or a URL. Use [[Note title]] to link."
          className="hud-input hud-input--area min-h-32 w-full"
          onPaste={(event) => {
            const files = event.clipboardData.files;
            if (files.length) {
              event.preventDefault();
              void ingest(files);
            }
          }}
        />
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <input
            value={tag}
            onChange={(event) => setTag(event.target.value)}
            placeholder="Source tag"
            className="hud-input"
          />
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="URL, if this came from the web"
            className="hud-input"
          />
        </div>
        {error ? <p className="mt-2 text-sm text-down">{error}</p> : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button tone="solid" type="submit">
            Save
          </Button>
          <Button tone="ghost" type="button" onClick={() => void toggleMic()}>
            {recording ? "Stop memo" : "Voice memo"}
          </Button>
          <label className="hud-btn cursor-pointer">
            Import
            <input
              type="file"
              multiple
              accept=".md,.txt,.pdf,.eml,.mbox,.png,.jpg,.jpeg,.gif,.webp,image/*"
              className="sr-only"
              onChange={(event) => {
                if (event.target.files?.length) void ingest(event.target.files);
              }}
            />
          </label>
        </div>
        <p className="mt-3 text-xs text-muted">
          Press C anywhere outside a field, or drag in Markdown, PDF, email, or images. Bookmarklet:{" "}
          <button
            type="button"
            className="hud-btn hud-btn--link"
            onClick={() => void navigator.clipboard.writeText(bookmarklet)}
          >
            copy
          </button>
          . A browser extension is in the extension folder of the project: Chrome, Load unpacked.
        </p>
      </form>
    </div>
  );
}
