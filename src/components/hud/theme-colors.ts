import { useEffect, useState } from "react";
import { useDesk } from "@/lib/desk/store";

export type HudColors = { accent: string; warn: string; up: string; down: string; fg: string; muted: string; bg: string; theme: string; light: boolean };

const FALLBACK: HudColors = { accent: "#5ee1ff", warn: "#ffb547", up: "#3dffa8", down: "#ff5470", fg: "#d6e4f2", muted: "#8ea4bd", bg: "#03060b", theme: "hud", light: false };

function read(): HudColors {
  if (typeof window === "undefined") return FALLBACK;
  const style = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    accent: get("--color-accent", FALLBACK.accent),
    warn: get("--color-warn", FALLBACK.warn),
    up: get("--color-up", FALLBACK.up),
    down: get("--color-down", FALLBACK.down),
    fg: get("--color-fg", FALLBACK.fg),
    muted: get("--color-muted", FALLBACK.muted),
    bg: get("--color-bg", FALLBACK.bg),
    theme: document.documentElement.dataset.theme || FALLBACK.theme,
    light: document.documentElement.dataset.scheme === "light",
  };
}

/** Theme colors as plain CSS strings, re-read when the theme or accent changes. */
export function useHudColors(): HudColors {
  const look = useDesk((s) => `${s.appearance}|${s.darkTheme}|${s.lightTheme}|${s.prefs.accent}`);
  const [colors, setColors] = useState<HudColors>(FALLBACK);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setColors(read()));
    return () => window.cancelAnimationFrame(frame);
  }, [look]);
  return colors;
}

/** rgba() from a #rgb/#rrggbb color, or the color unchanged when it is not hex. */
export function alpha(color: string, a: number): string {
  const hex = color.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex) || /^[0-9a-f]{6}$/i.test(hex)) {
    const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    const n = Number.parseInt(full, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  return color;
}
