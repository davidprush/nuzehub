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

export function uid(): string {
  return crypto.randomUUID();
}
