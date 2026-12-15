export type ThemePreference = "light" | "dark" | "system";
export const THEME_STORAGE_KEY = "albarque.prefs.v1.theme";
export const DENSITY_STORAGE_KEY = "albarque.prefs.v1.density";
export const LOCALE_STORAGE_KEY = "albarque.prefs.v1.locale";
export type Density = "comfortable" | "compact";
export const appLocales = ["en", "zh-CN", "ja"] as const;
export type AppLocale = typeof appLocales[number];
export type LocalePreference = "auto" | AppLocale;
export const isAppLocale = (value: unknown): value is AppLocale =>
  typeof value === "string" && appLocales.some(locale => locale === value);
export const isDensity = (value: unknown): value is Density =>
  value === "comfortable" || value === "compact";
export const isLocalePreference = (value: unknown): value is LocalePreference =>
  value === "auto" || isAppLocale(value);
export const resolveTheme = (
  preference: ThemePreference,
  systemPrefersDark: boolean
): "light" | "dark" =>
  preference === "system" ? (systemPrefersDark ? "dark" : "light") : preference;
export function resolveLocale(preference: LocalePreference, browserLocale?: string): AppLocale {
  if (preference !== "auto") return preference;
  const browser = browserLocale ?? (typeof navigator !== "undefined" ? navigator.language : undefined);
  const languages = (browser ?? "").split(",").map(entry => {
    const [tag, weight] = entry.trim().toLowerCase().split(";");
    return { language: tag.split("-")[0], quality: weight ? Number(weight.trim().replace(/^q=/, "")) : 1 };
  }).filter(entry => entry.quality > 0).sort((a, b) => b.quality - a.quality);
  for (const { language } of languages) {
    if (language === "ja" || language === "en") return language;
    if (language === "zh") return "zh-CN";
  }
  return "en";
}
export function localizedCopy(locale: string | undefined, en: string, zh: string, ja: string): string {
  return locale === "ja" ? ja : locale === "zh-CN" ? zh : en;
}
