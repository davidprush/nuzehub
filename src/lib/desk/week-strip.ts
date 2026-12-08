/**
 * 1.2.11 fix 8: the Day week strip shows how many items each day holds, or nothing (never a bare "·").
 * Today also counts open tasks with no due date and overdue tasks, since those are today's checklist.
 */
import { dayKey, isSameDay, isTaskDone } from "./time.ts";
import type { Task } from "@/lib/desk/types";

export type WeekDay = { key: string; label: string; day: number; events: number; due: number; today: boolean; count: number; text: string };

export function weekCountText(count: number): string {
  return count ? `${count} ${count === 1 ? "item" : "items"}` : "";
}

export function weekStrip(tasks: Task[], events: { start: string }[], now = new Date()): WeekDay[] {
  const todayKey = dayKey(now);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + index);
    const key = dayKey(date);
    const today = key === todayKey;
    const eventCount = events.filter((event) => isSameDay(event.start, date)).length;
    const due = tasks.filter((task) => {
      if (isTaskDone(task, date)) return false;
      if (task.due === key) return true;
      return today && (!task.due || task.due < key);
    }).length;
    const count = eventCount + due;
    return { key, label: date.toLocaleDateString(undefined, { weekday: "narrow" }), day: date.getDate(), events: eventCount, due, today, count, text: weekCountText(count) };
  });
}
