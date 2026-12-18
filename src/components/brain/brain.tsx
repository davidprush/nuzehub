import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronDown, ChevronUp, FileCode, FileDown, FileText, FileType, Mail, ScanSearch, Sparkles, Tags, Trash2, UnfoldVertical } from "lucide-react";
import { KeptText, Markdown, markdownToHtml } from "@/components/desk/markdown";
import { Button, Chip, IconButton, Panel, TextInput } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { allVectors, getBlob, putVector } from "@/lib/brain/blobs";
import { embedText } from "@/lib/brain/embed";
import { downloadFile, makePdf, notesToMarkdown, notesToText, toEml } from "@/lib/brain/files";
import { asStrings, readJson } from "@/lib/brain/json";
import { backlinks, contentHash, findNoteByTitle, linkedNotes, outgoingTitles } from "@/lib/brain/links";
import { COMPOSE } from "@/lib/brain/prompts";
import { detectedMachine, MODEL_PICKS, pickForRam } from "@/lib/brain/recommend";
import { cosine, fuzzySearch } from "@/lib/brain/search";
import { EMPTY_FILTER, filterActive, filterLibrary, tagsIn, type LibraryFilter } from "@/lib/brain/library-filter";
import { AUTO_SAVED_TAG } from "@/lib/desk/article-save";
import { useBrain } from "@/lib/brain/store";
import { FOLDERS, type BrainNote, type ComposeKind, type ParaFolder, type RamGb } from "@/lib/brain/types";
import { askTask, systemFor } from "@/lib/desk/ai";
import { useDesk } from "@/lib/desk/store";
import { VaultNotice } from "@/components/desk/vault-notice";
import { xProfileUrl } from "@/lib/desk/x";

type Pane = "library" | "search" | "compose" | "chat" | "model";

