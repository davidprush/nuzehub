import { stampET } from "@/lib/desk/time";
import { useRef, useState } from "react";
import { useBrain } from "@/lib/brain/store";
import { classifyLink, clipNoteBody, isHttpsUrl, linkFromNote, linkKindLabel, titleFromUrl, xHandleFromUrl } from "@/lib/desk/links";
import { fetchLinkMeta } from "@/lib/desk/server-fns";
import { useDesk } from "@/lib/desk/store";
import type { LinkKind, SavedLink } from "@/lib/desk/types";
import { Button, Chip, Empty, Panel, TextArea, TextInput } from "@/components/desk/ui";

const KINDS: LinkKind[] = ["article", "youtube", "rumble", "x", "social"];

export function HistoryLinks({ onFocus }: { onFocus: (id: string) => void }) {
  const links = useDesk((s) => s.savedLinks) ?? [];
  const prefs = useDesk((s) => s.prefs);
  const patchPrefs = useDesk((s) => s.patchPrefs);
  const addSavedLink = useDesk((s) => s.addSavedLink);
  const patchSavedLink = useDesk((s) => s.patchSavedLink);
  const removeSavedLink = useDesk((s) => s.removeSavedLink);
  const restoreSavedLink = useDesk((s) => s.restoreSavedLink);
  const xAccount = useDesk((s) => s.xAccount);
  const notes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const removeNote = useBrain((s) => s.removeNote);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [note, setNote] = useState("");
  const [kind, setKind] = useState<LinkKind>("article");
  const [status, setStatus] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const enrichGen = useRef(0);
  const fetchedUrl = useRef("");

  function focusNote() {
    window.setTimeout(() => {
      const field = noteRef.current;
      if (!field) return;
      field.focus();
      const end = field.value.length;
      field.setSelectionRange(end, end);
    }, 40);
  }

  async function enrich(nextUrl: string) {
    const trimmed = nextUrl.trim();
    if (!isHttpsUrl(trimmed) || fetchedUrl.current === trimmed) return;
    const gen = ++enrichGen.current;
    fetchedUrl.current = trimmed;
    const detected = classifyLink(trimmed);
    setKind(detected);
    setLooking(true);
    setStatus("Reading the page…");
    try {
      const meta = await fetchLinkMeta({ data: { url: trimmed } });
      if (gen !== enrichGen.current) return;
      setTitle(meta.title || titleFromUrl(trimmed));
      setAuthor((meta.author || xHandleFromUrl(trimmed)).replace(/^@/, ""));
      if (meta.excerpt) setNote((current) => (current.trim() ? current : meta.excerpt));
      setStatus(meta.title || meta.excerpt ? "Filled in from the page. Add your note." : "The page had no title. You can type one.");
      focusNote();
    } catch {
      if (gen !== enrichGen.current) return;
      fetchedUrl.current = "";
      if (!title.trim()) setTitle(titleFromUrl(trimmed));
      const handle = xHandleFromUrl(trimmed);
      if (handle && !author.trim()) setAuthor(handle);
      setStatus("The page could not be read. The fields are yours to fill.");
      focusNote();
    } finally {
      if (gen === enrichGen.current) setLooking(false);
    }
  }

  function save() {
    const trimmed = url.trim();
    if (!isHttpsUrl(trimmed)) {
      setStatus("Paste a full https link.");
      return;
    }
    const id = addSavedLink({
      url: trimmed,
      title: title.trim() || titleFromUrl(trimmed) || trimmed,
      kind,
      note,
      author: author.trim() || xHandleFromUrl(trimmed),
    });
    if (!id) {
      setStatus("That link could not be saved.");
      return;
    }
    setUrl("");
    setTitle("");
    setAuthor("");
    setNote("");
    fetchedUrl.current = "";
    setStatus("Saved on the timeline.");
    onFocus(`link:${id}`);
  }

  function toggleBrain(link: SavedLink) {
    const existing = notes.find((item) => item.url === link.url && item.sourceTag === "clip");
    if (existing) {
      removeNote(existing.id);
      return;
    }
    void capture({
      title: link.title,
      body: clipNoteBody(link),
      url: link.url,
      sourceKind: "url",
      sourceTag: "clip",
      para: "resources",
      tags: ["history", link.kind],
    });
  }

  const recoverable = notes.filter(
    (item) => item.sourceTag === "clip" && item.url && !links.some((link) => link.url === item.url),
  );

  return (
    <>
      {prefs.showHistoryLink === true ? (
        <Panel
          title="Save a link"
          kicker="Articles, YouTube, Rumble, X, and other posts"
          action={
            <Button tone="quiet" onClick={() => patchPrefs({ showHistoryLink: false })}>
              Hide
            </Button>
          }
        >
          <div className="grid gap-3">
            <label className="grid gap-1 text-xs text-muted">
              Link
              <TextInput
                value={url}
                placeholder="https://"
                inputMode="url"
                onChange={(event) => setUrl(event.target.value)}
                onBlur={() => void enrich(url)}
                onPaste={(event) => {
                  const pasted = event.clipboardData.getData("text");
                  if (isHttpsUrl(pasted.trim())) {
                    window.setTimeout(() => void enrich(pasted), 0);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void enrich(url);
                  }
                }}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {KINDS.map((item) => (
                <Chip key={item} active={kind === item} onClick={() => setKind(item)}>
                  {linkKindLabel(item)}
                </Chip>
              ))}
            </div>
            <label className="grid gap-1 text-xs text-muted">
              Title
              <TextInput value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Author or channel
              <TextInput value={author} placeholder={xAccount ? `@${xAccount.handle}` : "@handle"} onChange={(event) => setAuthor(event.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              Note
              <TextArea ref={noteRef} rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Why you are keeping this" />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button tone="solid" onClick={save} disabled={looking}>
                {looking ? "Reading link…" : "Save link"}
              </Button>
              {status ? <p className="text-sm text-muted">{status}</p> : null}
            </div>
          </div>
        </Panel>
      ) : (
        <div className="flex justify-end">
          <Button tone="quiet" onClick={() => patchPrefs({ showHistoryLink: true })}>
            Show save a link
          </Button>
        </div>
      )}
      <Panel title="Saved links" kicker="Edit, delete, or keep a copy in the brain">
        {links.length === 0 ? (
          <Empty>Paste an article, a YouTube or Rumble video, or a social post.</Empty>
        ) : (
          <ul className="grid">
            {links.map((link) => {
              const inBrain = notes.some((item) => item.url === link.url && item.sourceTag === "clip");
              return (
                <li key={link.id} data-nav-target={`history:link:${link.id}`} className="border-b border-[color-mix(in_srgb,var(--color-line)_60%,transparent)] py-2.5 last:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" className="hud-btn hud-btn--link !text-muted hover:!text-fg" onClick={() => onFocus(`link:${link.id}`)}>
                      {linkKindLabel(link.kind)}
                      {link.author ? ` · @${link.author.replace(/^@/, "")}` : ""} · {stampET(link.at)}
                    </button>
                    <div className="flex flex-wrap gap-1">
                      <Button tone={inBrain ? "solid" : "ghost"} onClick={() => toggleBrain(link)}>
                        {inBrain ? "In brain" : "Save to Brain"}
                      </Button>
                      <Button tone="quiet" onClick={() => removeSavedLink(link.id)}>
                        Delete
                      </Button>
                    </div>
                  </div>
                  <label className="mt-3 grid gap-1 text-xs text-muted">
                    Title
                    <TextInput value={link.title} onChange={(event) => patchSavedLink(link.id, { title: event.target.value })} />
                  </label>
                  <label className="mt-2 grid gap-1 text-xs text-muted">
                    Note
                    <TextArea rows={2} aria-label={`Note for ${link.title}`} value={link.note} onChange={(event) => patchSavedLink(link.id, { note: event.target.value })} />
                  </label>
                  <a href={link.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs">
                    Open link
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {recoverable.length > 0 ? (
        <Panel title="Links in the brain, not on the timeline" kicker="Removed here, still in Brain">
          <ul className="grid gap-2">
            {recoverable.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-fg">{item.title}</p>
                <Button
                  tone="ghost"
                  onClick={() => {
                    const link = linkFromNote(item.body);
                    if (!link) {
                      setStatus("That brain note has no link to restore.");
                      return;
                    }
                    if (restoreSavedLink(link)) onFocus(`link:${link.id}`);
                  }}
                >
                  Recover
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}
