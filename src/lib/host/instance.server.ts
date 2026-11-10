import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { cpus, freemem, networkInterfaces, totalmem } from "node:os";
import { joinAddress, lanHostOk } from "@/lib/host/join";
import { stable } from "@/lib/host/revision";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getCookie, getRequestHeader, getRequestHost, getRequestIP, getRequestProtocol, setCookie } from "@tanstack/react-start/server";
import type { BrainNote, BrainPrefs, BrainTurn } from "@/lib/brain/types";
import type { ChatTurn, FocusSession } from "@/lib/desk/types";
import { hasSeat, isLoopback, rememberSeat, type RemoteSeat } from "@/lib/host/slot";
import type { MachineProfile } from "@/lib/desk/model-advice";

const COOKIE = "nuzehub_remote";
const LEGACY_COOKIES = ["dprdesk_remote", "inkdesk_remote"];
const OWNER_MS = 12 * 60 * 60 * 1000;
const DIR = path.join(process.cwd(), "data");
const FILE = path.join(DIR, "instance.json");
const BLOB_DIR = path.join(DIR, "blobs");

export type HostDesk = Record<string, unknown> & {
  briefChat?: ChatTurn[];
  focus?: FocusSession | null;
};

export type HostBrain = {
  notes: BrainNote[];
  prefs: BrainPrefs;
  chat: BrainTurn[];
};

type Store = {
  key: string;
  seats: RemoteSeat[];
  rev: number;
  desk: HostDesk | null;
  brain: HostBrain | null;
  vectors: { id: string; hash: string; values: number[] }[];
  lanHost: string;
  /** API keys for key-based market sources. Server-only: never part of readState or any response. */
  marketKeys: Record<string, string>;
  /** API keys for the optional cloud model providers (Grok, ChatGPT, Claude). Server-only, same rules as marketKeys. */
  aiKeys: Record<string, string>;
};

type LegacyStore = Partial<Omit<Store, "marketKeys" | "aiKeys">> & { marketKeys?: unknown; aiKeys?: unknown; remote?: { id?: string; seen?: number } | null };

export type AccessView = { open: boolean; remote: boolean; busy: boolean; key: string | null };

let cache: Store | null = null;
let fails = 0;
let lockedUntil = 0;

function fresh(): Store {
  return { key: randomBytes(18).toString("base64url"), seats: [], rev: 0, desk: null, brain: null, vectors: [], lanHost: "", marketKeys: {}, aiKeys: {} };
}

function load(): Store {
  if (cache) return cache;
  try {
    if (existsSync(FILE)) {
      const parsed = JSON.parse(readFileSync(FILE, "utf8")) as LegacyStore;
      if (parsed && typeof parsed.key === "string") {
        cache = normalize(parsed);
        return cache;
      }
    }
  } catch {
    /* start a new store */
  }
  cache = fresh();
  persist();
  return cache;
}

function normalize(parsed: LegacyStore): Store {
  const legacy =
    parsed.remote && typeof parsed.remote.id === "string"
      ? [{ id: parsed.remote.id, seen: typeof parsed.remote.seen === "number" ? parsed.remote.seen : 0 }]
      : [];
  const seats = Array.isArray(parsed.seats)
    ? parsed.seats.filter((seat) => seat && typeof seat.id === "string" && typeof seat.seen === "number")
    : legacy;
  return {
    key: parsed.key || fresh().key,
    seats,
    rev: typeof parsed.rev === "number" ? parsed.rev : 0,
    desk: parsed.desk ?? null,
    brain: parsed.brain ?? null,
    vectors: Array.isArray(parsed.vectors) ? parsed.vectors : [],
    lanHost: typeof parsed.lanHost === "string" ? parsed.lanHost : "",
    marketKeys: cleanMarketKeys(parsed.marketKeys),
    aiKeys: cleanAiKeys(parsed.aiKeys),
  };
}

// Hazard source keys (Xweather client id + secret) share this host-only store.
const MARKET_KEY_IDS = ["alphavantage", "finnhub", "twelvedata", "polygon", "xweather_id", "xweather_secret"];
const MARKET_KEY_RE = /^[A-Za-z0-9._-]{4,128}$/;

function cleanMarketKeys(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const id of MARKET_KEY_IDS) {
    const value = (raw as Record<string, unknown>)[id];
    if (typeof value === "string" && MARKET_KEY_RE.test(value)) out[id] = value;
  }
  return out;
}

