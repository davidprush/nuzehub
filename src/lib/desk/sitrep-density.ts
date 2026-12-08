/**
 * 1.2.12 fixes 1-2, reordered in 1.2.13 fix 4: the Sitrep panel keeps three WHOLE two-line World Developments items on short
 * windows by giving up its least important space first. Steps are cumulative; SitrepPanel measures the room and takes the
 * first step whose three rows fit (the last step when none does). Pure; sitrep-density.test.ts, sitrep-priority-1213.test.ts.
 *   0 full     the 1440x900 look: title (2 lines) plus source line, stats tiles, top hazard line
 *   1 tight    tighter gaps and a tighter title leading (nothing is dropped; this is the only step the
 *              "Write the brief on your model" button may cost, see SitrepPanel)
 *   2 no-src   the source line moves into the item tooltip (it was already there)
 *   3 inline   the four stat tiles become one stat strip
 *   4 no-greet the greeting line goes (the date stays in the panel header)
 *   5 no-hz    the top hazard line (the cyclone / quake line) moves into the hazards summary tooltip. 1.2.13: it now goes
 *              AFTER the greeting, so the hazard line has priority over the greeting and over the button
 *   6 no-haz   the hazards summary goes (HAZARDS stays one click away on GEO and in the Layers list)
 * The "Write the brief on your model" button has the lowest priority: it shows only where it fits whole under three rows,
 * and never costs a hazard line, a source line or the greeting.
 */
export interface Density {
  noSource: boolean;
  noHazardTop: boolean;
  inlineStats: boolean;
  tight: boolean;
  noGreeting: boolean;
  noHazards: boolean;
}

export const DENSITY_STEPS: readonly Density[] = [
  { noSource: false, noHazardTop: false, inlineStats: false, tight: false, noGreeting: false, noHazards: false },
  { noSource: false, noHazardTop: false, inlineStats: false, tight: true, noGreeting: false, noHazards: false },
  { noSource: true, noHazardTop: false, inlineStats: false, tight: true, noGreeting: false, noHazards: false },
  { noSource: true, noHazardTop: false, inlineStats: true, tight: true, noGreeting: false, noHazards: false },
  { noSource: true, noHazardTop: false, inlineStats: true, tight: true, noGreeting: true, noHazards: false },
  { noSource: true, noHazardTop: true, inlineStats: true, tight: true, noGreeting: true, noHazards: false },
  { noSource: true, noHazardTop: true, inlineStats: true, tight: true, noGreeting: true, noHazards: true },
];

/** Index of the first step for which `fits` is true; the last step when none fits. */
export function pickDensity(fits: (step: Density, index: number) => boolean, steps: readonly Density[] = DENSITY_STEPS): number {
  for (let i = 0; i < steps.length; i++) if (fits(steps[i]!, i)) return i;
  return steps.length - 1;
}
