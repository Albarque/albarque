"use client";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { COLOR_THEMES } from "@/lib/color-themes";
import { usePreferences } from "@/lib/hooks/usePreferences";
import { useKeyboardShortcutsEnabled } from "@/lib/keyboard-shortcuts-preference";
export default function AppearanceSettingsPage() {
  const t = useTranslations("settings.appearance");
  const { theme, setTheme, colorTheme, setColorTheme, density, setDensity } = usePreferences();
  const [shortcutsEnabled, setShortcutsEnabled] = useKeyboardShortcutsEnabled();
  return (
    <div>
      <h2 className="om-section-title">{t("title")}</h2>
      <p className="om-hint" style={{ marginBottom: "var(--space-4)" }}>
        {t("description")}
      </p>

      <section className="om-card">
        <div className="om-settings-choice">
          <div className="om-label" style={{ marginBottom: "var(--space-2)" }} id="theme-label">{t("theme.label")}</div>
          <div role="radiogroup" aria-labelledby="theme-label" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 8rem), 1fr))", gap: "var(--space-2)" }}>
            {(["light", "system", "dark"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                className="om-button"
                style={{
                  background: theme === value ? "var(--green-soft)" : "var(--panel)",
                  color: theme === value ? "var(--green)" : "var(--ink)",
                  borderColor: theme === value ? "var(--green)" : "var(--line-strong)",
                  textTransform: "capitalize"
                }}
                onClick={() => setTheme(value)}
              >
                {theme === value ? <Check size={14} /> : null}
                {t(`theme.${value}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="om-settings-choice">
          <div className="om-label" style={{ marginBottom: "var(--space-2)" }} id="color-theme-label">{t("colorTheme.label")}</div>
          <div role="radiogroup" aria-labelledby="color-theme-label" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 10rem), 1fr))", gap: "var(--space-2)" }}>
            {COLOR_THEMES.map(({ id, swatches }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={colorTheme === id}
                className="om-button"
                style={{
                  background: colorTheme === id ? "var(--green-soft)" : "var(--panel)",
                  color: colorTheme === id ? "var(--green)" : "var(--ink)",
                  borderColor: colorTheme === id ? "var(--green)" : "var(--line-strong)"
                }}
                onClick={() => setColorTheme(id)}
              >
                <span aria-hidden="true" style={{ display: "inline-flex" }}>
                  {swatches.map((color) => (
                    <span
                      key={color}
                      style={{ width: 12, height: 12, borderRadius: "50%", background: color, border: "1px solid var(--line-strong)", marginInlineStart: -3 }}
                    />
                  ))}
                </span>
                {colorTheme === id ? <Check size={14} /> : null}
                {t(`colorTheme.themes.${id}`)}
              </button>
            ))}
          </div>
          <p className="om-hint" style={{ marginTop: "var(--space-2)" }}>
            {t("colorTheme.hint")}
          </p>
        </div>

        <div className="om-settings-choice">
          <div className="om-label" style={{ marginBottom: "var(--space-2)" }} id="density-label">{t("density.label")}</div>
          <div role="radiogroup" aria-labelledby="density-label" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 8rem), 1fr))", gap: "var(--space-2)" }}>
            {(["comfortable", "compact"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={density === value}
                className="om-button"
                style={{
                  background: density === value ? "var(--green-soft)" : "var(--panel)",
                  color: density === value ? "var(--green)" : "var(--ink)",
                  borderColor: density === value ? "var(--green)" : "var(--line-strong)"
                }}
                onClick={() => setDensity(value)}
              >
                {density === value ? <Check size={14} /> : null}
                {t(`density.${value}`)}
              </button>
            ))}
          </div>
          <p className="om-hint" style={{ marginTop: "var(--space-2)" }}>
            {t("density.hint")}
          </p>
        </div>

        <div className="om-settings-choice">
          <div className="om-label" style={{ marginBottom: "var(--space-2)" }} id="shortcuts-label">{t("shortcuts.label")}</div>
          <div role="radiogroup" aria-labelledby="shortcuts-label" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 8rem), 1fr))", gap: "var(--space-2)" }}>
            {([true, false] as const).map((value) => (
              <button
                key={String(value)}
                type="button"
                role="radio"
                aria-checked={shortcutsEnabled === value}
                className="om-button"
                style={{
                  background: shortcutsEnabled === value ? "var(--green-soft)" : "var(--panel)",
                  color: shortcutsEnabled === value ? "var(--green)" : "var(--ink)",
                  borderColor: shortcutsEnabled === value ? "var(--green)" : "var(--line-strong)"
                }}
                onClick={() => setShortcutsEnabled(value)}
              >
                {shortcutsEnabled === value ? <Check size={14} /> : null}
                {t(value ? "shortcuts.on" : "shortcuts.off")}
              </button>
            ))}
          </div>
          <p className="om-hint" style={{ marginTop: "var(--space-2)" }}>
            {t("shortcuts.hint")}
          </p>
        </div>
      </section>
    </div>
  );
}
