/**
 * Colour themes. Each theme is a set of CSS colour tokens in globals.css,
 * selected by `html[data-color-theme="<id>"]`; light and dark mode stay a
 * separate choice (`data-theme`). To add a theme: add an entry here, add its
 * light and dark token blocks to globals.css, and add its name under
 * `settings.appearance.colorTheme.themes` in every messages file.
 */
export const COLOR_THEMES = [
  {
    id: "albarque",
    /** Swatches for the settings picker: page, accent, highlight. */
    swatches: ["#faf5ec", "#a84a27", "#f2a93b"],
    /** Browser chrome colour per mode. */
    chrome: { light: "#faf5ec", dark: "#1c1310" }
  },
  {
    id: "evergreen",
    swatches: ["#f6f7f8", "#17604d", "#285f83"],
    chrome: { light: "#f6f7f8", dark: "#0f1417" }
  }
] as const;
export type ColorTheme = typeof COLOR_THEMES[number];
export type ColorThemeId = ColorTheme["id"];
export const DEFAULT_COLOR_THEME: ColorThemeId = "albarque";
export const COLOR_THEME_STORAGE_KEY = "albarque.prefs.v1.colorTheme";
export const COLOR_THEME_IDS: readonly ColorThemeId[] = COLOR_THEMES.map(theme => theme.id);
export const isColorThemeId = (value: unknown): value is ColorThemeId =>
  typeof value === "string" && COLOR_THEME_IDS.includes(value as ColorThemeId);
export function getColorTheme(id: ColorThemeId): ColorTheme {
  return COLOR_THEMES.find(theme => theme.id === id) ?? COLOR_THEMES[0];
}
// Also serialized into the pre-paint script. Keep this function self-contained.
export function readColorThemePreference(
  readLocal: () => unknown,
  ids: readonly string[],
  fallback: string
): string {
  try {
    const stored = readLocal();
    if (typeof stored === "string" && ids.indexOf(stored) !== -1) return stored;
  } catch { /* Storage can be denied in restricted contexts. */ }
  return fallback;
}
export function readStoredColorTheme(): ColorThemeId {
  if (typeof window === "undefined") return DEFAULT_COLOR_THEME;
  const stored = readColorThemePreference(
    () => window.localStorage.getItem(COLOR_THEME_STORAGE_KEY),
    COLOR_THEME_IDS,
    DEFAULT_COLOR_THEME
  );
  return isColorThemeId(stored) ? stored : DEFAULT_COLOR_THEME;
}
export function persistColorTheme(id: ColorThemeId) {
  try { window.localStorage.setItem(COLOR_THEME_STORAGE_KEY, id); } catch { /* Keep the choice for this page. */ }
}
