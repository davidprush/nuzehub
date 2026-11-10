import { useEffect, useState } from "react";
import { useDesk } from "@/lib/desk/store";
import { resolveTheme, THEME_COLOR, isDarkTheme } from "@/lib/desk/theme";

export function useLook() {
  const appearance = useDesk((s) => s.appearance);
  const darkTheme = useDesk((s) => s.darkTheme);
  const lightTheme = useDesk((s) => s.lightTheme);
  const font = useDesk((s) => s.font);
  const ink = useDesk((s) => s.ink);
  const shade = useDesk((s) => s.shade);
  const glass = useDesk((s) => s.glass);
  const density = useDesk((s) => s.prefs.density);
  const accent = useDesk((s) => s.prefs.accent);
  const [systemDark, setSystemDark] = useState(true);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const theme = resolveTheme(appearance, darkTheme, lightTheme, systemDark);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.font = font;
    root.dataset.ink = ink;
    root.dataset.shade = shade;
    root.dataset.glass = glass;
    root.dataset.density = density === "compact" ? "compact" : "comfortable";
    root.dataset.accent = accent || "theme";
    root.dataset.scheme = isDarkTheme(theme) ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLOR[theme]);
  }, [theme, font, ink, shade, glass, density, accent]);

  return { theme, dark: isDarkTheme(theme), appearance, systemDark };
}
