import { useState } from "react";
import { useBrain } from "@/lib/brain/store";
import { useDesk } from "@/lib/desk/store";
import { xPostUrl, xProfileUrl } from "@/lib/desk/x";
import { Button, TextInput } from "@/components/desk/ui";

export function XChip() {
  const account = useDesk((s) => s.xAccount);
  const clearXAccount = useDesk((s) => s.clearXAccount);
  const setView = useDesk((s) => s.setView);
  const [open, setOpen] = useState(false);

  if (!account) {
    return (
      <button
        type="button"
        onClick={() => setView("settings")}
        className="hud-chip"
      >
        Link X
      </button>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="hud-chip"
      >
        @{account.handle}
      </button>
      {open ? (
        <div className="desk-solid absolute top-full right-0 z-30 mt-2 grid w-52 rounded-[2px] border border-line p-1">
          <a href={xProfileUrl(account.handle)} target="_blank" rel="noreferrer" className="hud-row !border-0 !px-2 !py-1.5 text-sm text-fg">
            Profile on X
          </a>
          <button type="button" className="hud-row !border-0 !px-2 !py-1.5 text-sm text-fg" onClick={() => { setOpen(false); setView("history"); }}>
            Saved posts
          </button>
          <button type="button" className="hud-row !border-0 !px-2 !py-1.5 text-sm text-fg" onClick={() => { setOpen(false); setView("pts"); }}>
            Points map (PTS)
          </button>
          <button type="button" className="hud-row !border-0 !px-2 !py-1.5 text-sm text-fg" onClick={() => { setOpen(false); setView("settings"); }}>
            X settings
          </button>
          <button
            type="button"
            className="hud-row !border-0 !px-2 !py-1.5 text-sm text-muted hover:text-down"
            onClick={() => {
              clearXAccount();
              setOpen(false);
            }}
          >
            Unlink
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function XAccountPanel() {
  const account = useDesk((s) => s.xAccount);
  const setXAccount = useDesk((s) => s.setXAccount);
  const clearXAccount = useDesk((s) => s.clearXAccount);
  const notes = useBrain((s) => s.notes);
  const capture = useBrain((s) => s.capture);
  const updateNote = useBrain((s) => s.updateNote);
  const [handle, setHandle] = useState(account?.handle ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [error, setError] = useState<string | null>(null);

  const profileUrl = account ? xProfileUrl(account.handle) : "";
  const saved = account ? notes.find((item) => item.sourceTag === "x-account" && item.url === profileUrl) : undefined;

  function link() {
    const message = setXAccount({ handle, name });
    setError(message);
  }

  function saveProfile() {
    if (!account) return;
    const body = [`@${account.handle}`, account.name, profileUrl, `Linked ${new Date(account.linkedAt).toLocaleString()}`].filter(Boolean).join("\n\n");
    if (saved) {
      updateNote(saved.id, { title: `@${account.handle} on X`, body, tags: ["x"] });
      return;
    }
    void capture({
      title: `@${account.handle} on X`,
      body,
      url: profileUrl,
      sourceKind: "url",
      sourceTag: "x-account",
      para: "areas",
      tags: ["x"],
    });
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">
        The handle stays on this desk. Briefs, news, ideas, and the day can post through X, and every model request is told which account is linked. NuzeHub does not sign in to X itself. Posting opens x.com so you can log in there, and NuzeHub does not store a password.
      </p>
      <label className="grid gap-1 text-xs text-muted">
        Handle
        <TextInput value={handle} placeholder="yourhandle" onChange={(event) => setHandle(event.target.value)} />
      </label>
      <label className="grid gap-1 text-xs text-muted">
        Display name
        <TextInput value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button tone="solid" onClick={link}>
          {account ? "Update link" : "Link X account"}
        </Button>
        {account ? (
          <Button tone="quiet" onClick={clearXAccount}>
            Unlink
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-sm text-down">{error}</p> : null}
      {account ? (
        <div className="flex flex-wrap items-center gap-2">
          <a href={profileUrl} target="_blank" rel="noreferrer" className="text-sm text-fg">
            @{account.handle} on X
          </a>
          <Button tone={saved ? "solid" : "ghost"} onClick={saveProfile}>
            {saved ? "In brain" : "Save profile to Brain"}
          </Button>
          <Button tone="ghost" onClick={() => window.open(xPostUrl(`@${account.handle}`), "_blank", "noopener,noreferrer")}>
            New post
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function postOnX(text: string) {
  window.open(xPostUrl(text), "_blank", "noopener,noreferrer");
}