/** Which market sources have a key saved. Keys themselves never leave the server. */
export function marketKeyStatus(): Record<string, boolean> {
  assertOpen();
  const store = load();
  return Object.fromEntries(MARKET_KEY_IDS.map((id) => [id, Boolean(store.marketKeys[id])]));
}

/** Save or clear (empty string) one market-source key. */
export function setMarketKey(id: string, key: string): Record<string, boolean> {
  assertOpen();
  if (!MARKET_KEY_IDS.includes(id)) throw new Error("Unknown market source");
  if (!peerLocal()) throw new Error("API keys can only be changed on the computer that hosts NuzeHub.");
  const value = key.trim();
  if (value && !MARKET_KEY_RE.test(value)) throw new Error("That does not look like an API key (letters, digits, . _ - only)");
  const store = load();
  const next = { ...store.marketKeys };
  if (value) next[id] = value;
  else delete next[id];
  store.marketKeys = next;
  persist();
  return marketKeyStatus();
}

/** For server-side market fetches only. */
export function marketKeys(): Record<string, string> {
  return { ...load().marketKeys };
}

const AI_KEY_IDS = ["grok", "openai", "anthropic"];
const AI_KEY_RE = /^[A-Za-z0-9._:-]{8,256}$/;

function cleanAiKeys(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const id of AI_KEY_IDS) {
    const value = (raw as Record<string, unknown>)[id];
    if (typeof value === "string" && AI_KEY_RE.test(value)) out[id] = value;
  }
  return out;
}

/** Which cloud model providers have a key saved. Keys themselves never leave the server. */
export function aiKeyStatus(): Record<string, boolean> {
  assertOpen();
  const store = load();
  return Object.fromEntries(AI_KEY_IDS.map((id) => [id, Boolean(store.aiKeys[id])]));
}

/** Save or clear (empty string) one cloud provider key. Only from the host machine. */
export function setAiKey(id: string, key: string): Record<string, boolean> {
  assertOpen();
  if (!AI_KEY_IDS.includes(id)) throw new Error("Unknown model provider");
  if (!peerLocal()) throw new Error("API keys can only be changed on the computer that hosts NuzeHub.");
  const value = key.trim();
  if (value && !AI_KEY_RE.test(value)) throw new Error("That does not look like an API key (8-256 letters, digits, . _ : - only)");
  const store = load();
  const next = { ...store.aiKeys };
  if (value) next[id] = value;
  else delete next[id];
  store.aiKeys = next;
  persist();
  return aiKeyStatus();
}

/** For server-side cloud model calls only. */
export function aiKeys(): Record<string, string> {
  return { ...load().aiKeys };
}

function persist(): void {
  if (!cache) return;
  try {
    mkdirSync(DIR, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(cache));
    renameSync(tmp, FILE);
  } catch {
    /* memory holds the single instance when the disk is read-only */
  }
}

function peerLocal(): boolean {
  const ip = getRequestIP();
  if (isLoopback(ip)) return true;
  if (ip || process.env.VERCEL) return false;
  if (getRequestHeader("x-forwarded-for") || getRequestHeader("forwarded")) return false;
  const host = getRequestHost().split(":")[0];
  return isLoopback(host);
}

function keysMatch(given: string, expected: string): boolean {
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: getRequestProtocol() === "https",
    maxAge: 60 * 60 * 12,
  };
}

function sessionCookie(): string | undefined {
  const current = getCookie(COOKIE);
  if (current) return current;
  for (const name of LEGACY_COOKIES) {
    const legacy = getCookie(name);
    if (legacy) return legacy;
  }
  return undefined;
}

function lanIpv4(): string[] {
  const hosts: string[] = [];
  try {
    for (const list of Object.values(networkInterfaces())) {
      for (const net of list ?? []) {
        const family = net.family as string | number;
        if (net.internal) continue;
        if (family === "IPv4" || family === 4) hosts.push(net.address);
      }
    }
  } catch {
    /* restricted hosts */
  }
  return hosts;
}

function logRemote(key: string, lanHost: string) {
  if (process.env.VERCEL) return;
  const port = Number(process.env.PORT) || 8080;
  const lines = ["", "NuzeHub", `Remote API key: ${key}`, "Local network address with key:"];
  for (const host of lanIpv4().length ? lanIpv4() : ["127.0.0.1"]) {
    lines.push(joinAddress(host, key, port) ?? `http://${host}:${port}/?key=${encodeURIComponent(key)}`);
  }
  if (lanHost.trim()) {
    const custom = joinAddress(lanHost, key, port);
    if (custom) lines.push(`Custom: ${custom}`);
  }
  lines.push("");
  console.log(lines.join("\n"));
}

