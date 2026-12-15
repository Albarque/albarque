"use client";
import { Languages } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";
import { usePreferences } from "@/lib/hooks/usePreferences";
import { appLocales, isAppLocale, type AppLocale } from "@/lib/preferences";
// Each language is named in its own script so visitors can find theirs
// regardless of the language the page is currently shown in.
const LANGUAGE_ENDONYMS: Record<AppLocale, string> = {
  en: "English",
  ja: "日本語",
  "zh-CN": "简体中文"
};
const LANGUAGE_ORDER: readonly AppLocale[] = ["en", "ja", "zh-CN"];
export function LandingLanguageSwitcher({ className }: { className?: string }) {
  const t = useTranslations("landing.language");
  const locale = useLocale();
  const { setLocalePreference } = usePreferences();
  const id = useId();
  const current: AppLocale = isAppLocale(locale) ? locale : "en";
  const options = LANGUAGE_ORDER.filter((value) => appLocales.includes(value));

  return (
    <label className={["landing-language", className].filter(Boolean).join(" ")} htmlFor={id}>
      <Languages aria-hidden size={15} strokeWidth={2} />
      <select
        id={id}
        aria-label={t("label")}
        value={current}
        onChange={(event) => {
          const next = event.target.value;
          if (isAppLocale(next) && next !== current) setLocalePreference(next);
        }}
      >
        {options.map((value) => (
          <option key={value} value={value} lang={value}>
            {LANGUAGE_ENDONYMS[value]}
          </option>
        ))}
      </select>
    </label>
  );
}
