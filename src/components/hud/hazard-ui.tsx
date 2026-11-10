import { useMemo } from "react";
import { Activity, Mountain, Wind } from "lucide-react";
import { useClock } from "@/components/hud/use-desktop";
import { useGlobe } from "@/lib/desk/globe-store";
import type { HazardEvent, HazardKind } from "@/lib/desk/hazard-sources";
import { SEVERITY_LABEL, useHazards, visibleEvents } from "@/lib/desk/hazard-store";

export const KIND_ICON: Record<HazardKind, typeof Activity> = { quake: Activity, volcano: Mountain, storm: Wind };
export const SEVERITY_TONE = ["text-muted", "text-accent", "text-warn", "text-down"] as const;
export const WINDOW_LABEL = { "1h": "1 h", "24h": "24 h", "7d": "7 d", "30d": "30 d" } as const;
export const MAG_FLOORS = [0, 2.5, 4.5, 6] as const;

export function useVisibleHazards() {
  const results = useHazards((s) => s.results);
  const window = useHazards((s) => s.window);
  const layers = useHazards((s) => s.layers);
  const minQuakeMag = useHazards((s) => s.minQuakeMag);
  const now = useClock(60_000);
  return useMemo(() => visibleEvents({ results, window, layers, minQuakeMag }, now), [results, window, layers, minQuakeMag, now]);
}

export function focusHazard(event: HazardEvent) {
  useHazards.getState().select(event.id);
  useGlobe.getState().flyTo(event.lat, event.lon, event.kind === "storm" ? 1.7 : 1.35);
}

export function magLabel(event: HazardEvent): string {
  if (event.kind === "quake") return event.magnitude !== null ? `M${event.magnitude.toFixed(1)}` : "M?";
  if (event.kind === "storm") return event.magnitude !== null ? `${Math.round(event.magnitude)} kt` : "—";
  return event.level.split(" / ")[0] || SEVERITY_LABEL[event.severity];
}

export function fmtCoord(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? "E" : "W"}`;
}

