import { COLOR_THEME_IDS, COLOR_THEME_STORAGE_KEY, DEFAULT_COLOR_THEME, readColorThemePreference } from "./color-themes";
import { DENSITY_STORAGE_KEY, THEME_STORAGE_KEY } from "./preferences";
import { readThemePreference } from "./theme-persistence";
/**
 * Inline script: runs before first paint, reads the stored colour theme and
 * light/dark preference and applies `data-color-theme` and `data-theme` to
 * <html>. Prevents a flash of the wrong theme.
 */
const themeInit = `
(function() {
  try {
    var colorTheme = (${readColorThemePreference.toString()})(
      function() { return window.localStorage.getItem(${JSON.stringify(COLOR_THEME_STORAGE_KEY)}); },
      ${JSON.stringify(COLOR_THEME_IDS)},
      ${JSON.stringify(DEFAULT_COLOR_THEME)}
    );
    document.documentElement.setAttribute('data-color-theme', colorTheme);
    var stored = (${readThemePreference.toString()})(
      function() { return window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}); },
      function() { return document.cookie; }
    );
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var resolved = stored === 'system' ? (prefersDark ? 'dark' : 'light') : stored;
    document.documentElement.setAttribute('data-theme', resolved);
    var density = window.localStorage.getItem(${JSON.stringify(DENSITY_STORAGE_KEY)});
    document.documentElement.setAttribute('data-density', density === 'compact' ? 'compact' : 'comfortable');
  } catch (_) {
    if (!document.documentElement.getAttribute('data-color-theme')) {
      document.documentElement.setAttribute('data-color-theme', ${JSON.stringify(DEFAULT_COLOR_THEME)});
    }
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.setAttribute('data-density', 'comfortable');
  }
})();
`;
export default function ThemeInitScript() {
  // Reviewed: themeInit is a constant script in this file.
  // nosemgrep: albarque-unsanitised-html
  return <script dangerouslySetInnerHTML={{ __html: themeInit }} />;
}
