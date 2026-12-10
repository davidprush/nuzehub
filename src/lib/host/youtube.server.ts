/** Server-side Transcripts data: vault / `brain youtube` reads, loopback-or-trusted-device + CSRF actions. */
import { mkdtempSync, writeFileSync, rmSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getRequest } from "@tanstack/react-start/server";
import { argvFor, grabOverrides, type YoutubeAction } from "@/lib/youtube/actions";
import { brainYoutube } from "@/lib/youtube/cli";
import { assertYoutubeAction, assertYoutubeRead, type ActionContext } from "@/lib/youtube/guards";
import { emptySnapshot, loadFixtureSnapshot, loadNotesFromVault, snapshotFromNotes, type Snapshot } from "@/lib/youtube/snapshot";
import type { SavedSearch, SettingRow, TranscriptItem } from "@/lib/youtube/types";
import { actionPeer, assertOpen, accessStatus } from "@/lib/host/instance.server";
import { vaultDir } from "@/lib/host/vault.server";

const SEARCH_FILE = path.join(process.cwd(), "data", "youtube-searches.json");

function sameOrigin(): boolean {
  const request = getRequest();
  if (!request) return true;
  const site = request.headers.get("sec-fetch-site");
  if (!site || site === "same-origin" || site === "none") return true;
  return false;
}

export function actionContext(): ActionContext {
  try {
    assertOpen();
  } catch {
    return { open: false, sameOrigin: sameOrigin(), ...actionPeer() };
  }
  // Host / trusted / unlocked remote all count as an open session; actions need the host itself or a trusted device (socket address only).
  const status = accessStatus();
  return { open: status.open, sameOrigin: sameOrigin(), ...actionPeer() };
}

function fixtureDir(): string | null {
  const dir = process.env.NUZEHUB_YOUTUBE_FIXTURES;
  return dir && dir.trim() ? dir.trim() : null;
}

function asItems(value: unknown): TranscriptItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row) => row && typeof row === "object" && "video_id" in (row as object)) as TranscriptItem[];
}

function asSettings(value: unknown): SettingRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row) => row && typeof row === "object" && "key" in (row as object)) as SettingRow[];
}

async function fromCli(): Promise<Snapshot | null> {
  const [status, list, videos, settings, doctor] = await Promise.all([
    brainYoutube(["status", "--json"], { timeoutMs: 15_000 }),
    brainYoutube(["list", "--json"], { timeoutMs: 15_000 }),
    brainYoutube(["videos", "--json", "--limit", "200"], { timeoutMs: 15_000 }),
    brainYoutube(["settings", "--json"], { timeoutMs: 15_000 }),
    brainYoutube(["doctor", "--json"], { timeoutMs: 15_000 }),
  ]);
  if (!status.ok && status.code === 127) return null;
  const vault = vaultDir();
  const notes = vault ? loadNotesFromVault(vault) : [];
  const byId = new Map(notes.map((item) => [item.video_id, item]));
  const listed = asItems((videos.json as { videos?: unknown; items?: unknown } | undefined)?.videos ?? (videos.json as { items?: unknown } | undefined)?.items);
  for (const row of listed) {
    if (!byId.has(row.video_id)) byId.set(row.video_id, row);
  }
  const items = [...byId.values()];
  const listJson = (list.json || {}) as { channels?: Snapshot["channels"]; playlists?: Snapshot["playlists"] };
  // 1.2.16: Second Brain sends last_run as an object (a runs-table row); snapshotFromNotes normalizes the whole status.
  const statusJson = (status.json && typeof status.json === "object" && !Array.isArray(status.json) ? status.json : {}) as Snapshot["status"];
  const settingsRows = asSettings((settings.json as { settings?: unknown } | undefined)?.settings ?? settings.json);
  return snapshotFromNotes(items, {
    status: { ...statusJson, oauth_connected: Boolean((doctor.json as { oauth_connected?: boolean } | undefined)?.oauth_connected ?? statusJson.oauth_connected) },
    playlists: listJson.playlists,
    settings: settingsRows.length ? settingsRows : undefined,
  });
}

export async function loadYoutubeSnapshot(): Promise<Snapshot> {
  assertYoutubeRead(actionContext());
  const fixtures = fixtureDir();
  if (fixtures) return loadFixtureSnapshot(fixtures);
  try {
    const fromBrain = await fromCli();
    if (fromBrain) return fromBrain;
  } catch {
    /* fall through to vault */
  }
  const vault = vaultDir();
  if (vault) {
    const items = loadNotesFromVault(vault);
    if (items.length) return snapshotFromNotes(items);
    return emptySnapshot("Second Brain is connected, but there are no YouTube transcript notes yet.");
  }
  return emptySnapshot("Second Brain 1.4.0 was not found. Set NUZEHUB_BRAIN to the `brain` binary, or NUZEHUB_VAULT to the vault.");
}

