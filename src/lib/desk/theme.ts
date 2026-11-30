export type ThemeId = "hud" | "slate" | "github" | "github-dim" | "neon" | "graphite" | "midnight" | "primer" | "frost" | "daylight" | "linen";
export type Appearance = "system" | "dark" | "light";
export type FontName = "sans" | "serif" | "system" | "mono";
export type Ink = "theme" | "soft" | "high";
export type Shade = "flat" | "soft" | "deep";
export type Glass = "solid" | "frosted" | "clear";

export const DARK_THEMES: { id: ThemeId; label: string }[] = [
  { id: "hud", label: "God's Eye HUD" },
  { id: "slate", label: "HUDdy Slate" },
  { id: "github", label: "GitHub Dark" },
  { id: "github-dim", label: "GitHub Dim" },
  { id: "neon", label: "Neon" },
  { id: "graphite", label: "Graphite" },
  { id: "midnight", label: "Midnight" },
];

export const LIGHT_THEMES: { id: ThemeId; label: string }[] = [
  { id: "primer", label: "GitHub Light" },
  { id: "frost", label: "Frost" },
  { id: "daylight", label: "Daylight" },
  { id: "linen", label: "Linen" },
];

export const THEME_COLOR: Record<ThemeId, string> = {
  hud: "#03060b",
  slate: "#06090f",
  github: "#0d1117",
  "github-dim": "#22272e",
  neon: "#070d1c",
  graphite: "#1c1c1e",
  midnight: "#000000",
  primer: "#ffffff",
  frost: "#f5f5f7",
  daylight: "#eef3fb",
  linen: "#f6f1e8",
};

const DARK = new Set<ThemeId>(["hud", "slate", "github", "github-dim", "neon", "graphite", "midnight"]);

export function isThemeId(value: unknown): value is ThemeId {
  return (
    value === "hud" ||
    value === "slate" ||
    value === "github" ||
    value === "github-dim" ||
    value === "neon" ||
    value === "graphite" ||
    value === "midnight" ||
    value === "primer" ||
    value === "frost" ||
    value === "daylight" ||
    value === "linen"
  );
}

export function isDarkTheme(id: ThemeId): boolean {
  return DARK.has(id);
}

export function resolveTheme(appearance: Appearance, darkTheme: ThemeId, lightTheme: ThemeId, systemDark: boolean): ThemeId {
  if (appearance === "dark") return darkTheme;
  if (appearance === "light") return lightTheme;
  return systemDark ? darkTheme : lightTheme;
}

export function readFont(value: unknown): FontName {
  if (value === "serif" || value === "system" || value === "mono" || value === "sans") return value;
  return "sans";
}

export function readInk(value: unknown): Ink {
  if (value === "soft" || value === "high" || value === "theme") return value;
  return "theme";
}

export function readShade(value: unknown): Shade {
  if (value === "flat" || value === "deep" || value === "soft") return value;
  return "soft";
}

export function readGlass(value: unknown): Glass {
  if (value === "frosted" || value === "clear" || value === "solid") return value;
  return "solid";
}

export function readAppearance(value: unknown, legacyTheme: unknown): Appearance {
  if (value === "system" || value === "dark" || value === "light") return value;
  if (legacyTheme === "light") return "light";
  if (legacyTheme === "dark") return "dark";
  return "system";
}
