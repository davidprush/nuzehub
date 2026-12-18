/**
 * Modular Plan Stage B12: a manual download through the YouTube port. The host calls this after its access checks.
 * Order: read the link, read the port's status, stop with a clear message while the fetchers cool down, else run the
 * port's one "grab" action. It touches nothing but the port (no brain, no Automate, no scheduler, no schedules).
 *
 * MIT, David P. Rush <davidprush@gmail.com>
 */
import { cooldownMessage, downloadAction, downloadCooldown, downloadedMessage, parseDownloadRef, type DownloadResult } from "./manual-download.ts";
import type { YouTubePort } from "./port.ts";

export async function downloadThroughPort(port: YouTubePort, input: unknown): Promise<DownloadResult> {
  const ref = parseDownloadRef(input);
  if (!ref.ok) return { ok: false, cooling: false, kind: null, message: ref.message, snapshot: null };
  const snapshot = await port.loadSnapshot();
  const cool = downloadCooldown(snapshot.status);
  if (cool.cooling) return { ok: false, cooling: true, kind: ref.kind, message: cooldownMessage(cool, ref.kind), snapshot };
  const first = input && typeof input === "object" ? (input as { first?: unknown }).first : undefined;
  const res = await port.runAction(downloadAction(ref, first));
  return { ok: res.ok, cooling: false, kind: ref.kind, message: downloadedMessage(ref.kind, res.ok, res.message), snapshot: res.snapshot };
}
