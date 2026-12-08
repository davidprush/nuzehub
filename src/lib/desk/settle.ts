/**
 * 1.2.12: panels that measure themselves (the Sitrep density steps, the Alerts ribbon wrap) must measure again whenever the
 * layout can change WITHOUT a size change: shortly after mount, on resize, when a font finishes loading, and when the theme
 * or font attribute on <html> changes (Slate swaps fonts). `run` is deferred to a frame so it never runs inside a
 * ResizeObserver callback (whose follow-up notifications the browser may drop). Returns the cleanup.
 */
export function watchSettle(run: () => void, delays: number[] = [60, 300, 900, 2200]): (() => void) & { observe: (el: Element) => void } {
  let frame = 0;
  const schedule = () => {
    window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(run);
  };
  const timers = delays.map((ms) => window.setTimeout(schedule, ms));
  window.addEventListener("resize", schedule);
  document.fonts?.addEventListener?.("loadingdone", schedule);
  void document.fonts?.ready.then(schedule);
  const mutation = typeof MutationObserver === "undefined" ? null : new MutationObserver(schedule);
  mutation?.observe(document.documentElement, { attributes: true });
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  return Object.assign(
    () => {
      window.cancelAnimationFrame(frame);
      for (const timer of timers) window.clearTimeout(timer);
      window.removeEventListener("resize", schedule);
      document.fonts?.removeEventListener?.("loadingdone", schedule);
      mutation?.disconnect();
      resize?.disconnect();
    },
    { observe: (el: Element) => resize?.observe(el) },
  );
}
