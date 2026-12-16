"use client";
import { useHydrated, useBrowserState } from "@/lib/use-render-inputs";
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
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
  const [theme, setThemeState] = useBrowserState<ThemePreference>("system", readStoredTheme);
  const [colorTheme, setColorThemeState] = useBrowserState<ColorThemeId>(DEFAULT_COLOR_THEME, readStoredColorTheme);
  const [density, setDensityState] = useBrowserState<Density>("comfortable", readStoredDensity);
  const [localePreference, setLocalePreferenceState] = useBrowserState<LocalePreference>("auto", readStoredLocalePreference);
  const [systemDark, setSystemDark] = useBrowserState(false, () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  const preferencesReady = useHydrated();

  useEffect(() => {
    // Repair either storage copy on every full load.
    persistThemePreference(readStoredTheme(), THEME_STORAGE_KEY);
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, [setSystemDark]);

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
  }, [setThemeState]);

  const setColorTheme = useCallback((next: ColorThemeId) => {
    setColorThemeState(next);
    if (typeof window !== "undefined") persistColorTheme(next);
  }, [setColorThemeState]);

  const setDensity = useCallback((next: Density) => {
    setDensityState(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, next);
    }
  }, [setDensityState]);

  const setLocalePreference = useCallback((next: LocalePreference) => {
    setLocalePreferenceState(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    }
    setLocaleCookie(next);
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }, [setLocalePreferenceState]);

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
