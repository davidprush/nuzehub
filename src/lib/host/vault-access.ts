// Notes folder access errors (EPERM / EACCES), shared by the server and the browser. Pure strings: no fs, no node imports.
// macOS can revoke a program's right to read an external volume (Removable Volumes / Full Disk Access) after the program's
// code signature changes, for example when Homebrew replaces the node binary. NuzeHub then explains it instead of showing scandir.

/** What the host sends the desk when part of the notes folder was skipped because macOS refused to list it. */
export type VaultNotice = { vault: string; node: string; skipped: string[] };

/** The two errors a refused read produces. Anything else is not an access problem and is left alone. */
export function isAccessCode(code: unknown): boolean {
  return code === "EPERM" || code === "EACCES";
}

export const BLOCKED_LEAD = "macOS blocked NuzeHub from reading the notes folder";

export function onExternalVolume(p: string): boolean {
  return /^\/Volumes\/[^/]+/.test(p);
}

/** One short, actionable sentence group for a notes folder macOS refused to open at all. */
export function vaultBlockedMessage(vault: string, node: string): string {
  const where = onExternalVolume(vault) ? ` ${vault} on an external volume` : ` ${vault}`;
  return (
    `${BLOCKED_LEAD}${where}. The node program that runs NuzeHub (${node}) no longer has access, which can follow a Homebrew upgrade. ` +
    "Fix: open System Settings → Privacy & Security, turn on Full Disk Access (or Files & Folders → Removable Volumes) for that exact node program, then restart NuzeHub. Run nuzehub service check for details."
  );
}

export function isVaultBlockedMessage(text: string): boolean {
  return typeof text === "string" && text.includes(BLOCKED_LEAD);
}

/** The partial-load notice: which folders were skipped, and the same fix. */
export function vaultSkippedMessage(notice: VaultNotice): string {
  const shown = notice.skipped.slice(0, 3).join(", ");
  const more = notice.skipped.length > 3 ? ` and ${notice.skipped.length - 3} more` : "";
  return (
    `macOS blocked access to ${notice.skipped.length === 1 ? "a folder" : "some folders"} in the notes folder (${shown}${more}), so notes in ${notice.skipped.length === 1 ? "it are" : "them are"} not shown. Nothing was changed. ` +
    `Fix: grant ${notice.node} Full Disk Access (or Files & Folders → Removable Volumes) in System Settings → Privacy & Security, then restart NuzeHub.`
  );
}
