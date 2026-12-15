"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DENSITY_STORAGE_KEY, LOCALE_STORAGE_KEY, THEME_STORAGE_KEY, isDensity, isLocalePreference, resolveLocale, resolveTheme, type AppLocale, type Density, type LocalePreference, type ThemePreference } from "../preferences";
import { persistThemePreference, readThemePreference } from "../theme-persistence";
import { DEFAULT_COLOR_THEME, persistColorTheme, readStoredColorTheme, type ColorThemeId } from "../color-themes";
type ThemeContextValue = {
  theme: ThemePreference;
  resolved: "light" | "dark";
  setTheme: (next: ThemePreference) => void;
  colorTheme: ColorThemeId;
  setColorTheme: (next: ColorThemeId) => void;
  density: Density;
  setDensity: (next: Density) => void;
  localePreference: LocalePreference;
  effectiveLocale: AppLocale;
  setLocalePreference: (next: LocalePreference) => void;
};
const ThemeContext = createContext<ThemeContextValue | null>(null);
const LOCALE_COOKIE = "NEXT_LOCALE";
const readStoredTheme = (): ThemePreference => {
  if (typeof window === "undefined") return "system";
  return readThemePreference(
    () => window.localStorage.getItem(THEME_STORAGE_KEY),
    () => document.cookie,
  );
};
const readStoredDensity = (): Density => {
  if (typeof window === "undefined") return "comfortable";
  try {
    const raw = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    return isDensity(raw) ? raw : "comfortable";
  } catch { return "comfortable"; }
};
const readStoredLocalePreference = (): LocalePreference => {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocalePreference(raw) ? raw : "auto";
  } catch { return "auto"; }
};
function readBrowserLocale(): string | undefined {
  if (typeof navigator === "undefined") return undefined;
  return navigator.language;
}
function setLocaleCookie(next: LocalePreference) {
  if (typeof document === "undefined") return;
  const effective = next === "auto" ? resolveLocale("auto", readBrowserLocale()) : next;
  const value = next === "auto" ? "" : effective;
  const maxAge = next === "auto" ? 0 : 60 * 60 * 24 * 365;
  const expires = next === "auto" ? "Thu, 01 Jan 1970 00:00:00 GMT" : undefined;
  const parts = [`${LOCALE_COOKIE}=${encodeURIComponent(value)}`, "path=/", `max-age=${maxAge}`];
  if (expires) parts.push(`expires=${expires}`);
  if (typeof location !== "undefined" && location.protocol === "https:") {
    parts.push("secure");
  }
  document.cookie = parts.join("; ");
}
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>("system");
  const [colorTheme, setColorThemeState] = useState<ColorThemeId>(DEFAULT_COLOR_THEME);
  const [density, setDensityState] = useState<Density>("comfortable");
  const [localePreference, setLocalePreferenceState] = useState<LocalePreference>("auto");
  const [systemDark, setSystemDark] = useState<boolean>(false);
  const [preferencesReady, setPreferencesReady] = useState(false);

  useEffect(() => {
    const storedTheme = readStoredTheme();
    setThemeState(storedTheme);
    // Migrate existing choices and repair either storage copy on every full load.
    persistThemePreference(storedTheme, THEME_STORAGE_KEY);
    setColorThemeState(readStoredColorTheme());
    setDensityState(readStoredDensity());
    setLocalePreferenceState(readStoredLocalePreference());
    setPreferencesReady(true);
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);

  const resolved = resolveTheme(theme, systemDark);
  const effectiveLocale = resolveLocale(localePreference, readBrowserLocale());

  useEffect(() => {
    if (!preferencesReady || typeof document === "undefined") return;
    document.documentElement.setAttribute("data-theme", resolved);
    document.documentElement.setAttribute("data-color-theme", colorTheme);
    document.documentElement.dataset.density = density;
    document.documentElement.setAttribute("lang", effectiveLocale);
  }, [preferencesReady, resolved, colorTheme, density, effectiveLocale]);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    if (typeof window !== "undefined") {
      persistThemePreference(next, THEME_STORAGE_KEY);
    }
  }, []);

  const setColorTheme = useCallback((next: ColorThemeId) => {
    setColorThemeState(next);
    if (typeof window !== "undefined") persistColorTheme(next);
  }, []);

  const setDensity = useCallback((next: Density) => {
    setDensityState(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, next);
    }
  }, []);

  const setLocalePreference = useCallback((next: LocalePreference) => {
    setLocalePreferenceState(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    }
    setLocaleCookie(next);
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      resolved,
      setTheme,
      colorTheme,
      setColorTheme,
      density,
      setDensity,
      localePreference,
      effectiveLocale,
      setLocalePreference
    }),
    [theme, resolved, setTheme, colorTheme, setColorTheme, density, setDensity, localePreference, effectiveLocale, setLocalePreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
export function usePreferences(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("usePreferences must be used inside <PreferencesProvider>");
  }
  return ctx;
}