export async function loadYoutubeTranscript(id: string): Promise<TranscriptItem | null> {
  assertYoutubeRead(actionContext());
  const snap = await loadYoutubeSnapshot();
  const found = snap.items.find((item) => item.item_id === id || item.video_id === id);
  if (found?.segments.length) return found;
  if (fixtureDir()) return found ?? null;
  const result = await brainYoutube(["transcript", id, "--json"], { timeoutMs: 20_000 });
  if (result.json && typeof result.json === "object") return result.json as TranscriptItem;
  if (found) return found;
  const vault = vaultDir();
  if (vault) {
    for (const item of loadNotesFromVault(vault)) {
      if (item.item_id === id || item.video_id === id) return item;
    }
  }
  return null;
}

function writeTempUpload(name: string, data: Buffer): string {
  const dir = mkdtempSync(path.join(tmpdir(), "nuzehub-yte-"));
  const safe = path.basename(name).replace(/[^A-Za-z0-9._-]+/g, "_") || "upload.bin";
  if (/^\d{4}-\d{2}-\d{2}/.test(safe)) {
    throw new Error("File names must not start with a date.");
  }
  const full = path.join(dir, safe);
  writeFileSync(full, data, { mode: 0o600 });
  return full;
}

async function getSetting(key: string): Promise<string> {
  const result = await brainYoutube(["get", key], { timeoutMs: 10_000 });
  return (result.stdout || "").trim();
}

export async function runYoutubeAction(
  action: YoutubeAction | (YoutubeAction & { fileName?: string; fileBase64?: string }),
): Promise<{ ok: boolean; message: string; snapshot: Snapshot }> {
  assertYoutubeAction(actionContext());
  const fixtures = fixtureDir();
  if (fixtures) {
    // Offline / screenshot mode: do not spawn the real CLI; return the fixture snapshot plus a status line.
    return { ok: true, message: `Fixture mode: ${action.type} recorded (no network).`, snapshot: loadFixtureSnapshot(fixtures) };
  }
  let temp: string | undefined;
  try {
    let current = action;
    if (("fileBase64" in action && action.fileBase64 && (action.type === "import-takeout" || action.type === "import-opml" || action.type === "import-list"))) {
      temp = writeTempUpload(action.fileName || "upload.bin", Buffer.from(action.fileBase64, "base64"));
      current = { ...action, file: temp } as YoutubeAction;
    }
    const overrides = action.type === "grab" ? grabOverrides(action) : [];
    const previous: { key: string; value: string }[] = [];
    for (const row of overrides) {
      previous.push({ key: row.key, value: await getSetting(row.key) });
      await brainYoutube(["set", row.key, row.value], { timeoutMs: 10_000 });
    }
    try {
      const batches = argvFor(current);
      let lastMessage = "";
      let ok = true;
      for (const argv of batches) {
        const result = await brainYoutube(argv, { timeoutMs: 180_000 });
        lastMessage = (result.stdout || result.stderr || "").trim() || (result.ok ? "Done." : "That command did not succeed.");
        if (!result.ok) ok = false;
      }
      return { ok, message: lastMessage, snapshot: (await fromCli()) ?? (await loadYoutubeSnapshot()) };
    } finally {
      for (const row of previous) {
        if (row.value) await brainYoutube(["set", row.key, row.value], { timeoutMs: 10_000 });
      }
    }
  } finally {
    if (temp) {
      try {
        rmSync(path.dirname(temp), { recursive: true, force: true });
      } catch {
        /* already gone */
      }
    }
  }
}

export function loadSavedSearches(): SavedSearch[] {
  assertYoutubeRead(actionContext());
  try {
    if (!existsSync(SEARCH_FILE)) return [];
    const raw = JSON.parse(readFileSync(SEARCH_FILE, "utf8"));
    return Array.isArray(raw) ? (raw as SavedSearch[]) : [];
  } catch {
    return [];
  }
}

export function saveSavedSearches(searches: SavedSearch[]): SavedSearch[] {
  assertYoutubeAction(actionContext());
  mkdirSync(path.dirname(SEARCH_FILE), { recursive: true });
  writeFileSync(SEARCH_FILE, JSON.stringify(searches, null, 2), { mode: 0o600 });
  return searches;
}

