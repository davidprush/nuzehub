/**
 * Look sync (NuzeHub 1.2.6, F3): the most recent explicit look choice wins.
 *
 * The desk syncs through the host (data/instance.json). Before 1.2.6 a host
 * snapshot replaced the whole desk on boot and on the 2 s heartbeat, so a theme
 * picked in this browser (or written to localStorage by the NuzeHub.app wrapper)
 * was reverted by an older host copy. Each desk now carries `lookAt`, the time of
 * its latest explicit look choice, and `lookSig`, the look it last tracked. When
 * two desks meet, the look group (appearance, themes, font, ink, shade, glass)
 * comes from the one with the newer `lookAt`; everything else syncs as before.
 *
 * Pure module: no imports, safe for the client bundle and for node --test.
 */
export const LOOK_KEYS = ["appearance", "darkTheme", "lightTheme", "font", "ink", "shade", "glass"] as const;
export type LookKey = (typeof LOOK_KEYS)[number];
type Rec = Record<string, unknown>;

/** The look the store starts with; a desk still showing it has made no choice yet. */
export const DEFAULT_LOOK: Readonly<Record<LookKey, string>> = {
  appearance: "dark",
  darkTheme: "hud",
  lightTheme: "primer",
  font: "system",
  ink: "theme",
  shade: "flat",
  glass: "solid",
};

export function lookOf(desk: Rec | null | undefined): Rec {
  const out: Rec = {};
  if (!desk) return out;
  for (const key of LOOK_KEYS) if (key in desk) out[key] = desk[key];
  return out;
}

export function lookSig(desk: Rec | null | undefined): string {
  return JSON.stringify(LOOK_KEYS.map((key) => (desk && key in desk ? desk[key] : null)));
}

export const DEFAULT_LOOK_SIG = lookSig(DEFAULT_LOOK as Rec);

export function lookAtOf(desk: Rec | null | undefined): number {
  const value = desk?.lookAt;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Fields to set with an explicit look choice (the store's setters and the app hook). */
export function stampLook(current: Rec, patch: Rec, now: number): Rec {
  const next = { ...current, ...patch };
  return { ...patch, lookAt: Math.max(now, lookAtOf(current) + 1), lookSig: lookSig(next) };
}

/**
 * A look changed outside the tracked setters (hand-edited localStorage, or the
 * NuzeHub.app wrapper writing `state.darkTheme`): the stored signature no longer
 * matches. That is still the user's explicit choice, so it gets a fresh stamp.
 * Returns the fields to set, or null when the look is the tracked one.
 */
export function stampUntracked(desk: Rec, now: number): Rec | null {
  const sig = typeof desk.lookSig === "string" && desk.lookSig ? desk.lookSig : DEFAULT_LOOK_SIG;
  const current = lookSig(desk);
  if (current === sig) return null;
  return { lookAt: Math.max(now, lookAtOf(desk) + 1), lookSig: current };
}

/**
 * Apply an incoming (host) desk over the local one. When the local look choice is
 * newer, the incoming look group is replaced by the local one and `localWon` says
 * the host is behind and should be sent the newer choice.
 */
export function resolveIncomingLook<T extends Rec | null>(local: Rec, incoming: T): { desk: T; localWon: boolean } {
  if (!incoming) return { desk: incoming, localWon: false };
  const mine = lookAtOf(local);
  if (mine > lookAtOf(incoming)) {
    const desk = { ...incoming, ...lookOf(local), lookAt: mine, lookSig: lookSig(local) } as Rec as T;
    return { desk, localWon: true };
  }
  if (!("lookSig" in incoming) && LOOK_KEYS.some((key) => key in incoming)) {
    // A host desk from before 1.2.6: keep its look, and track it so it is not mistaken for a local edit.
    return { desk: { ...incoming, lookSig: lookSig({ ...lookOf(local), ...lookOf(incoming) }) } as Rec as T, localWon: false };
  }
  return { desk: incoming, localWon: false };
}

/** For the push-side merge: take the whole look group from whichever desk chose last. */
export function mergeLook(merged: Rec, local: Rec, remote: Rec | null): Rec {
  if (!remote) return merged;
  const winner = lookAtOf(local) >= lookAtOf(remote) ? local : remote;
  const out: Rec = { ...merged, ...lookOf(winner) };
  if (lookAtOf(winner)) out.lookAt = lookAtOf(winner);
  out.lookSig = lookSig(winner);
  return out;
}