function remember(store: Store, id: string, now: number) {
  store.seats = rememberSeat(store.seats, now, id, OWNER_MS);
  persist();
  setCookie(COOKIE, id, cookieOptions());
  for (const name of LEGACY_COOKIES) {
    if (getCookie(name)) setCookie(name, "", { ...cookieOptions(), maxAge: 0 });
  }
}

export function accessStatus(): AccessView {
  const store = load();
  if (peerLocal()) return { open: true, remote: false, busy: false, key: store.key };
  const now = Date.now();
  const cookie = sessionCookie();
  const seat = cookie ? store.seats.find((item) => item.id === cookie) : undefined;
  if (seat && now - seat.seen < OWNER_MS && cookie) {
    if (now - seat.seen > 30_000) remember(store, cookie, now);
    return { open: true, remote: true, busy: false, key: null };
  }
  return { open: false, remote: true, busy: false, key: null };
}

export function assertOpen(): void {
  const status = accessStatus();
  if (status.open) return;
  throw new Error("This remote session needs the API key.");
}

export function unlock(key: string): AccessView & { error?: string } {
  const store = load();
  if (peerLocal()) return { open: true, remote: false, busy: false, key: store.key };
  const now = Date.now();
  if (now < lockedUntil) return { open: false, remote: true, busy: false, key: null, error: "Too many attempts. Wait a minute and try again." };
  if (!keysMatch(key.trim(), store.key)) {
    fails += 1;
    if (fails >= 8) {
      lockedUntil = now + 60_000;
      fails = 0;
    }
    return { open: false, remote: true, busy: false, key: null, error: "That key does not match." };
  }
  fails = 0;
  const cookie = sessionCookie();
  const id = cookie && hasSeat(store.seats, now, cookie, OWNER_MS) ? cookie : randomBytes(24).toString("hex");
  remember(store, id, now);
  return { open: true, remote: true, busy: false, key: null };
}

export function releaseRemote(): void {
  if (peerLocal()) return;
  const store = load();
  const cookie = sessionCookie();
  if (cookie) {
    store.seats = store.seats.filter((seat) => seat.id !== cookie);
    persist();
  }
  setCookie(COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  for (const name of LEGACY_COOKIES) setCookie(name, "", { ...cookieOptions(), maxAge: 0 });
}

export function rotateKey(): string {
  if (!peerLocal()) throw new Error("Only the computer hosting NuzeHub can change the key.");
  const store = load();
  store.key = randomBytes(18).toString("base64url");
  store.seats = [];
  persist();
  logRemote(store.key, store.lanHost);
  return store.key;
}

export type RemoteCard = { key: string; lanHost: string; hosts: string[]; port: number };

export function remoteCard(): RemoteCard {
  if (!peerLocal()) throw new Error("Only the computer hosting NuzeHub can show the key.");
  const store = load();
  return { key: store.key, lanHost: store.lanHost, hosts: lanIpv4(), port: Number(process.env.PORT) || 8080 };
}

export function setLanHost(value: string): { lanHost: string } {
  if (!peerLocal()) throw new Error("Only the computer hosting NuzeHub can set the network address.");
  const next = value.trim().slice(0, 200);
  if (!lanHostOk(next)) throw new Error("Use a host like 192.168.1.20, macbook.local, or http://192.168.1.20:8080.");
  const store = load();
  store.lanHost = next;
  persist();
  logRemote(store.key, store.lanHost);
  return { lanHost: next };
}

export function readState(): { desk: object | null; brain: object | null; rev: number } {
  assertOpen();
  const store = load();
  return { desk: store.desk, brain: store.brain, rev: store.rev || 0 };
}

function hostedModelUrl(desk: HostDesk | null): string {
  const prefs = desk && typeof desk.prefs === "object" && desk.prefs ? (desk.prefs as Record<string, unknown>) : {};
  const value = typeof prefs.llmBaseUrl === "string" ? prefs.llmBaseUrl.trim() : "";
  if (!value) return "http://127.0.0.1:11434/v1";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "http://127.0.0.1:11434/v1";
  } catch {
    return "http://127.0.0.1:11434/v1";
  }
  return value;
}

export type WriteResult =
  | { ok: true; rev: number }
  | { ok: false; conflict: true; rev: number; desk: object | null; brain: object | null };

