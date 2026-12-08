/**
 * 1.2.7: the Sitrep hazards line names its time window. The window is the GEO panel's saved choice, which can differ
 * between origins (one browser on 24h, another on 7d), so "8 M5+" and "55 M5+" looked contradictory without it.
 */
export function hazardSummary(quakes: number, storms: number, window: string): string {
  return `${quakes} M5+ (${window}) \u00b7 ${storms} storm${storms === 1 ? "" : "s"}`;
}
