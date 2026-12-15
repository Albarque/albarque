"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePreferences } from "@/lib/hooks/usePreferences";
import type { LocalePreference } from "@/lib/preferences";
import type { UpdatesPreferences } from "@/lib/manual-updates-policy";
import { useManagerWorkspace } from "@/components/manager-workspace/ManagerWorkspaceProvider";
const OPTIONS: { value: LocalePreference; key: "auto" | "en" | "zhCN" | "ja" }[] = [
  { value: "auto", key: "auto" },
  { value: "en", key: "en" },
  { value: "zh-CN", key: "zhCN" },
  { value: "ja", key: "ja" }
];
const CONTENT_LANGUAGE_STORAGE_KEY = "albarque-content-language-mode";
export default function LanguageSettingsPage() {
  const { app } = useProductTransport();
  const t = useTranslations("settings.language");
  const { localePreference, setLocalePreference } = usePreferences();
  const { patchWorkspaceSettings } = useManagerWorkspace();
  const [saving, setSaving] = useState(false);
  const [updatesPrefs, setUpdatesPrefs] = useState<UpdatesPreferences | null>(null);
  const [contentMode, setContentMode] = useState<"product" | "source">("product");
  const [savingContentMode, setSavingContentMode] = useState(false);
  const [contentSaved, setContentSaved] = useState(false);
  const [contentError, setContentError] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CONTENT_LANGUAGE_STORAGE_KEY);
      if (saved === "source" || saved === "product") {
        setContentMode(saved);
      }
    } catch {
      // Ignore storage errors in restricted contexts.
    }

    const controller = new AbortController();
    app.updatesPreferences.read({ cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { preferences?: UpdatesPreferences } | null) => {
        if (!data?.preferences || controller.signal.aborted) return;
        setUpdatesPrefs(data.preferences);
        const mode = data.preferences.languageMode === "source" ? "source" : "product";
        if (data.preferences.languageMode === "product" || data.preferences.languageMode === "source") {
          setContentMode(mode);
        }
        try {
          window.localStorage.setItem(CONTENT_LANGUAGE_STORAGE_KEY, data.preferences.languageMode);
        } catch {
          // Ignore storage errors.
        }
      })
      .catch(() => {
        // Offline or unauthenticated fallback uses local default.
      });
    return () => controller.abort();
  }, [app]);

  async function select(value: LocalePreference) {
    if (value === localePreference) return;
    setSaving(true);
    try {
      await patchWorkspaceSettings({ localePreference: value });
    } catch {
      // Workspace update is best-effort; the local cookie/localStorage
      // preference will still apply after reload.
    } finally {
      setSaving(false);
    }
    setLocalePreference(value);
  }

  async function selectContentMode(nextMode: "product" | "source") {
    if (!updatesPrefs || savingContentMode || (nextMode === contentMode && updatesPrefs.languageMode === nextMode)) return;
    const prevMode = contentMode;
    setContentMode(nextMode);
    setSavingContentMode(true);
    setContentSaved(false);
    setContentError("");
    try {
      window.localStorage.setItem(CONTENT_LANGUAGE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage errors.
    }
    try {
      const nextPrefs: UpdatesPreferences = { ...updatesPrefs, languageMode: nextMode };
      const res = await app.updatesPreferences.save(nextPrefs);
      if (!res.ok) throw new Error("Failed to save");
      setUpdatesPrefs(nextPrefs);
      setContentSaved(true);
    } catch {
      setContentMode(prevMode);
      try {
        window.localStorage.setItem(CONTENT_LANGUAGE_STORAGE_KEY, prevMode);
      } catch {
        // Ignore storage errors.
      }
      setContentError(t("contentLanguageError"));
    } finally {
      setSavingContentMode(false);
    }
  }

  const contentOptions: Array<{
    value: "product" | "source";
    titleKey: "contentLanguageProductTitle" | "contentLanguageSourceTitle";
    descKey: "contentLanguageProductDesc" | "contentLanguageSourceDesc";
  }> = [
    {
      value: "product",
      titleKey: "contentLanguageProductTitle",
      descKey: "contentLanguageProductDesc",
    },
    {
      value: "source",
      titleKey: "contentLanguageSourceTitle",
      descKey: "contentLanguageSourceDesc",
    },
  ];

  return (
    <div>
      <h2 className="om-section-title">{t("title")}</h2>
      <p className="om-hint" style={{ marginBottom: "var(--space-4)" }}>
        {t("description")}
      </p>

      <section className="om-card">
        <div className="om-settings-choice">
        <div className="om-label" style={{ marginBottom: "var(--space-2)" }} id="language-label">
          {t("title")}
        </div>
        <div
          role="radiogroup"
          aria-labelledby="language-label"
          style={{ display: "grid", gridTemplateColumns: "repeat(1, 1fr)", gap: "var(--space-2)" }}
        >
          {OPTIONS.map((option) => {
            const isSelected = localePreference === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={saving}
                className="om-button"
                style={{
                  justifyContent: "flex-start",
                  background: isSelected ? "var(--green-soft)" : "var(--panel)",
                  color: isSelected ? "var(--green)" : "var(--ink)",
                  borderColor: isSelected ? "var(--green)" : "var(--line-strong)",
                  opacity: saving ? 0.7 : 1
                }}
                onClick={() => select(option.value)}
              >
                {isSelected ? <Check size={14} /> : null}
                <span style={{ flex: 1, textAlign: "left" }}>{option.key === "ja" ? <span lang="ja">日本語</span> : t(`options.${option.key}`)}</span>
              </button>
            );
          })}
        </div>
        </div>

        <div className="om-settings-choice">
        <div className="om-label" style={{ marginBottom: "var(--space-1)" }} id="content-language-label">
          {t("contentLanguageTitle")}
        </div>
        <p className="om-hint" style={{ marginBottom: "var(--space-3)" }}>
          {t("contentLanguageDescription")}
        </p>
        <div
          role="radiogroup"
          aria-labelledby="content-language-label"
          style={{ display: "grid", gridTemplateColumns: "repeat(1, 1fr)", gap: "var(--space-2)" }}
        >
          {contentOptions.map((option) => {
            const isSelected = contentMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={!updatesPrefs || savingContentMode}
                className="om-button"
                style={{
                  justifyContent: "flex-start",
                  alignItems: "flex-start",
                  padding: "var(--space-3)",
                  height: "auto",
                  background: isSelected ? "var(--green-soft)" : "var(--panel)",
                  color: isSelected ? "var(--green)" : "var(--ink)",
                  borderColor: isSelected ? "var(--green)" : "var(--line-strong)",
                  opacity: savingContentMode ? 0.7 : 1
                }}
                onClick={() => void selectContentMode(option.value)}
              >
                <span style={{ marginTop: "2px" }}>
                  {isSelected ? <Check size={14} /> : null}
                </span>
                <span style={{ flex: 1, textAlign: "left", display: "grid", gap: "4px" }}>
                  <span style={{ fontWeight: 600 }}>{t(option.titleKey)}</span>
                  <span className="om-hint" style={{ fontWeight: 400, whiteSpace: "normal" }}>
                    {t(option.descKey)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {contentSaved ? (
          <p className="om-hint" role="status" style={{ marginTop: "var(--space-2)", color: "var(--green)" }}>
            {t("contentLanguageSaved")}
          </p>
        ) : null}
        {contentError ? (
          <p role="alert" style={{ marginTop: "var(--space-2)" }}>
            {contentError}
          </p>
        ) : null}
        </div>
      </section>
    </div>
  );
}
