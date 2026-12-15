import type { ThemePreference } from "./preferences";
export const THEME_COOKIE_NAME = "om_theme";
// Also serialized into the pre-paint script. Keep this function self-contained.
export function readThemePreference(
  readLocal: () => unknown,
  readCookie: () => string,
): ThemePreference {
  const valid = (value: unknown): value is ThemePreference =>
    value === "light" || value === "dark" || value === "system";
  try {
    const local = readLocal();
    if (valid(local)) return local;
  } catch { /* Storage can be denied or temporarily unavailable after navigation. */ }
  try {
    const entry = readCookie().split(";").map(part => part.trim())
      .find(part => part.startsWith("om_theme="));
    const cookie = entry?.slice("om_theme=".length);
    if (valid(cookie)) return cookie;
  } catch { /* Cookies may also be unavailable in restricted browser contexts. */ }
  return "system";
}
export function persistThemePreference(theme: ThemePreference, storageKey: string) {
  // Independent writes: a full/blocked local store must not prevent the backup.
  try { window.localStorage.setItem(storageKey, theme); } catch {
    // Quota failures can leave an older, valid choice behind. Do not let that
    // stale value override the new cookie backup on the next full navigation.
    try { window.localStorage.removeItem(storageKey); } catch { /* Storage denied. */ }
  }
  try {
    document.cookie = `${THEME_COOKIE_NAME}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
  } catch { /* Keep the selected appearance for the current page. */ }
}