// Library search and filters last for the browser session (module state survives page switches;
// the open / closed state of the section is kept in sessionStorage).
let sessionFilter: LibraryFilter = EMPTY_FILTER;
const FILTERS_OPEN_KEY = "nuzehub-brain-filters-open";
function filtersOpenAtStart(): boolean {
  try {
    return typeof sessionStorage !== "undefined" && sessionStorage.getItem(FILTERS_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function Brain() {
  const notes = useBrain((s) => s.notes);
  const prefs = useBrain((s) => s.prefs);
  const chat = useBrain((s) => s.chat);
  const pendingNoteId = useBrain((s) => s.pendingNoteId);
  const updateNote = useBrain((s) => s.updateNote);
  const removeNote = useBrain((s) => s.removeNote);
  const capture = useBrain((s) => s.capture);
  const setPrefs = useBrain((s) => s.setPrefs);
  const setChat = useBrain((s) => s.setChat);
  const setPendingNoteId = useBrain((s) => s.setPendingNoteId);
  const desk = useDesk((s) => s.prefs);
  const xAccount = useDesk((s) => s.xAccount);

  const [pane, setPane] = useState<Pane>("library");
  const [folder, setFolder] = useState<ParaFolder>("inbox");
  // openId: the note expanded in the Library list (one at a time). selectedId: the last note opened, used by Compose.
  const [openId, setOpenId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scrollTo, setScrollTo] = useState<string | null>(null);
  const [filter, setFilterState] = useState<LibraryFilter>(sessionFilter);
  const [filtersOpen, setFiltersOpenState] = useState(filtersOpenAtStart);
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const [progressive, setProgressive] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [indexStatus, setIndexStatus] = useState<{ text: string; bad: boolean } | null>(null);

  function setFilter(next: LibraryFilter) {
    sessionFilter = next;
    setFilterState(next);
  }

  function setFiltersOpen(next: boolean) {
    setFiltersOpenState(next);
    try {
      sessionStorage.setItem(FILTERS_OPEN_KEY, next ? "1" : "0");
    } catch {
      /* private mode: state lasts for this page only */
    }
  }

  /** Expand a note in place (from a link, Search, or a new capture) and bring its row into view. */
  function focusNote(id: string) {
    const next = notes.find((item) => item.id === id);
    if (next) setFolder(next.para);
    setOpenId(id);
    setSelectedId(id);
    setScrollTo(id);
  }

  function toggleNote(id: string) {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    setSelectedId(id);
    setScrollTo(id);
  }

  useEffect(() => {
    if (!scrollTo || pane !== "library") return;
    const frame = window.requestAnimationFrame(() => {
      rowRefs.current[scrollTo]?.scrollIntoView({ block: "start", behavior: "smooth" });
      setScrollTo(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollTo, pane, openId, folder]);

  useEffect(() => {
    if (!pendingNoteId) return;
    setOpenId(pendingNoteId);
    setSelectedId(pendingNoteId);
    setScrollTo(pendingNoteId);
    setPane("library");
    const item = notes.find((note) => note.id === pendingNoteId);
    if (item) {
      setFolder(item.para);
      if (prefs.autoTag) void suggestTags(item);
      if (prefs.autoEmbed) void indexNote(item).then((message) => {
        if (message) setError(message);
      });
    }
    setPendingNoteId(null);
  }, [pendingNoteId]);

  const note = notes.find((item) => item.id === openId) ?? null;
  const selected = notes.find((item) => item.id === (openId ?? selectedId)) ?? null;
  const visible = notes.filter((item) => item.para === folder);
  const hits = useMemo(() => filterLibrary(notes, folder, filter), [notes, folder, filter]);
  // A note opened from a link or Search stays reachable even when the filters would hide it.
  const shown = note && !hits.some((hit) => hit.note.id === note.id) ? [{ note, score: null, why: "outside the filters", pinned: true }, ...hits] : hits;
  const modelName = prefs.modelOverride.trim() || desk.llmModel;

  async function suggestTags(target: BrainNote) {
    setBusy("tags");
    setError(null);
    const result = await askTask(desk, "brainTags", `Give ${prefs.tagCount} tags.\n\n${target.title}\n\n${target.body.slice(0, 4000)}`, {
      model: modelName,
    });
    setBusy("");
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const tags = asStrings(readJson(result.text)?.tags, 5);
    if (!tags.length) {
      setError("The model did not return tags.");
      return;
    }
    updateNote(target.id, { tags });
  }

  async function distill(target: BrainNote) {
    setBusy("distill");
    setError(null);
    const links = prefs.includeLinks ? linkedNotes(notes, target) : [];
    const result = await askTask(
      desk,
      "brainDistill",
      [`# ${target.title}`, target.body.slice(0, 5000), links.map((item) => `\nLinked [${item.title}]\n${item.body.slice(0, 800)}`).join("\n")].join("\n"),
      { model: modelName },
    );
    setBusy("");
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const json = readJson(result.text);
    if (!json || typeof json.summary !== "string") {
      setError("The model did not return a summary.");
      return;
    }
    updateNote(target.id, {
      summary: json.summary,
      takeaway: typeof json.takeaway === "string" ? json.takeaway : "",
      actions: asStrings(json.actions, 8),
    });
    setProgressive(true);
  }

  async function indexNote(target: BrainNote) {
    const hash = contentHash(`${target.title}\n${target.body}`);
    try {
      const result = await embedText(desk.llmBaseUrl, prefs.embedModel, `${target.title}\n${target.body}`);
      if (!result.ok) return result.error;
      await putVector({ id: target.id, hash, values: result.values });
      updateNote(target.id, { embeddedHash: hash });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "Could not save that vector.";
    }
  }

  const counted = Object.fromEntries(FOLDERS.map((item) => [item.id, notes.filter((note) => note.para === item.id).length])) as Record<ParaFolder, number>;

  return (
    <div className="grid gap-4">
      <VaultNotice />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">Second brain</p>
          <h1 className="text-2xl font-semibold tracking-tight">Notes stay on this Mac</h1>
          {xAccount ? (
            <p className="mt-1 text-sm text-muted">
              Linked as{" "}
              <a href={xProfileUrl(xAccount.handle)} target="_blank" rel="noreferrer">
                @{xAccount.handle}
              </a>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["library", "Library"],
              ["search", "Search"],
              ["compose", "Compose"],
              ["chat", "Ask notes"],
              ["model", "Model"],
            ] as [Pane, string][]
          ).map(([id, label]) => (
            <Chip key={id} active={pane === id} onClick={() => setPane(id)}>
              {label}
            </Chip>
          ))}
        </div>
      </div>
      {error ? <p className="text-sm text-down">{error}</p> : null}
      {pane === "library" ? (
        <div className="grid min-w-0 items-start gap-4 @min-[48rem]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
          <nav className="grid min-w-0 content-start gap-1" aria-label="PARA">
            {FOLDERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setFolder(item.id);
                  if (filter.allFolders) setFilter({ ...filter, allFolders: false });
                }}
                className={`hud-row !px-2 !py-1.5 text-sm ${folder === item.id && !filter.allFolders ? "hud-row--on text-fg" : "text-muted"}`}
                aria-pressed={folder === item.id && !filter.allFolders}
              >
                <span className="flex items-center justify-between gap-2">
                  {item.label}
                  <span className="font-mono text-[11px] tabular-nums">{counted[item.id]}</span>
                </span>
                <span className="block text-xs">{item.hint}</span>
              </button>
            ))}
          </nav>
          <div className="grid min-w-0 content-start gap-2">
            <LibraryFilters
              notes={filter.allFolders ? notes : visible}
              filter={filter}
              open={filtersOpen}
              count={hits.length}
              folderLabel={FOLDERS.find((item) => item.id === folder)?.label ?? folder}
              onOpenChange={setFiltersOpen}
              onChange={setFilter}
            />
            <FolderExport notes={visible} folder={folder} />
            {visible.length === 0 && !filter.allFolders ? <p className="text-sm text-muted">Nothing in {folder} yet. Press C to capture.</p> : null}
            {shown.length === 0 && (visible.length > 0 || filter.allFolders) ? <p className="text-sm text-muted">No notes match these filters.</p> : null}
            {shown.length > 0 && !note ? <p className="text-xs text-muted">Select a note to open it in place; select it again to close it. Link notes with [[Title]].</p> : null}
            <ul className="grid min-w-0 gap-1" data-library-list>
              {shown.map((hit) => {
                const item = hit.note;
                const open = item.id === openId;
                const auto = item.tags.includes(AUTO_SAVED_TAG);
                return (
                  <li
                    key={item.id}
                    ref={(el) => {
                      rowRefs.current[item.id] = el;
                    }}
                    className="grid min-w-0 scroll-mt-4 gap-1"
                    data-note-row={item.id}
                    data-open={open ? "true" : "false"}
                  >
                    <button
                      type="button"
                      onClick={() => toggleNote(item.id)}
                      className={`hud-row flex min-w-0 items-center justify-between gap-2 overflow-hidden !px-2 !py-1 ${open ? "hud-row--on" : ""}`}
                      aria-expanded={open}
                    >
                      <span className="min-w-0">
                        <span className="block max-w-full truncate text-sm font-medium leading-5">{item.title || "Untitled"}</span>
                        <span className="block max-w-full truncate text-xs leading-4 text-muted">
                          {new Date(item.createdAt).toLocaleDateString()}
                          {filter.allFolders || "pinned" in hit ? ` · ${FOLDERS.find((f) => f.id === item.para)?.label ?? item.para}` : ""}
                          {hit.score !== null ? ` · Score ${hit.score.toFixed(1)}` : ""}
                          {auto ? " · auto-saved" : ""}
                          {hit.why ? ` · ${hit.why}` : ""}
                        </span>
                      </span>
                      {open ? <ChevronUp className="size-4 shrink-0 text-muted" /> : <ChevronDown className="size-4 shrink-0 text-muted" />}
                    </button>
                    {open && note ? (
                      <div className="min-w-0 overflow-hidden rounded-md border border-line p-3" data-note-editor>
                        <NoteEditor
                          note={note}
                          notes={notes}
                          progressive={progressive}
                          busy={busy}
                          onProgressive={setProgressive}
                          onChange={(patch) => updateNote(note.id, patch)}
                          onOpen={(id) => focusNote(id)}
                          onCreateLink={(title) =>
                            void capture({ title, body: title, para: note.para, sourceKind: "text", sourceTag: "link" })
                          }
                          onTags={() => void suggestTags(note)}
                          onDistill={() => void distill(note)}
                          onIndex={() =>
                            void indexNote(note).then((message) => {
                              setError(message);
                            })
                          }
                          onDelete={() => {
                            removeNote(note.id);
                            setOpenId(null);
                            setSelectedId(null);
                          }}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}
      {pane === "search" ? (
        <SearchPane
          notes={notes}
          includeArchives={prefs.includeArchives}
          onOpen={(item) => {
            setPane("library");
            focusNote(item.id);
          }}
          onSemantic={async (query) => {
            const embedded = await embedText(desk.llmBaseUrl, prefs.embedModel, query);
            if (!embedded.ok) return { error: embedded.error, hits: [] as { note: BrainNote; score: number }[] };
            const vectors = await allVectors();
            const hits = vectors
              .map((vector) => {
                const item = notes.find((note) => note.id === vector.id);
                if (!item || (!prefs.includeArchives && item.para === "archives")) return null;
                return { note: item, score: cosine(embedded.values, vector.values) };
              })
              .filter((hit): hit is { note: BrainNote; score: number } => Boolean(hit && hit.score > 0.2))
              .sort((a, b) => b.score - a.score)
              .slice(0, prefs.maxContextNotes);
            return { error: null, hits };
          }}
        />
      ) : null}
      {pane === "compose" ? (
        <ComposePane
          note={selected}
          notes={notes}
          includeLinks={prefs.includeLinks}
          busy={busy === "compose"}
          onWrite={async (kind, goal) => {
            const base = selected ? [selected, ...(prefs.includeLinks ? linkedNotes(notes, selected) : [])] : [];
            if (!base.length) return { error: "Open a note in the library first." };
            const template = COMPOSE.find((item) => item.id === kind) ?? COMPOSE[0]!;
            setBusy("compose");
            setError(null);
            const result = await askTask(
              desk,
              "brainCompose",
              [`Format: ${template.instruction}`, `Goal: ${goal || "Use the notes as they are."}`, ...base.map((item) => `\n[${item.title}]\n${item.body.slice(0, 2500)}`)].join("\n"),
              { model: modelName },
            );
            setBusy("");
            if (!result.ok) return { error: result.error };
            return { draft: result.text };
          }}
        />
      ) : null}
      {pane === "chat" ? (
        <ChatPane
          notes={notes}
          chat={chat}
          system={systemFor(desk, "brainAsk")}
          onChat={setChat}
          onAsk={async (question, context) => askTask(desk, "brainAsk", `Notes:\n${context}\n\nQuestion: ${question}`, { model: modelName })}
          onRetrieve={async (question) => {
            const fuzzy = fuzzySearch(notes, question, prefs.includeArchives).slice(0, prefs.maxContextNotes);
            const embedded = await embedText(desk.llmBaseUrl, prefs.embedModel, question);
            if (!embedded.ok) return { text: fuzzy.map((hit) => excerpt(hit.note)).join("\n\n"), titles: fuzzy.map((hit) => hit.note.title), notice: embedded.error };
            const vectors = await allVectors();
            const semantic = vectors
              .map((vector) => {
                const item = notes.find((note) => note.id === vector.id);
                if (!item || (!prefs.includeArchives && item.para === "archives")) return null;
                return { note: item, score: cosine(embedded.values, vector.values) };
              })
              .filter((hit): hit is { note: BrainNote; score: number } => Boolean(hit))
              .sort((a, b) => b.score - a.score)
              .slice(0, prefs.maxContextNotes);
            const chosen = semantic.length ? semantic.map((hit) => hit.note) : fuzzy.map((hit) => hit.note);
            return { text: chosen.map(excerpt).join("\n\n"), titles: chosen.map((item) => item.title), notice: null };
          }}
        />
      ) : null}
      {pane === "model" ? <ModelPane prefs={prefs} modelName={modelName} endpoint={desk.llmBaseUrl} onChange={setPrefs} status={indexStatus?.text ?? null} statusBad={indexStatus?.bad ?? false} onIndex={async () => {
        setBusy("index");
        setError(null);
        setIndexStatus(null);
        try {
          let built = 0;
          let skipped = 0;
          for (const item of notes) {
            const hash = contentHash(`${item.title}\n${item.body}`);
            if (item.embeddedHash === hash) {
              skipped += 1;
              continue;
            }
            const message = await indexNote(item);
            if (message) {
              setError(message);
              setIndexStatus({ text: message, bad: true });
              return;
            }
            built += 1;
          }
          const text =
            notes.length === 0
              ? "There are no notes to index yet. Capture one first."
              : built === 0
                ? `Already current. ${skipped} note${skipped === 1 ? "" : "s"} left unchanged.`
                : `Indexed ${built} note${built === 1 ? "" : "s"}${skipped ? `. ${skipped} already current.` : "."}`;
          setIndexStatus({ text, bad: false });
        } catch (failure) {
          const message = failure instanceof Error ? failure.message : "The index stopped.";
          setError(message);
          setIndexStatus({ text: message, bad: true });
        } finally {
          setBusy("");
        }
      }} indexing={busy === "index"} /> : null}
    </div>
  );
}

function excerpt(note: BrainNote): string {
  return `[${note.title}]\n${note.body.slice(0, 900)}`;
}

function folderDocument(notes: BrainNote[]): string {
  return notes.map((note) => `# ${note.title}\n\n${note.body.trim()}`).join("\n\n");
}

function LibraryFilters({
  notes,
  filter,
  open,
  count,
  folderLabel,
  onOpenChange,
  onChange,
}: {
  notes: BrainNote[];
  filter: LibraryFilter;
  open: boolean;
  count: number;
  folderLabel: string;
  onOpenChange: (open: boolean) => void;
  onChange: (filter: LibraryFilter) => void;
}) {
  const active = filterActive(filter);
  const tags = tagsIn(notes, 30);
  const scope = filter.allFolders ? "all folders" : folderLabel;
  const patch = (next: Partial<LibraryFilter>) => onChange({ ...filter, ...next });
  return (
    <Panel
      title="Search and filters"
      kicker={active ? `${count} ${count === 1 ? "note" : "notes"} in ${scope}` : undefined}
      action={
        <div className="flex items-center gap-1">
          {active ? (
            <Button tone="quiet" onClick={() => onChange(EMPTY_FILTER)}>
              Clear
            </Button>
          ) : null}
          <IconButton label={open ? "Hide search and filters" : "Show search and filters"} onClick={() => onOpenChange(!open)}>
            {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </IconButton>
        </div>
      }
    >
      {open ? (
        <div className="grid gap-3" data-library-filters>
          <TextInput value={filter.query} onChange={(event) => patch({ query: event.target.value })} placeholder="Search titles, notes, and tags" aria-label="Search notes" />
          <div className="flex flex-wrap gap-2">
            <Chip kind="checkbox" active={filter.allFolders} onClick={() => patch({ allFolders: !filter.allFolders })}>
              All folders
            </Chip>
            <Chip kind="checkbox" active={filter.autoOnly} onClick={() => patch({ autoOnly: !filter.autoOnly })}>
              Auto-saved only
            </Chip>
          </div>
          {tags.length ? (
            <div className="grid gap-1">
              <p className="text-xs text-muted">Topics and tags (any of)</p>
              <div className="flex flex-wrap gap-2">
                {tags.map(({ tag, count: used }) => (
                  <Chip
                    kind="checkbox"
                    key={tag}
                    active={filter.tags.includes(tag)}
                    onClick={() => patch({ tags: filter.tags.includes(tag) ? filter.tags.filter((item) => item !== tag) : [...filter.tags, tag] })}
                  >
                    {tag} <span className="font-mono text-[11px] tabular-nums text-muted">{used}</span>
                  </Chip>
                ))}
              </div>
            </div>
          ) : null}
          <div className="grid gap-2 @min-[40rem]:grid-cols-3">
            <label className="grid gap-1 text-xs text-muted">
              Created from
              <TextInput type="date" value={filter.from} onChange={(event) => patch({ from: event.target.value })} />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Created to
              <TextInput type="date" value={filter.to} onChange={(event) => patch({ to: event.target.value })} />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Score at least (notes with a score)
              <TextInput
                type="number"
                min={0}
                step={0.5}
                value={filter.minScore ?? ""}
                placeholder="any"
                onChange={(event) => patch({ minScore: event.target.value === "" ? null : Math.max(0, Number(event.target.value) || 0) })}
              />
            </label>
          </div>
          <p className="text-xs text-muted">
            {count} {count === 1 ? "note" : "notes"} in {scope}. Scores come from auto-saved articles (the News score when saved). The Search tab above keeps semantic search.
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted">{active ? `Filters are on: ${count} ${count === 1 ? "note" : "notes"} shown.` : "Search, tag, date and score filters for this list."}</p>
      )}
    </Panel>
  );
}

function FolderExport({ notes, folder }: { notes: BrainNote[]; folder: ParaFolder }) {
  const stamp = folder;
  const body = folderDocument(notes);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <IconButton label="Download Markdown" disabled={!notes.length} onClick={() => downloadFile(`${stamp}.md`, "text/markdown", notesToMarkdown(notes))}>
        <FileText className="size-4" />
      </IconButton>
      <IconButton label="Download Text" disabled={!notes.length} onClick={() => downloadFile(`${stamp}.txt`, "text/plain;charset=utf-8", notesToText(notes))}>
        <FileType className="size-4" />
      </IconButton>
      <IconButton label="Download HTML" disabled={!notes.length} onClick={() => downloadFile(`${stamp}.html`, "text/html", markdownToHtml(body))}>
        <FileCode className="size-4" />
      </IconButton>
      <IconButton label="Download PDF" disabled={!notes.length} onClick={() => downloadFile(`${stamp}.pdf`, "application/pdf", makePdf(folder, body))}>
        <FileDown className="size-4" />
      </IconButton>
    </div>
  );
}

function NoteEditor({
  note,
  notes,
  progressive,
  busy,
  onProgressive,
  onChange,
  onOpen,
  onCreateLink,
  onTags,
  onDistill,
  onIndex,
  onDelete,
}: {
  note: BrainNote;
  notes: BrainNote[];
  progressive: boolean;
  busy: string;
  onProgressive: (value: boolean) => void;
  onChange: (patch: Partial<BrainNote>) => void;
  onOpen: (id: string) => void;
  onCreateLink: (title: string) => void;
  onTags: () => void;
  onDistill: () => void;
  onIndex: () => void;
  onDelete: () => void;
}) {
  const incoming = backlinks(notes, note);
  const outgoing = outgoingTitles(note.body);
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <select
          value={note.para}
          onChange={(event) => onChange({ para: event.target.value as ParaFolder })}
          className="hud-input hud-input--select mr-1"
        >
          {FOLDERS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <IconButton label={busy === "tags" ? "Tagging" : "Suggest tags"} disabled={busy === "tags"} onClick={onTags}>
          <Tags className="size-4" />
        </IconButton>
        <IconButton label={busy === "distill" ? "Distilling" : "Distill"} disabled={busy === "distill"} onClick={onDistill}>
          <Sparkles className="size-4" />
        </IconButton>
        <IconButton label={progressive ? "Editor" : "Progressive summary"} onClick={() => onProgressive(!progressive)}>
          <UnfoldVertical className="size-4" />
        </IconButton>
        <IconButton label={note.embeddedHash ? "Re-index" : "Index"} onClick={onIndex}>
          <ScanSearch className="size-4" />
        </IconButton>
        <IconButton label="Download Markdown" onClick={() => downloadFile(`${note.title.slice(0, 40)}.md`, "text/markdown", notesToMarkdown([note]))}>
          <FileText className="size-4" />
        </IconButton>
        <IconButton label="Download PDF" onClick={() => downloadFile(`${note.title.slice(0, 40)}.pdf`, "application/pdf", makePdf(note.title, note.body))}>
          <FileDown className="size-4" />
        </IconButton>
        <IconButton label="Download email" onClick={() => downloadFile(`${note.title.slice(0, 40)}.eml`, "message/rfc822", toEml(note))}>
          <Mail className="size-4" />
        </IconButton>
        <IconButton label="Download for Notion" onClick={() => downloadFile(`${note.title.slice(0, 40)}.notion.md`, "text/markdown", notesToMarkdown([note]))}>
          <BookOpen className="size-4" />
        </IconButton>
        <IconButton label="Delete" onClick={onDelete}>
          <Trash2 className="size-4" />
        </IconButton>
      </div>
      <p className="text-xs break-words text-muted">
        {note.sourceKind} · {note.sourceTag}
        {note.url ? ` · ${note.url}` : ""} · {new Date(note.createdAt).toLocaleString()}
        {note.embeddedHash ? " · in the vector index" : ""}
      </p>
      {note.tags.length ? <p className="text-sm text-accent">{note.tags.join(" · ")}</p> : null}
      <Attachment id={note.attachmentId} mime={note.attachmentMime} />
      {progressive ? (
        <div className="grid min-w-0 gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-widest text-muted uppercase">Distilled</p>
            <div className="mt-1 min-w-0">
              <Markdown text={note.summary || "Distill this note to write a short summary."} />
            </div>
            {note.actions.length ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed">
                {note.actions.map((action) => (
                  <li key={action} className="min-w-0 break-words">
                    {action}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-widest text-muted uppercase">Takeaway</p>
            <p className="mt-1 text-sm leading-relaxed break-words">{note.takeaway || "One line will land here."}</p>
          </div>
          <div className="min-w-0 border-t border-line pt-3">
            <p className="text-xs font-medium tracking-widest text-muted uppercase">Original</p>
            <div className="mt-1 min-w-0">
              <KeptText text={note.body || note.title} />
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-2">
          <input
            value={note.title}
            onChange={(event) => onChange({ title: event.target.value })}
            className="hud-input w-full min-w-0"
          />
          <textarea
            value={note.body}
            onChange={(event) => onChange({ body: event.target.value })}
            className="hud-input hud-input--area min-h-40 w-full min-w-0"
          />
        </div>
      )}
      <SectionStack page="brain-note" className="@min-[40rem]:grid-cols-2" reorder={false}>
        <Section id="links" label="Links">
        <Panel title="Links">
          {outgoing.length === 0 ? <p className="text-sm text-muted">No [[links]] in this note.</p> : null}
          <ul className="grid gap-1">
            {outgoing.map((title) => {
              const found = findNoteByTitle(notes, title);
              return (
                <li key={title} className="flex items-center justify-between gap-2 text-sm">
                  <span>{title}</span>
                  {found ? (
                    <Button tone="quiet" onClick={() => onOpen(found.id)}>
                      Open
                    </Button>
                  ) : (
                    <Button tone="quiet" onClick={() => onCreateLink(title)}>
                      Create
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
        </Section>
        <Section id="backlinks" label="Backlinks">
        <Panel title="Backlinks">
          {incoming.length === 0 ? <p className="text-sm text-muted">Nothing points here yet.</p> : null}
          <ul className="grid gap-1">
            {incoming.map((item) => (
              <li key={item.id}>
                <button type="button" className="hud-btn hud-btn--link normal-case tracking-normal" onClick={() => onOpen(item.id)}>
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        </Section>
      </SectionStack>
    </div>
  );
}

function Attachment({ id, mime }: { id: string | null; mime: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let objectUrl = "";
    let dead = false;
    void getBlob(id).then((row) => {
      if (!row || dead) return;
      objectUrl = URL.createObjectURL(row.data);
      setUrl(objectUrl);
    });
    return () => {
      dead = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  if (!url) return null;
  if (mime.startsWith("audio")) return <audio controls src={url} className="w-full" />;
  if (mime.startsWith("image") || mime === "image/*") return <img src={url} alt="" className="max-h-64 rounded-md border border-line" />;
  return null;
}

function SearchPane({
  notes,
  includeArchives,
  onOpen,
  onSemantic,
}: {
  notes: BrainNote[];
  includeArchives: boolean;
  onOpen: (note: BrainNote) => void;
  onSemantic: (query: string) => Promise<{ error: string | null; hits: { note: BrainNote; score: number }[] }>;
}) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"fuzzy" | "semantic">("fuzzy");
  const [semantic, setSemantic] = useState<{ note: BrainNote; score: number }[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const fuzzy = useMemo(() => fuzzySearch(notes, query, includeArchives), [notes, query, includeArchives]);

  return (
    <Panel title="Search" kicker="Fuzzy match on this device. Semantic match uses your local embedding model.">
      <div className="flex flex-wrap gap-2">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search titles, notes, and tags"
          className="hud-input min-w-0 flex-1"
        />
        <Chip active={mode === "fuzzy"} onClick={() => setMode("fuzzy")}>
          Fuzzy
        </Chip>
        <Chip
          active={mode === "semantic"}
          onClick={() => {
            setMode("semantic");
            setNotice(null);
            void onSemantic(query).then((result) => {
              setSemantic(result.hits);
              setNotice(result.error);
            });
          }}
        >
          Semantic
        </Chip>
      </div>
      <p className="mt-2 text-xs text-muted">
        Full-text search runs in the browser, including near-miss spellings. Semantic search compares this query with vectors stored in this browser. No Meilisearch or cloud index is used.
      </p>
      {notice ? <p className="mt-2 text-sm text-down">{notice}</p> : null}
      <ul className="mt-3 grid">
        {(mode === "fuzzy" ? fuzzy.map((hit) => ({ note: hit.note, score: hit.score, why: hit.why })) : semantic.map((hit) => ({ ...hit, why: hit.score.toFixed(2) }))).map((hit) => (
          <li key={hit.note.id}>
            <button type="button" className="hud-row !px-2" onClick={() => onOpen(hit.note)}>
              <span className="text-sm font-medium">{hit.note.title}</span>
              <span className="mt-1 block text-xs text-muted">
                {hit.note.para} · {hit.why}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function ComposePane({
  note,
  notes,
  includeLinks,
  busy,
  onWrite,
}: {
  note: BrainNote | null;
  notes: BrainNote[];
  includeLinks: boolean;
  busy: boolean;
  onWrite: (kind: ComposeKind, goal: string) => Promise<{ draft?: string; error?: string }>;
}) {
  const [kind, setKind] = useState<ComposeKind>("blog");
  const [goal, setGoal] = useState("");
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const context = note ? [note, ...(includeLinks ? linkedNotes(notes, note) : [])] : [];
  return (
    <Panel title="Compose" kicker={note ? `Using ${note.title} and ${Math.max(context.length - 1, 0)} linked notes` : "Open a note first"}>
      <div className="flex flex-wrap gap-2">
        {COMPOSE.map((item) => (
          <Chip key={item.id} active={kind === item.id} onClick={() => setKind(item.id)}>
            {item.label}
          </Chip>
        ))}
      </div>
      <textarea
        value={goal}
        onChange={(event) => setGoal(event.target.value)}
        placeholder="What should the draft do?"
        className="hud-input hud-input--area mt-3 min-h-20 w-full"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          tone="solid"
          disabled={busy}
          onClick={() =>
            void onWrite(kind, goal).then((result) => {
              if (result.error) {
                setProblem(result.error);
                return;
              }
              setProblem(null);
              setDraft(result.draft ?? "");
            })
          }
        >
          {busy ? "Writing…" : "Write draft"}
        </Button>
        <Button tone="quiet" disabled={!draft} onClick={() => downloadFile("draft.md", "text/markdown", draft)}>
          Markdown
        </Button>
        <Button tone="quiet" disabled={!draft} onClick={() => downloadFile("draft.pdf", "application/pdf", makePdf(kind, draft))}>
          PDF
        </Button>
        <Button tone="quiet" disabled={!draft} onClick={() => downloadFile("draft.notion.md", "text/markdown", draft)}>
          Notion
        </Button>
      </div>
      {problem ? <p className="mt-2 text-sm text-down">{problem}</p> : null}
      {draft ? (
        <div className="mt-3">
          <Markdown text={draft} />
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted">Notion export is a Markdown file you import there. Nothing is sent to Notion.</p>
      )}
    </Panel>
  );
}

function ChatPane({
  chat,
  system,
  onChat,
  onAsk,
  onRetrieve,
}: {
  notes: BrainNote[];
  chat: { role: "user" | "assistant"; content: string; sources: string[] }[];
  system: string;
  onChat: (chat: { role: "user" | "assistant"; content: string; sources: string[] }[]) => void;
  onAsk: (question: string, context: string) => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  onRetrieve: (question: string) => Promise<{ text: string; titles: string[]; notice: string | null }>;
}) {
  const [question, setQuestion] = useState("");
  const [context, setContext] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const told = `${system}\n\nNotes:\n${context || "(none gathered yet)"}`;

  return (
    <Panel title="Ask your notes" kicker="Answers use only the notes in the box below">
      <ul className="grid gap-3">
        {chat.map((turn, index) => (
          <li key={`${turn.role}-${index}`}>
            <p className="text-xs font-medium tracking-widest text-muted uppercase">{turn.role === "user" ? "You" : "Model"}</p>
            {turn.role === "assistant" ? <Markdown text={turn.content} /> : <p className="text-sm">{turn.content}</p>}
            {turn.sources.length ? <p className="mt-1 text-xs text-muted">Sources: {turn.sources.join(", ")}</p> : null}
          </li>
        ))}
      </ul>
      <textarea
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        placeholder="Ask something your notes might know"
        className="hud-input hud-input--area mt-3 min-h-16 w-full"
      />
      <label className="mt-3 block text-xs font-medium tracking-widest text-muted uppercase" htmlFor="brain-context">
        Notes attached to this question
      </label>
      <textarea
        id="brain-context"
        value={context}
        onChange={(event) => setContext(event.target.value)}
        placeholder="Gather notes, then edit this context before you ask."
        className="hud-input hud-input--area mt-1 min-h-28 w-full"
      />
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-muted">Full prompt</summary>
        <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs text-muted">{told}</pre>
      </details>
      {notice ? <p className="mt-2 text-sm text-down">{notice}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          tone="ghost"
          disabled={!question.trim() || pending}
          onClick={() =>
            void onRetrieve(question).then((result) => {
              setContext(result.text);
              setSources(result.titles);
              setNotice(result.notice);
            })
          }
        >
          Gather notes
        </Button>
        <Button
          tone="solid"
          disabled={!question.trim() || pending}
          onClick={() => {
            const asked = question.trim();
            setPending(true);
            setQuestion("");
            void onAsk(asked, context).then((result) => {
              setPending(false);
              if (!result.ok) {
                setNotice(result.error);
                return;
              }
              onChat([...chat, { role: "user", content: asked, sources: [] }, { role: "assistant", content: result.text, sources }]);
            });
          }}
        >
          {pending ? "Asking…" : "Ask"}
        </Button>
        {chat.length ? (
          <Button tone="quiet" onClick={() => onChat([])}>
            Clear
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}

function ModelPane({
  prefs,
  modelName,
  endpoint,
  onChange,
  status,
  statusBad,
  onIndex,
  indexing,
}: {
  prefs: ReturnType<typeof useBrain.getState>["prefs"];
  modelName: string;
  endpoint: string;
  onChange: (patch: Partial<ReturnType<typeof useBrain.getState>["prefs"]>) => void;
  status: string | null;
  statusBad: boolean;
  onIndex: () => void;
  indexing: boolean;
}) {
  const machine = detectedMachine();
  const pick = pickForRam(prefs.ramGb);
  return (
    <div className="grid gap-4">
      <Panel title="Note retrieval" kicker="These choices change which notes are attached. The wording is below.">
        <div className="grid gap-3 @min-[40rem]:grid-cols-2">
          <label className="text-sm text-muted">
            Tags per note
            <input
              type="number"
              min={2}
              max={5}
              value={prefs.tagCount}
              onChange={(event) => onChange({ tagCount: Math.min(5, Math.max(2, Number(event.target.value) || 4)) })}
              className="hud-input mt-1 w-full"
            />
          </label>
          <label className="text-sm text-muted">
            Notes pulled into a question
            <input
              type="number"
              min={1}
              max={12}
              value={prefs.maxContextNotes}
              onChange={(event) => onChange({ maxContextNotes: Number(event.target.value) || 5 })}
              className="hud-input mt-1 w-full"
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Chip kind="checkbox" active={prefs.includeLinks} onClick={() => onChange({ includeLinks: !prefs.includeLinks })}>
            Linked notes
          </Chip>
          <Chip kind="checkbox" active={prefs.includeArchives} onClick={() => onChange({ includeArchives: !prefs.includeArchives })}>
            Archives in search
          </Chip>
          <Chip kind="checkbox" active={prefs.autoTag} onClick={() => onChange({ autoTag: !prefs.autoTag })}>
            Auto-tag
          </Chip>
          <Chip kind="checkbox" active={prefs.autoEmbed} onClick={() => onChange({ autoEmbed: !prefs.autoEmbed })}>
            Auto-index
          </Chip>
        </div>
        <p className="mt-3 text-xs text-muted">
          Chat model: {modelName}. Endpoint: {endpoint}. Embedding model: {prefs.embedModel}.
        </p>
      </Panel>
      <Panel title="Local model fit" kicker={machine.cores ? `${machine.cores} CPU threads` : "This browser"}>
        <p className="text-sm text-muted">
          {machine.reportedGb
            ? `The browser reports about ${machine.reportedGb} GB, and it often caps that number at 8. Pick the Mac's real memory.`
            : "Pick how much memory this Mac has. The suggestion stays on your machine."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {MODEL_PICKS.map((item) => (
            <Chip key={item.ram} active={prefs.ramGb === item.ram} onClick={() => onChange({ ramGb: item.ram as RamGb, embedModel: item.embed })}>
              {item.ram} GB
            </Chip>
          ))}
        </div>
        <p className="mt-3 text-sm">
          Suggested chat model: <span className="font-medium">{pick.chat}</span>. Embedding model: <span className="font-medium">{pick.embed}</span>. {pick.why}
        </p>
        <label className="mt-3 block text-sm text-muted" htmlFor="embed-model">
          Embedding model name
        </label>
        <input
          id="embed-model"
          value={prefs.embedModel}
          onChange={(event) => onChange({ embedModel: event.target.value })}
          className="hud-input mt-1 w-full"
        />
        <label className="mt-3 block text-sm text-muted" htmlFor="chat-override">
          Chat model override, blank uses the desk model
        </label>
        <input
          id="chat-override"
          value={prefs.modelOverride}
          onChange={(event) => onChange({ modelOverride: event.target.value })}
          placeholder={pick.chat}
          className="hud-input mt-1 w-full"
        />
        <div className="mt-3">
          <Button tone="solid" onClick={onIndex} disabled={indexing}>
            {indexing ? "Indexing…" : "Build the vector index"}
          </Button>
          {status ? <p className={`mt-2 text-sm ${statusBad ? "text-down" : "text-muted"}`}>{status}</p> : null}
        </div>
        <p className="mt-3 text-xs text-muted">
          Pull the embedding model in Ollama first, for example <code className="rounded bg-surface-2 px-1">ollama pull {pick.embed}</code>. Vectors stay in this browser. Semantic search does not call a hosted search engine.
        </p>
      </Panel>
    </div>
  );
}
