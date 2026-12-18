/**
 * Modular Plan Stage B12 (YTT Stage 4): the reader's line logic. Pure: no I/O.
 * A deep link names a line by its anchor ("s0042") or by a timestamp ("t=95", "95s", "1:35", "1:02:03"); either way it lands
 * on one line of the note: the anchor itself, or the last line that starts at or before that time.
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import type { TranscriptSegment } from "./types.ts";

/** Seconds from "t=95", "95", "95s", "1m35s", "1:35" or "1:02:03"; null when it is not a timestamp. */
export function timestampSeconds(raw: string | null | undefined): number | null {
  const t = String(raw ?? "").trim().replace(/^[?&#]?t=/i, "");
  if (!t) return null;
  if (/^\d+(\.\d+)?s?$/.test(t)) return Math.floor(parseFloat(t));
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  if (hms && (hms[1] || hms[2] || hms[3])) return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0);
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(t);
  if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  return null;
}

/** The anchor of the line a deep link lands on, or null when the note has no such line. */
export function landingAnchor(segments: TranscriptSegment[], link: string | null | undefined): string | null {
  if (!link || !segments.length) return null;
  const exact = segments.find((s) => s.anchor === link);
  if (exact) return exact.anchor;
  const secs = timestampSeconds(link);
  if (secs === null) return null;
  let hit: TranscriptSegment | null = null;
  for (const s of segments) {
    const start = Number.isFinite(s.start_ms) ? s.start_ms / 1000 : s.t;
    if (start <= secs) hit = s;
    else break;
  }
  return (hit ?? segments[0]).anchor;
}

/** "mm:ss" or "h:mm:ss" for a line's start. */
export function lineClock(t: number): string {
  const s = Math.max(0, Math.floor(Number(t) || 0));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const rest = String(mm).padStart(2, "0") + ":" + String(ss).padStart(2, "0");
  return hh ? hh + ":" + rest : rest;
}

/** The deep-link key a line carries (the same key the desk search lands on). */
export function lineKey(itemId: string, anchor: string): string {
  return "transcripts:" + itemId + ":" + anchor;
}
