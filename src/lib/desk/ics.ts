import type { CalEvent } from "@/lib/desk/types";
import { uid } from "@/lib/desk/time";

function unfold(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

function parseDate(raw: string): { iso: string; allDay: boolean } | null {
  const v = raw.trim();
  if (/^\d{8}$/.test(v)) {
    return { iso: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T00:00:00`, allDay: true };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)/);
  if (!m) return null;
  return {
    iso: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ? "Z" : ""}`,
    allDay: false,
  };
}

export function parseIcs(text: string): CalEvent[] {
  const src = unfold(text);
  const blocks = src.split(/BEGIN:VEVENT/i).slice(1);
  const events: CalEvent[] = [];
  for (const block of blocks) {
    const body = block.split(/END:VEVENT/i)[0] ?? "";
    const lines = body.split("\n");
    let title = "Untitled";
    let start: { iso: string; allDay: boolean } | null = null;
    let end: string | null = null;
    for (const line of lines) {
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const key = line.slice(0, idx).split(";")[0]?.toUpperCase() ?? "";
      const value = line.slice(idx + 1).trim();
      if (key === "SUMMARY") title = value.replace(/\\n/g, " ").replace(/\\,/g, ",") || title;
      if (key === "DTSTART") start = parseDate(value);
      if (key === "DTEND") end = parseDate(value)?.iso ?? null;
    }
    if (!start) continue;
    events.push({
      id: uid(),
      title,
      start: start.iso,
      end,
      allDay: start.allDay,
    });
  }
  return events;
}
