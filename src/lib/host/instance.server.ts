import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { cpus, freemem, hostname, networkInterfaces, totalmem } from "node:os";
import { joinAddress, lanHostOk } from "@/lib/host/join";
import { stable } from "@/lib/host/revision";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getCookie, getRequest, getRequestHeader, getRequestHost, getRequestProtocol, setCookie } from "@tanstack/react-start/server";
import type { BrainNote, BrainPrefs, BrainTurn } from "@/lib/brain/types";
import type { ChatTurn, FocusSession, Idea } from "@/lib/desk/types";
import { hasSeat, rememberSeat, type RemoteSeat } from "@/lib/host/slot";
import { classifyPeer, describeTrustList, flattenInterfaces, keyRequiredMessage, loadTrustList, normalizeIp, trustedAccessLines, type PeerKind, type TrustList } from "@/lib/host/trusted";
import type { MachineProfile } from "@/lib/desk/model-advice";
import { kcCopyLegacy, kcDelete, kcGet, kcSet, keychainOn, keychainState, type CopyReport, type KeychainState } from "@/lib/host/keychain.server";
import { loadVault, nodeBinary, saveIdeas, saveVault, vaultDir, vaultMode, type VaultScan } from "@/lib/host/vault.server";
import type { VaultNotice } from "@/lib/host/vault-access";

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
  /** Fingerprint of the Markdown vault when NUZEHUB_VAULT is set; a change bumps rev so stale tabs get a conflict. */
  vaultPrint?: string;
};

type LegacyStore = Partial<Omit<Store, "marketKeys" | "aiKeys">> & { marketKeys?: unknown; aiKeys?: unknown; remote?: { id?: string; seen?: number } | null };

/**
 * `remote`: the browser is not on the host computer, so the desk lives only on the server and model calls go
 * through it. `trusted`: a device in NUZEHUB_TRUSTED_IPS. It opens without the key and has host powers
 * (API keys, show / rotate the key), but it stays a remote browser so nothing is stored on it.
 */
export type AccessView = { open: boolean; remote: boolean; busy: boolean; key: string | null; trusted?: boolean };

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
    vaultPrint: typeof (parsed as { vaultPrint?: unknown }).vaultPrint === "string" ? (parsed as { vaultPrint: string }).vaultPrint : undefined,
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

/** Keychain (NUZEHUB_KEYCHAIN=1 on macOS) wins over keys left in instance.json. */
function keyFor(id: string, stored: Record<string, string>): string {
  return (keychainOn() ? kcGet(id) : null) || stored[id] || "";
}

function saveKey(id: string, value: string, stored: Record<string, string>): Record<string, string> {
  const next = { ...stored };
  if (keychainOn()) {
    if (value) kcSet(id, value);
    else kcDelete(id);
    delete next[id];
  } else if (value) next[id] = value;
  else delete next[id];
  return next;
}

/** Which market sources have a key saved. Keys themselves never leave the server. */
export function marketKeyStatus(): Record<string, boolean> {
  assertOpen();
  const store = load();
  return Object.fromEntries(MARKET_KEY_IDS.map((id) => [id, Boolean(keyFor(id, store.marketKeys))]));
}

/** Save or clear (empty string) one market-source key. */
export function setMarketKey(id: string, key: string): Record<string, boolean> {
  assertOpen();
  if (!MARKET_KEY_IDS.includes(id)) throw new Error("Unknown market source");
  if (!peerLocal()) throw new Error(HOST_ONLY_KEYS);
  const value = key.trim();
  if (value && !MARKET_KEY_RE.test(value)) throw new Error("That does not look like an API key (letters, digits, . _ - only)");
  const store = load();
  store.marketKeys = saveKey(id, value, store.marketKeys);
  persist();
  return marketKeyStatus();
}

/** For server-side market fetches only. */
export function marketKeys(): Record<string, string> {
  const stored = load().marketKeys;
  return Object.fromEntries(MARKET_KEY_IDS.map((id) => [id, keyFor(id, stored)]).filter(([, v]) => v));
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
  return Object.fromEntries(AI_KEY_IDS.map((id) => [id, Boolean(keyFor(id, store.aiKeys))]));
}

