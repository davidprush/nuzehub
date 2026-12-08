// Copyright (c) 2026 David P. Rush <davidprush@gmail.com>
// SPDX-License-Identifier: MIT
// NuzeHub 1.2.6 (F3): the most recent explicit look choice wins over the host-synced desk.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LOOK,
  DEFAULT_LOOK_SIG,
  lookSig,
  mergeLook,
  resolveIncomingLook,
  stampLook,
  stampUntracked,
} from "./look-sync.ts";

type Desk = Record<string, unknown>;
const fresh = (): Desk => ({ ...DEFAULT_LOOK, lookAt: 0, lookSig: DEFAULT_LOOK_SIG, tasks: ["t1"] });
/** What the host would hold after a desk was saved (currentInstance carries lookAt and lookSig). */
const save = (desk: Desk): Desk => JSON.parse(JSON.stringify(desk));
/** The 1.2.6 applyInstance: setState(resolveIncomingLook(local, incoming).desk). */
const apply = (local: Desk, incoming: Desk): { desk: Desk; localWon: boolean } => {
  const r = resolveIncomingLook(local, incoming);
  return { desk: { ...local, ...r.desk }, localWon: r.localWon };
};

test("a local theme choice survives the 2 s heartbeat applying an older host copy", () => {
  const host = save({ ...fresh(), darkTheme: "hud", lookAt: 1_000, lookSig: lookSig({ ...DEFAULT_LOOK }) });
  let local: Desk = { ...host };
  local = { ...local, ...stampLook(local, { darkTheme: "slate" }, 5_000) };
  // Host rev moved (another field changed elsewhere) but its look is older than the local pick.
  const stale = { ...host, tasks: ["t1", "t2"] };
  const r = apply(local, stale);
  assert.equal(r.desk.darkTheme, "slate", "the newer local choice must win");
  assert.deepEqual(r.desk.tasks, ["t1", "t2"], "non-look fields still sync from the host");
  assert.equal(r.localWon, true, "the host is behind and must be sent the choice");
});

test("a newer choice made on another device is adopted", () => {
  const local: Desk = { ...fresh(), ...stampLook(fresh(), { darkTheme: "slate" }, 5_000) };
  const other = { ...fresh(), ...stampLook(fresh(), { darkTheme: "neon", appearance: "dark" }, 9_000) };
  const r = apply(local, save(other));
  assert.equal(r.desk.darkTheme, "neon");
  assert.equal(r.desk.lookAt, 9_000);
  assert.equal(r.localWon, false);
});

test("two devices converge on whichever choice came last, in either order", () => {
  const a: Desk = { ...fresh(), ...stampLook(fresh(), { lightTheme: "frost", appearance: "light" }, 2_000) };
  const b: Desk = { ...fresh(), ...stampLook(fresh(), { darkTheme: "graphite" }, 3_000) };
  const aGetsB = apply(a, save(b)).desk;
  const bGetsA = apply(b, save(a)).desk;
  assert.equal(lookSig(aGetsB), lookSig(b));
  assert.equal(lookSig(bGetsA), lookSig(b));
});

test("a look written to localStorage outside the setters (NuzeHub.app, a hand edit) counts as a choice", () => {
  const tracked: Desk = { ...fresh(), ...stampLook(fresh(), { darkTheme: "hud" }, 1_000) };
  const edited: Desk = { ...tracked, darkTheme: "github" }; // state.darkTheme rewritten, lookSig left behind
  const stamp = stampUntracked(edited, 7_000);
  assert.ok(stamp, "the edit is detected");
  const local = { ...edited, ...stamp };
  const host = save({ ...tracked, lookAt: 6_000 });
  const r = apply(local, host);
  assert.equal(r.desk.darkTheme, "github", "the edited theme is not reverted by the host copy");
  assert.equal(r.localWon, true);
  assert.equal(stampUntracked(r.desk, 8_000), null, "once stamped it is tracked");
});

test("an app blob on a fresh profile (only state.darkTheme) is a choice; an untouched default is not", () => {
  const blob: Desk = { ...fresh(), darkTheme: "slate" };
  delete blob.lookSig;
  assert.ok(stampUntracked(blob, 1_000));
  assert.equal(stampUntracked(fresh(), 1_000), null, "a fresh desk has made no choice, so the host look applies");
  const r = apply(fresh(), save({ ...fresh(), darkTheme: "midnight", lookAt: 500, lookSig: lookSig({ ...DEFAULT_LOOK, darkTheme: "midnight" }) }));
  assert.equal(r.desk.darkTheme, "midnight");
});

test("a host desk from 1.2.5 (no lookAt, no lookSig) still applies, and is then tracked", () => {
  const legacy: Desk = { ...DEFAULT_LOOK, darkTheme: "github-dim", tasks: [] };
  const r = apply(fresh(), legacy);
  assert.equal(r.desk.darkTheme, "github-dim");
  assert.equal(stampUntracked(r.desk, 2_000), null, "the applied legacy look is not mistaken for a local edit");
});

test("push-side merge takes the whole look group from the newer desk, even when the baseline matches local", () => {
  const local: Desk = { ...fresh(), ...stampLook(fresh(), { darkTheme: "slate", font: "mono" }, 5_000) };
  const remote: Desk = { ...fresh(), darkTheme: "hud", lookAt: 1_000, tasks: ["x"] };
  // mergeRecords keeps remote keys where base equals local: simulate that worst case.
  const perKey = { ...remote };
  const merged = mergeLook(perKey, local, remote);
  assert.equal(merged.darkTheme, "slate");
  assert.equal(merged.font, "mono");
  assert.equal(merged.lookAt, 5_000);
  assert.deepEqual(merged.tasks, ["x"]);
  const newerRemote = { ...remote, lookAt: 9_000, darkTheme: "neon" };
  assert.equal(mergeLook({ ...local }, local, newerRemote).darkTheme, "neon");
});

test("stamps stay monotonic when the clock steps back", () => {
  const d: Desk = { ...fresh(), lookAt: 10_000 };
  assert.equal(stampLook(d, { ink: "warm" }, 4_000).lookAt, 10_001);
});
