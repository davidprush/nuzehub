import type { PreferenceAspect, PreferenceExample } from "@/lib/desk/types";

export const PREFERENCE_ASPECTS: { id: PreferenceAspect; label: string }[] = [
  { id: "freshness", label: "Freshness" },
  { id: "sources", label: "Sources" },
  { id: "markets", label: "Markets" },
  { id: "topics", label: "Topic weight" },
  { id: "other", label: "Other" },
];

export function preferenceGuidance(items: PreferenceExample[] | undefined): string {
  const recent = (items ?? []).slice(0, 12);
  if (recent.length === 0) return "";
  return [
    "Preferences this reader recorded about how you use current data. Follow them on the next answer.",
    "These notes stay on this desk for a later LoRA or RLHF fine-tune. They are not a retrained model yet.",
    ...recent.map((item) => {
      const stance = item.verdict === "up" ? "Do more of this" : "Do less of this";
      const detail =
        item.note.trim() ||
        (item.verdict === "up" ? "The last answer used current data well." : "The last answer misused or ignored current data.");
      return `- ${stance} (${item.aspect}): ${detail}`;
    }),
  ].join("\n");
}

export function preferenceExport(items: PreferenceExample[]): string {
  const lines = items.map((item) =>
    JSON.stringify({
      type: item.verdict === "up" ? "sft" : "preference",
      rating: item.verdict,
      task: item.task,
      aspect: item.aspect,
      prompt: item.prompt,
      completion: item.output,
      note: item.note,
      at: item.at,
    }),
  );
  const ups = items.filter((item) => item.verdict === "up");
  for (const rejected of items.filter((item) => item.verdict === "down")) {
    const chosen =
      ups.find((item) => item.task === rejected.task && item.prompt === rejected.prompt) ??
      ups.find((item) => item.task === rejected.task);
    if (!chosen) continue;
    lines.push(
      JSON.stringify({
        type: "dpo",
        task: rejected.task,
        aspect: rejected.aspect,
        prompt: rejected.prompt,
        chosen: chosen.output,
        rejected: rejected.output,
        note: rejected.note,
        at: rejected.at,
      }),
    );
  }
  return lines.join("\n");
}
