import { pruneDeskNotices } from "@/lib/desk/notices";
import { mergeLook } from "@/lib/desk/look-sync";

export type InstanceSnapshot = {
  desk: Record<string, unknown>;
  brain: Record<string, unknown>;
};

export function stable(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export function mergeInstance(
  base: InstanceSnapshot | null,
  local: InstanceSnapshot,
  remote: { desk: object | null; brain: object | null },
): InstanceSnapshot {
  return {
    // Notices merge per key, so a stale tab could re-send cleared ones; the shared watermark prunes them.
    // The look group follows the newer explicit choice, not the per-key diff (1.2.6, F3).
    desk: pruneDeskNotices(mergeLook(mergeRecords(base?.desk ?? null, local.desk, asRecord(remote.desk)), local.desk, asRecord(remote.desk))),
    brain: mergeRecords(base?.brain ?? null, local.brain, asRecord(remote.brain)),
  };
}

function asRecord(value: object | null): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function mergeRecords(
  base: Record<string, unknown> | null,
  local: Record<string, unknown>,
  remote: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!remote) return local;
  const out: Record<string, unknown> = { ...remote };
  const keys = new Set([...Object.keys(base ?? {}), ...Object.keys(local), ...Object.keys(remote)]);
  for (const key of keys) {
    if (stable(base ? base[key] : undefined) !== stable(local[key])) out[key] = local[key];
  }
  return out;
}
