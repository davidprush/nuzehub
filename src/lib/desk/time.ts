import type { Task } from "@/lib/desk/types";

export function dayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function weekKey(d: Date): string {
  const copy = new Date(d);
  const day = copy.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + mondayOffset);
  return dayKey(copy);
}

export function isTaskDone(task: Task, now = new Date()): boolean {
  if (!task.doneOn) return false;
  if (task.recurrence === "once") return true;
  const done = new Date(task.doneOn);
  if (Number.isNaN(done.getTime())) return false;
  if (task.recurrence === "daily") return dayKey(done) === dayKey(now);
  return weekKey(done) === weekKey(now);
}

export function dueTone(due: string | null | undefined, now = new Date()): "overdue" | "today" | "later" | "none" {
  if (!due) return "none";
  const today = dayKey(now);
  if (due < today) return "overdue";
  if (due === today) return "today";
  return "later";
}

export function isSameDay(iso: string, now = new Date()): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return dayKey(d) === dayKey(now);
}

export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export function longDate(now = new Date()): string {
  return now.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function clock(iso: string, allDay: boolean): string {
  if (allDay) return "All day";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function relTime(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const hours = Math.round((now - t) / 36e5);
  if (Math.abs(hours) < 1) return "Just now";
  if (Math.abs(hours) < 24) return hours >= 0 ? `${hours}h ago` : `in ${-hours}h`;
  const days = Math.round(hours / 24);
  return days >= 0 ? `${days}d ago` : `in ${-days}d`;
}

export function money(n: number, currency = "USD"): string {
  const digits = Math.abs(n) >= 1 ? 2 : 4;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: digits,
      minimumFractionDigits: Math.min(2, digits),
    }).format(n);
  } catch {
    return n.toFixed(digits);
  }
}

export function pct(n: number): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}%`;
}

export function compactVolume(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

/**
 * Random v4 UUID. crypto.randomUUID only exists in secure contexts (https or localhost); the desk is often
 * opened over plain http on the LAN (http://airhub.local:8080), where calling it throws a TypeError.
 * getRandomValues works in any context; Math.random is the last resort.
 */
export function uid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") {
    try {
      return c.randomUUID();
    } catch {
      /* fall through */
    }
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 1.2.11 fix 6: saved-item timestamps say which zone they are in (America/New_York, labelled ET). */
export const DESK_ZONE = "America/New_York";
export function stampET(iso: string | number | Date): string {
  const when = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(when.getTime())) return String(iso);
  return `${when.toLocaleString("en-US", { timeZone: DESK_ZONE, month: "numeric", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" })} ET`;
}

/** 1.2.12 fix 4: the Alerts ribbon time of day, 24 hour, in America/New_York with an ET label ("15:47 ET"). */
export function clockET(iso: string | number | Date): string {
  const when = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  return `${when.toLocaleTimeString("en-US", { timeZone: DESK_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} ET`;
}

export function notifyUnsupportedText(): string {
  return "This browser cannot show notifications. Notices still collect here.";
}
