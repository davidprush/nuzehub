/** 1.2.11 fix 7: Ideas opens on the last 7 days; older ideas are one chip away. Pure, tested in ideas-window.test.ts. */
export type IdeaAge = "7" | "30" | "all";
export const IDEA_AGES: { id: IdeaAge; label: string }[] = [
  { id: "7", label: "Last 7 days" },
  { id: "30", label: "Last 30 days" },
  { id: "all", label: "All" },
];
export const IDEA_PAGE = 40;

export function withinAge<T extends { createdAt: string }>(rows: T[], age: IdeaAge, now = Date.now()): { kept: T[]; older: number } {
  if (age === "all") return { kept: rows, older: 0 };
  const cutoff = now - Number(age) * 86_400_000;
  const kept = rows.filter((row) => {
    const at = Date.parse(row.createdAt);
    return Number.isNaN(at) || at >= cutoff;
  });
  return { kept, older: rows.length - kept.length };
}
