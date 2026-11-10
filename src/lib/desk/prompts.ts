import { voicePrompt } from "@/lib/desk/ai";
import type { Prefs } from "@/lib/desk/types";

export function systemPrompt(prefs: Prefs): string {
  return voicePrompt(prefs);
}