export function writeState(desk: object | null, brain: object | null, baseRev?: number): WriteResult {
  assertOpen();
  const store = load();
  if (JSON.stringify({ desk, brain }).length > 8_000_000) throw new Error("That desk is too large to store.");
  let nextDesk = store.desk;
  if (desk) {
    let next = desk as HostDesk;
    if (!peerLocal()) {
      next = {
        ...next,
        prefs: {
          ...(typeof next.prefs === "object" && next.prefs ? (next.prefs as Record<string, unknown>) : {}),
          llmBaseUrl: hostedModelUrl(store.desk),
        },
      };
    }
    nextDesk = next;
  }
  const nextBrain = brain ? (brain as HostBrain) : store.brain;
  if (stable(store.desk) === stable(nextDesk) && stable(store.brain) === stable(nextBrain)) {
    return { ok: true, rev: store.rev || 0 };
  }
  if (typeof baseRev === "number" && baseRev !== (store.rev || 0)) {
    return { ok: false, conflict: true, rev: store.rev || 0, desk: store.desk, brain: store.brain };
  }
  store.desk = nextDesk;
  store.brain = nextBrain;
  store.rev = (store.rev || 0) + 1;
  persist();
  return { ok: true, rev: store.rev };
}

export function readVectors(): Store["vectors"] {
  assertOpen();
  return load().vectors;
}

export function writeVector(vector: { id: string; hash: string; values: number[] }): void {
  assertOpen();
  const store = load();
  store.vectors = [vector, ...store.vectors.filter((item) => item.id !== vector.id)].slice(0, 400);
  persist();
}

export function removeVector(id: string): void {
  assertOpen();
  const store = load();
  store.vectors = store.vectors.filter((item) => item.id !== id);
  persist();
}

function blobPath(id: string): string {
  if (!/^[\w.-]{1,80}$/.test(id)) throw new Error("Unsupported attachment.");
  return path.join(BLOB_DIR, id);
}

export function writeBlob(id: string, mime: string, name: string, data: Buffer): void {
  assertOpen();
  if (data.length > 6_000_000) throw new Error("That attachment is too large.");
  mkdirSync(BLOB_DIR, { recursive: true });
  const file = blobPath(id);
  writeFileSync(file, data);
  writeFileSync(`${file}.meta.json`, JSON.stringify({ mime, name }));
}

export function readBlob(id: string): { mime: string; name: string; data: string } | null {
  assertOpen();
  const file = blobPath(id);
  if (!existsSync(file)) return null;
  const meta = existsSync(`${file}.meta.json`)
    ? (JSON.parse(readFileSync(`${file}.meta.json`, "utf8")) as { mime?: string; name?: string })
    : {};
  return {
    mime: meta.mime || "application/octet-stream",
    name: meta.name || "attachment",
    data: readFileSync(file).toString("base64"),
  };
}

export function removeBlob(id: string): void {
  assertOpen();
  const file = blobPath(id);
  rmSync(file, { force: true });
  rmSync(`${file}.meta.json`, { force: true });
}

export async function machineProfile(): Promise<MachineProfile> {
  assertOpen();
  const cpuList = cpus();
  const cpuModel = cpuList[0]?.model?.trim() ?? "";
  const apple = /apple/i.test(cpuModel);
  const gpu = process.env.VERCEL ? null : await nvidiaGpu();
  return {
    totalBytes: totalmem(),
    freeBytes: freemem(),
    cpuCount: cpuList.length,
    cpuModel,
    gpu: apple ? "Apple Silicon" : gpu?.name ?? null,
    gpuBytes: apple ? null : gpu?.bytes ?? null,
    apple,
    measured: !process.env.VERCEL,
  };
}

function nvidiaGpu(): Promise<{ name: string; bytes: number } | null> {
  return new Promise((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 1500 },
      (error, stdout) => {
        if (error || !stdout?.trim()) {
          resolve(null);
          return;
        }
        const [name, mem] = stdout
          .trim()
          .split("\n")[0]!
          .split(",")
          .map((part) => part.trim());
        const mb = Number(mem);
        if (!name || !Number.isFinite(mb)) {
          resolve(null);
          return;
        }
        resolve({ name, bytes: mb * 1024 * 1024 });
      },
    );
  });
}

export function modelTarget(): { baseUrl: string; model: string; embedModel: string } {
  assertOpen();
  const desk = load().desk;
  const prefs = desk && typeof desk.prefs === "object" && desk.prefs ? (desk.prefs as Record<string, unknown>) : {};
  const brain = load().brain;
  return {
    baseUrl: hostedModelUrl(desk),
    model: typeof prefs.llmModel === "string" ? prefs.llmModel : "",
    embedModel: brain?.prefs?.embedModel || "nomic-embed-text",
  };
}
