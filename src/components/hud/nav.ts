import { Activity, Brain, CalendarDays, Captions, Globe, History, LineChart, MessageSquare, Newspaper, PenLine, Radar, Sunrise, Timer } from "lucide-react";
import type { ViewId } from "@/lib/desk/types";

export type NavItem = { id: ViewId; label: string; code: string; icon: typeof Sunrise };

export const NAV: NavItem[] = [
  { id: "ops", label: "Ops", code: "OPS", icon: Radar },
  { id: "geo", label: "Hazards", code: "GEO", icon: Activity },
  { id: "pts", label: "Points", code: "PTS", icon: Globe },
  { id: "brief", label: "Brief", code: "SIT", icon: Sunrise },
  { id: "news", label: "News", code: "INT", icon: Newspaper },
  { id: "markets", label: "Markets", code: "MKT", icon: LineChart },
  { id: "chat", label: "Chat", code: "COM", icon: MessageSquare },
  { id: "day", label: "Day", code: "DAY", icon: CalendarDays },
  { id: "ideas", label: "Ideas", code: "IDX", icon: PenLine },
  { id: "brain", label: "Brain", code: "MEM", icon: Brain },
  { id: "transcripts", label: "Transcripts", code: "YTT", icon: Captions },
  { id: "history", label: "History", code: "LOG", icon: History },
  { id: "automate", label: "Automate", code: "AUT", icon: Timer },
];

export const VIEW_LABEL: Record<ViewId, string> = {
  ops: "Ops",
  geo: "Hazards",
  pts: "Points",
  brief: "Brief",
  news: "News",
  markets: "Markets",
  chat: "Chat",
  day: "Day",
  ideas: "Ideas",
  brain: "Brain",
  transcripts: "Transcripts",
  history: "History",
  automate: "Automate",
  settings: "Settings",
};

/** Old persisted view ids that were renamed (the GEO points map became PTS). */
export function migrateView(view: unknown): ViewId | null {
  if (view === "map") return "pts";
  return typeof view === "string" && view in VIEW_LABEL ? (view as ViewId) : null;
}

/** Views drawn as floating panels over the live globe. Everything else opens as a focus sheet. */
export function isImmersive(view: ViewId): boolean {
  return view === "ops" || view === "geo" || view === "pts";
}
