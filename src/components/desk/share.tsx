import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { Share2 } from "lucide-react";
import { useDesk } from "@/lib/desk/store";
import { shareTargets, type SharePayload } from "@/lib/desk/share-targets";
import { xPostUrl } from "@/lib/desk/x";
import { Button } from "@/components/desk/ui";

export function ShareButton({
  label = "Share",
  disabled = false,
  appearance = "button",
  getPayload,
}: {
  label?: string;
  disabled?: boolean;
  appearance?: "button" | "icon";
  getPayload: () => SharePayload | Promise<SharePayload>;
}) {
  const account = useDesk((s) => s.xAccount);
  const setView = useDesk((s) => s.setView);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payload, setPayload] = useState<SharePayload | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function openSheet() {
    setBusy(true);
    setNote(null);
    try {
      const next = await getPayload();
      setPayload(next);
      setOpen(true);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not prepare that share.");
    } finally {
      setBusy(false);
    }
  }

  function openHref(href: string) {
    window.open(href, "_blank", "noopener,noreferrer");
  }

  function postOnX() {
    if (!payload) return;
    const text = withHandle(payload.text || payload.title, account?.handle ?? "");
    openHref(xPostUrl(text, payload.url));
  }

  async function shareFile(kind: "png" | "jpeg") {
    if (!payload?.image) return;
    const blob = kind === "png" ? payload.image.png : payload.image.jpeg;
    const mime = kind === "png" ? "image/png" : "image/jpeg";
    const filename = `${payload.image.filename}.${kind === "png" ? "png" : "jpg"}`;
    const file = new File([blob], filename, { type: mime });
    const data = { files: [file], title: payload.title, text: payload.text };
    try {
      if (navigator.canShare?.(data)) {
        await navigator.share(data);
        setNote("Shared.");
        return;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
    downloadBlob(blob, filename);
    setNote("Downloaded. Attach that file if the other app cannot take it directly.");
  }

  async function copyText() {
    if (!payload) return;
    const value = [payload.text, payload.url].filter(Boolean).join("\n\n");
    try {
      await navigator.clipboard.writeText(value);
      setNote("Copied.");
    } catch {
      setNote("Copy was blocked. Select the text from the post instead.");
    }
  }

  const targets = payload ? shareTargets(payload).filter((item) => item.id !== "x") : [];
  const sheet =
    open && payload && typeof document !== "undefined"
      ? createPortal(
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => setOpen(false)}>
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className="desk-solid grid max-h-[85vh] w-full max-w-md gap-3 overflow-auto rounded-xl border border-line p-4 shadow-panel"
              onClick={(event) => event.stopPropagation()}
            >
              <div>
                <p id={titleId} className="text-base font-semibold text-fg">
                  Share
                </p>
                <p className="mt-1 line-clamp-2 text-sm text-muted">{payload.title}</p>
              </div>
              <p className="text-sm leading-relaxed text-muted">
                {account
                  ? `Post on X opens x.com with your X login. When this browser is signed in as @${account.handle}, the post comes from that account.`
                  : "Post on X opens x.com and asks you to log in if this browser is signed out. Link your handle so NuzeHub knows which account you use."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button tone="solid" onClick={postOnX}>
                  Post on X
                </Button>
                {account ? null : (
                  <Button
                    tone="ghost"
                    onClick={() => {
                      setOpen(false);
                      setView("settings");
                    }}
                  >
                    Link X
                  </Button>
                )}
                {targets.map((item) => (
                  <Button key={item.id} tone="ghost" onClick={() => openHref(item.href)}>
                    {item.label}
                  </Button>
                ))}
                <Button tone="quiet" onClick={() => void copyText()}>
                  {payload.url ? "Copy link" : "Copy text"}
                </Button>
              </div>
              {payload.image ? (
                <div className="grid gap-2 border-t border-line pt-3">
                  <p className="text-sm text-muted">
                    Map image as PNG or JPEG. X gets the caption; attach the file in the composer, or use Share if this device can hand the picture to another app.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button tone="ghost" onClick={() => void shareFile("png")}>
                      Share PNG
                    </Button>
                    <Button tone="ghost" onClick={() => void shareFile("jpeg")}>
                      Share JPEG
                    </Button>
                    <Button tone="quiet" onClick={() => downloadBlob(payload.image!.png, `${payload.image!.filename}.png`)}>
                      Download PNG
                    </Button>
                    <Button tone="quiet" onClick={() => downloadBlob(payload.image!.jpeg, `${payload.image!.filename}.jpg`)}>
                      Download JPEG
                    </Button>
                  </div>
                </div>
              ) : null}
              {note ? <p className="text-sm text-fg">{note}</p> : null}
              <div className="flex justify-end">
                <Button tone="quiet" onClick={() => setOpen(false)}>
                  Close
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {appearance === "icon" ? (
        <button
          type="button"
          aria-label={label}
          title={note && !open ? note : busy ? "Preparing…" : label}
          onClick={() => void openSheet()}
          disabled={disabled || busy}
          className="hud-btn hud-btn--quiet hud-btn--icon hud-btn--sm"
        >
          <Share2 className="size-4" />
        </button>
      ) : (
        <Button tone="ghost" onClick={() => void openSheet()} disabled={disabled || busy}>
          <Share2 className="size-4" />
          {busy ? "Preparing…" : label}
        </Button>
      )}
      {!open && note && appearance !== "icon" ? <p className="text-sm text-down">{note}</p> : null}
      {sheet}
    </>
  );
}

function withHandle(text: string, handle: string): string {
  const body = text.trim();
  if (!handle) return body;
  if (new RegExp(`@${handle}\\b`, "i").test(body)) return body;
  return `${body}\n\n@${handle}`.trim();
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
