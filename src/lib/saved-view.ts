/**
 * 1.2.16: the saved desk view (localStorage "nuzehub", state.view) is what reopens the page that crashed after a reload.
 * This puts it back on Ops, touching nothing else, so a page that fails on every load can always be left.
 */
export function resetSavedView(storage: Pick<Storage, "getItem" | "setItem"> | null = typeof localStorage === "undefined" ? null : localStorage): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem("nuzehub");
    if (!raw) return false;
    const saved = JSON.parse(raw) as { state?: { view?: unknown } } | null;
    if (!saved || typeof saved !== "object" || !saved.state || typeof saved.state !== "object") return false;
    saved.state.view = "ops";
    storage.setItem("nuzehub", JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}
