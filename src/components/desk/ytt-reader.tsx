/**
 * Modular Plan Stage B12 (YTT Stage 4): the inbox reader. It opens the selected transcript note through the YouTube port
 * (client.ts -> host -> port.loadTranscript) and shows its lines. A deep link (an anchor or a timestamp) lands on one line:
 * that line is highlighted with the page's existing ytt-line classes and scrolled into view inside the reader only.
 * Fix 1: the note's header (title and details, rendered above this block by the reader pane) stays pinned at the top of the
 * reader pane while only the lines scroll, and a deep link puts the landed line at the top of the lines, fully visible right
 * below the pinned header, so no line is cut above it. The "Transcript · N lines" label scrolls with the lines, so the
 * lines keep the room they had in B12.
 * No brain, no Automate (AUT), no host imports; existing theme tokens and classes only (nothing added to styles.css).
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Empty } from "@/components/desk/ui";
import { fetchTranscript } from "@/lib/youtube/client";
import { landingAnchor, lineClock, lineKey } from "@/lib/youtube/reader";
import type { TranscriptItem } from "@/lib/youtube/types";

type NoteState = { id: string; state: "loading" | "ready" | "missing" | "error"; note: TranscriptItem | null; error?: string };

/** The landed line is filled with the accent, so its time label takes the on-accent ink, exactly as a selected inbox row does (same existing utility class, no new CSS). */
const ON_ACCENT = " [&_.hud-label]:!text-(--ytt-on-accent)";

/** Existing utility classes that turn the reader pane's scroll area into a fixed column: the note header stays put, the lines scroll. */
const SCROLLER_PIN = ["flex", "flex-col", "overflow-hidden", "pb-0"];
const ARTICLE_PIN = ["flex", "min-h-0", "flex-1", "flex-col"];

export function YttNoteReader({ item, link }: { item: TranscriptItem; link: string | null }) {
  const [note, setNote] = useState<NoteState>({ id: item.item_id, state: "loading", note: null });
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let live = true;
    setNote((cur) => (cur.id === item.item_id && cur.state === "ready" ? cur : { id: item.item_id, state: "loading", note: null }));
    fetchTranscript(item.item_id)
      .then((full) => {
        if (!live) return;
        setNote(full ? { id: item.item_id, state: "ready", note: full } : { id: item.item_id, state: "missing", note: null });
      })
      .catch((error: unknown) => {
        if (live) setNote({ id: item.item_id, state: "error", note: null, error: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      live = false;
    };
  }, [item.item_id]);

  const segments = note.id === item.item_id && note.note ? note.note.segments : [];
  const on = landingAnchor(segments, link);
  const ready = note.id === item.item_id && note.state === "ready" && segments.length > 0;

  useLayoutEffect(() => {
    // Pin the note header: the pane's scroll area stops scrolling as a whole and becomes a column whose only scrolling part is the lines list.
    const root = rootRef.current;
    if (!ready || !root) return;
    const article = root.closest("article");
    const scroller = root.closest(".hud-scroll");
    if (!article || !scroller) return;
    scroller.classList.add(...SCROLLER_PIN);
    article.classList.add(...ARTICLE_PIN);
    (scroller as HTMLElement).scrollTop = 0;
    return () => {
      scroller.classList.remove(...SCROLLER_PIN);
      article.classList.remove(...ARTICLE_PIN);
    };
  }, [ready, item.item_id]);

  useLayoutEffect(() => {
    // Put the landed line at the top of the lines list, right below the pinned header (never scroll the page sideways).
    const list = listRef.current;
    if (!ready || !list) return;
    if (!on) {
      list.scrollTop = 0;
      return;
    }
    const line = list.querySelector('[data-ytt-line="' + CSS.escape(on) + '"]') as HTMLElement | null;
    if (!line) return;
    const align = () => {
      list.scrollTop += line.getBoundingClientRect().top - list.getBoundingClientRect().top;
    };
    align();
    // The desk's deep-link landing (use-nav-landing) calls scrollIntoView on the landed line a few frames later, and again
    // after 450 ms; that leaves the line a little below the top with the line above cut. Re-align after each of those.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      align();
      raf2 = requestAnimationFrame(align);
    });
    const timers = [120, 350, 600, 1000].map((ms) => window.setTimeout(align, ms));
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      for (const t of timers) window.clearTimeout(t);
    };
  }, [on, ready, segments.length]);

  if (note.id !== item.item_id || note.state === "loading") {
    return (
      <div className="mt-4 border-t border-line pt-3" data-ytt-note="loading">
        <p className="hud-label !normal-case tracking-normal">Opening the note…</p>
      </div>
    );
  }
  if (note.state === "error") {
    return (
      <div className="mt-4 border-t border-line pt-3" data-ytt-note="error">
        <Empty>The note could not be opened: {String(note.error ?? "").slice(0, 160)}</Empty>
      </div>
    );
  }
  if (note.state === "missing" || !segments.length) {
    return (
      <div className="mt-4 border-t border-line pt-3" data-ytt-note="empty">
        <Empty>{note.state === "missing" ? "This transcript note is not in the notes folder." : "This note has no transcript lines yet."}</Empty>
      </div>
    );
  }
  return (
    <div ref={rootRef} className="mt-4 flex min-h-0 flex-1 flex-col border-t border-line pt-3" data-ytt-note="ready" data-ytt-note-id={item.item_id}>
      <ol ref={listRef} className="hud-scroll flex min-h-0 flex-1 flex-col overflow-y-auto" aria-label={"Transcript of " + item.title} data-ytt-lines>
        <li aria-hidden="true" className="hud-label mb-1 shrink-0" data-ytt-lines-label>Transcript · {segments.length} lines</li>
        {segments.map((seg) => (
          <li key={seg.anchor} data-ytt-line={seg.anchor} data-nav-target={lineKey(item.item_id, seg.anchor)} className={on === seg.anchor ? "ytt-hit shrink-0" : "shrink-0"} aria-current={on === seg.anchor ? "location" : undefined}>
            <div className={"ytt-line" + (on === seg.anchor ? " ytt-line--on" + ON_ACCENT : "")}>
              <span className="hud-label w-14 shrink-0 !normal-case tabular-nums tracking-normal">{lineClock(seg.t)}</span>
              <span className="min-w-0 text-sm break-words">{seg.text}</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