/** Save or clear (empty string) one cloud provider key. Only from the host machine. */
export function setAiKey(id: string, key: string): Record<string, boolean> {
  assertOpen();
  if (!AI_KEY_IDS.includes(id)) throw new Error("Unknown model provider");
  if (!peerLocal()) throw new Error(HOST_ONLY_KEYS);
  const value = key.trim();
  if (value && !AI_KEY_RE.test(value)) throw new Error("That does not look like an API key (8-256 letters, digits, . _ : - only)");
  const store = load();
  store.aiKeys = saveKey(id, value, store.aiKeys);
  persist();
  return aiKeyStatus();
}

/** For server-side cloud model calls only. */
export function aiKeys(): Record<string, string> {
  const stored = load().aiKeys;
  return Object.fromEntries(AI_KEY_IDS.map((id) => [id, keyFor(id, stored)]).filter(([, v]) => v));
}

export type KeychainStatus = KeychainState;

const ALL_KEY_IDS = (): string[] => [...MARKET_KEY_IDS, ...AI_KEY_IDS];

/** D2: which Keychain service is active (names and sources only). With NUZEHUB_KEYCHAIN off this never runs security. */
export function keychainStatus(): KeychainStatus {
  assertOpen();
  const store = load();
  return keychainState(ALL_KEY_IDS(), { ...store.marketKeys, ...store.aiKeys });
}

/** D2: the explicit copy from "second-brain" to "nuzehub". Only on request, host powers only, never deletes. */
export function copyLegacyKeychain(): CopyReport & { status: KeychainStatus } {
  assertOpen();
  if (!peerLocal()) throw new Error(HOST_ONLY_KEYS);
  if (!keychainOn()) throw new Error("The Keychain is off (NUZEHUB_KEYCHAIN is not 1).");
  const report = kcCopyLegacy(ALL_KEY_IDS());
  return { ...report, status: keychainStatus() };
}

/** The brain and desk as NuzeHub sees them: notes and Ideas come from the Markdown vault when NUZEHUB_VAULT is set. */
function currentView(store: Store): { brain: HostBrain | null; desk: HostDesk | null } {
  const dir = vaultDir();
  if (!dir) {
    lastVaultNotice = null;
    return { brain: store.brain, desk: store.desk };
  }
  const mode = vaultMode(Object.keys(aiKeys()).length > 0);
  let scan: VaultScan = loadVault(dir, mode);
  // One-time move when the vault is first switched on: notes and Ideas still held in instance.json are written
  // to the vault only if their id is not there yet (notes already imported with `brain migrate-nuzehub` are
  // skipped, never duplicated), then cleared from instance.json. A copy of the file is kept first.
  const legacyNotes = Array.isArray(store.brain?.notes) ? store.brain.notes : [];
  const legacyIdeas = Array.isArray(store.desk?.ideas) ? (store.desk.ideas as Idea[]) : [];
  if (legacyNotes.length || legacyIdeas.length) {
    backupBeforeVault();
    const known = (id: unknown) => typeof id === "string" && (scan.files.has(id) || scan.hidden.has(id) || scan.ideaFiles.has(id) || scan.hiddenIdeas.has(id));
    const freshNotes = legacyNotes.filter((note) => note && typeof note.id === "string" && !known(note.id));
    if (freshNotes.length) saveVault(dir, [...scan.notes, ...freshNotes], mode);
    const freshIdeas = legacyIdeas.filter((idea) => idea && typeof idea.id === "string" && !known(idea.id));
    if (freshIdeas.length) saveIdeas(dir, [...scan.ideas, ...freshIdeas], mode);
    if (freshNotes.length || freshIdeas.length) {
      console.log(`[nuzehub] moved ${freshNotes.length} note(s) and ${freshIdeas.length} idea(s) from data/instance.json into the notes folder`);
      scan = loadVault(dir, mode);
    }
    if (store.brain) store.brain = { ...store.brain, notes: [] };
    if (store.desk) store.desk = { ...store.desk, ideas: [] };
    persist();
  }
  if (store.vaultPrint !== scan.print) {
    store.vaultPrint = scan.print;
    store.rev = (store.rev || 0) + 1;
    persist();
  }
  const brain = !store.brain && scan.notes.length === 0 ? null : { ...(store.brain ?? ({ chat: [] } as unknown as HostBrain)), notes: scan.notes };
  const desk = store.desk ? { ...store.desk, ideas: scan.ideas } : null;
  lastVaultNotice = scan.skipped.length ? { vault: dir, node: nodeBinary(), skipped: scan.skipped } : null;
  return { brain, desk };
}

