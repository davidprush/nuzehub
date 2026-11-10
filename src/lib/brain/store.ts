import { deleteBlob, deleteVector, putBlob } from "@/lib/brain/blobs";
import { migrateDeskStorage } from "@/lib/brand";
import { contentHash, noteTitle } from "@/lib/brain/links";
import { DEFAULT_BRAIN_PREFS, type BrainNote, type BrainPrefs, type BrainTurn, type ParaFolder, type SourceKind } from "@/lib/brain/types";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type CaptureInput = {
  title?: string;
  body: string;
  para?: ParaFolder;
  tags?: string[];
  sourceKind?: SourceKind;
  sourceTag?: string;
  url?: string;
  blob?: Blob;
  mime?: string;
  filename?: string;
};

type BrainState = {
  notes: BrainNote[];
  prefs: BrainPrefs;
  chat: BrainTurn[];
  pendingNoteId: string | null;
  capture: (input: CaptureInput) => Promise<string>;
  updateNote: (id: string, patch: Partial<BrainNote>) => void;
  removeNote: (id: string) => void;
  addImported: (notes: CaptureInput[]) => Promise<string[]>;
  setPrefs: (patch: Partial<BrainPrefs>) => void;
  setChat: (chat: BrainTurn[]) => void;
  setPendingNoteId: (id: string | null) => void;
};

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function blankNote(input: CaptureInput, attachmentId: string | null): BrainNote {
  const now = new Date().toISOString();
  const body = input.body.trim();
  return {
    id: uid(),
    title: (input.title || noteTitle(body)).trim() || "Untitled",
    body,
    para: input.para ?? "inbox",
    tags: input.tags ?? [],
    sourceKind: input.sourceKind ?? "text",
    sourceTag: input.sourceTag?.trim() || "quick",
    url: input.url?.trim() ?? "",
    attachmentId,
    attachmentMime: input.mime ?? "",
    createdAt: now,
    updatedAt: now,
    summary: "",
    takeaway: "",
    actions: [],
    embeddedHash: "",
  };
}

migrateDeskStorage();

export const useBrain = create<BrainState>()(
  persist(
    (set, get) => ({
      notes: [],
      prefs: DEFAULT_BRAIN_PREFS,
      chat: [],
      pendingNoteId: null,
      capture: async (input) => {
        const id = uid();
        let attachmentId: string | null = null;
        if (input.blob) {
          attachmentId = id;
          await putBlob({ id, mime: input.mime || input.blob.type || "application/octet-stream", name: input.filename || "capture", data: input.blob });
        }
        const note = { ...blankNote(input, attachmentId), id };
        set({ notes: [note, ...get().notes], pendingNoteId: id });
        return id;
      },
      updateNote: (id, patch) =>
        set({
          notes: get().notes.map((note) => {
            if (note.id !== id) return note;
            const next = { ...note, ...patch, updatedAt: new Date().toISOString() };
            if (patch.title !== undefined || patch.body !== undefined) {
              const hash = contentHash(`${next.title}\n${next.body}`);
              if (hash !== note.embeddedHash) next.embeddedHash = "";
            }
            return next;
          }),
        }),
      removeNote: (id) => {
        const note = get().notes.find((item) => item.id === id);
        if (note?.attachmentId) void deleteBlob(note.attachmentId);
        void deleteVector(id);
        set({ notes: get().notes.filter((item) => item.id !== id), pendingNoteId: get().pendingNoteId === id ? null : get().pendingNoteId });
      },
      addImported: async (items) => {
        const notes = items.filter((item) => item.body.trim()).map((item) => blankNote(item, null));
        set({ notes: [...notes, ...get().notes] });
        return notes.map((note) => note.id);
      },
      setPrefs: (patch) => set({ prefs: { ...get().prefs, ...patch } }),
      setChat: (chat) => set({ chat: chat.slice(-40) }),
      setPendingNoteId: (pendingNoteId) => set({ pendingNoteId }),
    }),
    {
      name: "nuzehub-brain",
      skipHydration: true,
      version: 1,
      partialize: (state) => ({ notes: state.notes, prefs: state.prefs, chat: state.chat }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<Pick<BrainState, "notes" | "prefs" | "chat">>;
        return {
          ...current,
          notes: Array.isArray(saved.notes) ? saved.notes : [],
          chat: Array.isArray(saved.chat) ? saved.chat : [],
          prefs: { ...DEFAULT_BRAIN_PREFS, ...(saved.prefs ?? {}) },
        };
      },
    },
  ),
);
