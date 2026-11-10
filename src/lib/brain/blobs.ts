import { isRemote } from "@/lib/host/mode";

const DB_NAME = "nuzehub-brain";
const LEGACY_DBS = ["dprdesk-brain", "inkdesk-brain"];
const DB_VERSION = 1;

export type StoredBlob = { id: string; mime: string; name: string; data: Blob };
export type StoredVector = { id: string; hash: string; values: number[] };

function openNamed(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs", { keyPath: "id" });
      if (!db.objectStoreNames.contains("vectors")) db.createObjectStore("vectors", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let legacyCopied = false;

async function copyLegacy(): Promise<void> {
  if (legacyCopied || typeof indexedDB.databases !== "function") return;
  legacyCopied = true;
  const known = await indexedDB.databases();
  const names = new Set(known.map((item) => item.name));
  if (names.has(DB_NAME)) return;
  for (const legacy of LEGACY_DBS) {
    if (!names.has(legacy)) continue;
    const from = await openNamed(legacy);
    const blobs = await readAll<StoredBlob>(from, "blobs");
    const vectors = await readAll<StoredVector>(from, "vectors");
    from.close();
    if (blobs.length === 0 && vectors.length === 0) continue;
    const into = await openNamed(DB_NAME);
    const tx = into.transaction(["blobs", "vectors"], "readwrite");
    for (const blob of blobs) tx.objectStore("blobs").put(blob);
    for (const vector of vectors) tx.objectStore("vectors").put(vector);
    await txDone(tx);
    into.close();
    return;
  }
}

function readAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(store)) {
      resolve([]);
      return;
    }
    const tx = db.transaction(store, "readonly");
    const request = tx.objectStore(store).getAll();
    request.onsuccess = () => resolve((request.result as T[]) ?? []);
    request.onerror = () => reject(request.error);
  });
}

function openDb(): Promise<IDBDatabase> {
  return copyLegacy().catch(() => undefined).then(() => openNamed(DB_NAME));
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function putBlob(blob: StoredBlob): Promise<void> {
  if (isRemote()) {
    const { saveHostBlob } = await import("@/lib/host/api");
    await saveHostBlob({ data: { id: blob.id, mime: blob.mime, name: blob.name, data: await toBase64(blob.data) } });
    return;
  }
  const db = await openDb();
  const tx = db.transaction("blobs", "readwrite");
  tx.objectStore("blobs").put(blob);
  await txDone(tx);
  db.close();
}

export async function getBlob(id: string): Promise<StoredBlob | null> {
  if (!isRemote()) {
    const local = await readLocalBlob(id);
    if (local) return local;
  }
  const { readHostBlob } = await import("@/lib/host/api");
  const row = await readHostBlob({ data: { id } });
  if (!row) return null;
  const bytes = Uint8Array.from(atob(row.data), (char) => char.charCodeAt(0));
  return { id, mime: row.mime, name: row.name, data: new Blob([bytes], { type: row.mime }) };
}

export async function deleteBlob(id: string): Promise<void> {
  if (!isRemote()) {
    const db = await openDb();
    const tx = db.transaction("blobs", "readwrite");
    tx.objectStore("blobs").delete(id);
    await txDone(tx);
    db.close();
  }
  try {
    const { removeHostBlob } = await import("@/lib/host/api");
    await removeHostBlob({ data: { id } });
  } catch (error) {
    if (isRemote()) throw error;
  }
}

export async function putVector(vector: StoredVector): Promise<void> {
  if (isRemote()) {
    const { writeHostVector } = await import("@/lib/host/api");
    await writeHostVector({ data: vector });
    return;
  }
  const db = await openDb();
  const tx = db.transaction("vectors", "readwrite");
  tx.objectStore("vectors").put(vector);
  await txDone(tx);
  db.close();
}

export async function getVector(id: string): Promise<StoredVector | null> {
  if (isRemote()) {
    const rows = await allVectors();
    return rows.find((item) => item.id === id) ?? null;
  }
  const db = await openDb();
  const tx = db.transaction("vectors", "readonly");
  const row = await new Promise<StoredVector | null>((resolve, reject) => {
    const request = tx.objectStore("vectors").get(id);
    request.onsuccess = () => resolve((request.result as StoredVector | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return row;
}

export async function allVectors(): Promise<StoredVector[]> {
  if (isRemote()) {
    const { readHostVectors } = await import("@/lib/host/api");
    const result = await readHostVectors();
    return result.vectors;
  }
  const db = await openDb();
  const tx = db.transaction("vectors", "readonly");
  const rows = await new Promise<StoredVector[]>((resolve, reject) => {
    const request = tx.objectStore("vectors").getAll();
    request.onsuccess = () => resolve((request.result as StoredVector[]) ?? []);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows;
}

export async function deleteVector(id: string): Promise<void> {
  if (isRemote()) {
    const { removeHostVector } = await import("@/lib/host/api");
    await removeHostVector({ data: { id } });
    return;
  }
  const db = await openDb();
  const tx = db.transaction("vectors", "readwrite");
  tx.objectStore("vectors").delete(id);
  await txDone(tx);
  db.close();
}

async function readLocalBlob(id: string): Promise<StoredBlob | null> {
  const db = await openDb();
  const tx = db.transaction("blobs", "readonly");
  const row = await new Promise<StoredBlob | null>((resolve, reject) => {
    const request = tx.objectStore("blobs").get(id);
    request.onsuccess = () => resolve((request.result as StoredBlob | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return row;
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