/** What the last read of the notes folder had to skip (macOS refused to list it); null when nothing was skipped. Read by the desk's notice strip. */
let lastVaultNotice: VaultNotice | null = null;
export function vaultNotice(): VaultNotice | null {
  assertOpen();
  return lastVaultNotice;
}

/** Before notes or Ideas are first cleared from instance.json for the vault: keep data/instance.pre-vault.json (mode 600, once). */
function backupBeforeVault(): void {
  const copy = path.join(DIR, "instance.pre-vault.json");
  try {
    if (existsSync(copy) || !existsSync(FILE)) return;
    writeFileSync(copy, readFileSync(FILE), { mode: 0o600 });
  } catch {
    /* best effort */
  }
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

const HOST_ONLY_KEYS = "API keys can only be changed on the computer that hosts NuzeHub or a trusted device (NUZEHUB_TRUSTED_IPS).";
const HOST_ONLY = "the computer hosting NuzeHub or a trusted device (NUZEHUB_TRUSTED_IPS)";

type TrustState = { list: TrustList; asked: Set<string>; announced: boolean };

/** One list per server run (shared across dev module reloads). Change NUZEHUB_TRUSTED_IPS, then restart. */
function trustState(): TrustState {
  const slot = globalThis as typeof globalThis & { __nuzehubTrust?: TrustState };
  if (!slot.__nuzehubTrust) {
    slot.__nuzehubTrust = { list: loadTrustList(), asked: new Set(), announced: false };
  }
  const state = slot.__nuzehubTrust;
  if (!state.announced) {
    state.announced = true;
    if (!process.env.VERCEL && !(globalThis as { __nuzehubTrustBanner?: boolean }).__nuzehubTrustBanner) {
      console.log([...trustedBlock(state.list), "", describeTrustList(state.list), ""].join("\n"));
    }
  }
  return state;
}

/**
 * 1.3.3: the socket address of the connection, never a header. Only the raw Node socket address from the request runtime is used
 * (`event.req.runtime.node.req.socket.remoteAddress`; present under `npm run serve`, vite preview). h3 getRequestIP() is NOT used:
 * the Nitro vercel runtime defines req.ip from the X-Forwarded-For header, so a client could claim any address through it.
 * An IPv4-mapped IPv6 address (::ffff:192.0.2.1) is turned back into plain IPv4 by classifyPeer and normalizeIp.
 * X-Forwarded-For, Forwarded and X-Real-IP are not read here. No socket address means no trust from the address.
 */
function socketPeerIp(): string | undefined {
  try {
    const req = getRequest() as unknown as { runtime?: { node?: { req?: { socket?: { remoteAddress?: unknown } } } } };
    const raw = req.runtime?.node?.req?.socket?.remoteAddress;
    return typeof raw === "string" && raw ? raw : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Who is on the other end of this request, from the SOCKET address only (h3 getRequestIP without
 * xForwardedFor). X-Forwarded-For / Forwarded / X-Real-IP are never used to grant trust.
 * "host": loopback, the computer running NuzeHub. "trusted": a NUZEHUB_TRUSTED_IPS device. null: needs the key.
 */
function peerKind(): PeerKind {
  return classifyPeer({
    socketIp: socketPeerIp(),
    header: (name) => getRequestHeader(name),
    host: getRequestHost(),
    vercel: Boolean(process.env.VERCEL),
    list: trustState().list,
  });
}

/**
 * 1.3.4: what the YouTube action guard needs, from the socket only. `requestIp` is the raw socket address (never a header);
 * `trustedPeer` is true only for a NUZEHUB_TRUSTED_IPS device (classifyPeer needs a socket address for that).
 */
export function actionPeer(): { requestIp: string | undefined; trustedPeer: boolean } {
  return { requestIp: socketPeerIp(), trustedPeer: peerKind() === "trusted" };
}

/** Host powers: the host computer itself or a trusted device. */
function peerLocal(): boolean {
  return peerKind() !== null;
}

/** Print once per address per server run which device was asked for the key. No secrets. */
function noteKeyRequired(): void {
  if (process.env.VERCEL) return;
  const ip = normalizeIp(socketPeerIp()) || "unknown address";
  const state = trustState();
  if (state.asked.has(ip)) return;
  state.asked.add(ip);
  console.log(keyRequiredMessage(ip));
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

/** "Trusted devices (no key needed)" links and instructions for the terminal. No secrets. */
function trustedBlock(list: TrustList): string[] {
  let addresses: ReturnType<typeof flattenInterfaces> = [];
  try {
    addresses = flattenInterfaces(networkInterfaces());
  } catch {
    /* restricted hosts */
  }
  return trustedAccessLines({ list, addresses, hostname: hostname(), port: Number(process.env.PORT) || 8080 });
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
  lines.push("", ...trustedBlock(trustState().list), "");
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
  const kind = peerKind();
  if (kind === "host") return { open: true, remote: false, busy: false, key: store.key };
  if (kind === "trusted") return { open: true, remote: true, trusted: true, busy: false, key: null };
  const now = Date.now();
  const cookie = sessionCookie();
  const seat = cookie ? store.seats.find((item) => item.id === cookie) : undefined;
  if (seat && now - seat.seen < OWNER_MS && cookie) {
    if (now - seat.seen > 30_000) remember(store, cookie, now);
    return { open: true, remote: true, busy: false, key: null };
  }
  noteKeyRequired();
  return { open: false, remote: true, busy: false, key: null };
}

export function assertOpen(): void {
  const status = accessStatus();
  if (status.open) return;
  throw new Error("This remote session needs the API key.");
}

export function unlock(key: string): AccessView & { error?: string } {
  const store = load();
  const kind = peerKind();
  if (kind === "host") return { open: true, remote: false, busy: false, key: store.key };
  if (kind === "trusted") return { open: true, remote: true, trusted: true, busy: false, key: null };
  noteKeyRequired();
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
  if (peerKind() === "host") return;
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
  if (!peerLocal()) throw new Error(`Only ${HOST_ONLY} can change the key.`);
  const store = load();
  store.key = randomBytes(18).toString("base64url");
  store.seats = [];
  persist();
  logRemote(store.key, store.lanHost);
  return store.key;
}

export type RemoteCard = { key: string; lanHost: string; hosts: string[]; port: number };

export function remoteCard(): RemoteCard {
  if (!peerLocal()) throw new Error(`Only ${HOST_ONLY} can show the key.`);
  const store = load();
  return { key: store.key, lanHost: store.lanHost, hosts: lanIpv4(), port: Number(process.env.PORT) || 8080 };
}

export function setLanHost(value: string): { lanHost: string } {
  if (!peerLocal()) throw new Error(`Only ${HOST_ONLY} can set the network address.`);
  const next = value.trim().slice(0, 200);
  if (!lanHostOk(next)) throw new Error("Use a host like 192.168.x.y, macbook.local, or http://192.168.x.y:8080.");
  const store = load();
  store.lanHost = next;
  persist();
  logRemote(store.key, store.lanHost);
  return { lanHost: next };
}

export function readState(): { desk: object | null; brain: object | null; rev: number } {
  assertOpen();
  const store = load();
  const { desk, brain } = currentView(store);
  return { desk, brain, rev: store.rev || 0 };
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
  const shown = currentView(store);
  let nextDesk = shown.desk;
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
  const shownBrain = shown.brain;
  const nextBrain = brain ? (brain as HostBrain) : shownBrain;
  if (stable(shown.desk) === stable(nextDesk) && stable(shownBrain) === stable(nextBrain)) {
    return { ok: true, rev: store.rev || 0 };
  }
  if (typeof baseRev === "number" && baseRev !== (store.rev || 0)) {
    return { ok: false, conflict: true, rev: store.rev || 0, desk: shown.desk, brain: shownBrain };
  }
  const dir = vaultDir();
  if (dir) {
    const mode = vaultMode(Object.keys(aiKeys()).length > 0);
    if (nextBrain) {
      saveVault(dir, Array.isArray(nextBrain.notes) ? nextBrain.notes : [], mode);
      store.brain = { ...nextBrain, notes: [] };
    }
    if (nextDesk) {
      if (Array.isArray(nextDesk.ideas)) saveIdeas(dir, nextDesk.ideas as Idea[], mode);
      store.desk = { ...nextDesk, ideas: [] };
    } else store.desk = nextDesk;
    store.vaultPrint = loadVault(dir, mode).print;
  } else {
    store.desk = nextDesk;
    store.brain = nextBrain;
  }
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
