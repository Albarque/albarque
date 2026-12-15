"use client";
import { useId } from "react";
import { useLocale } from "next-intl";
export const draftingLanguageChoices = ["en", "zh", "ja", "ko", "fr", "de", "es", "it", "pt"];
export const updatesLanguageChoices = ["en", "zh-CN", "zh-TW", "ja", "ko", "fr", "de", "es", "it", "pt"];
export function languageLabel(language: string, locale: string) {
  try {
    return new Intl.DisplayNames(locale, { type: "language" }).of(language) ?? language;
  } catch {
    return language;
  }
}
export function matchLanguageChoice(value: string, choices: readonly string[], locale: string) {
  const name = value.trim().toLocaleLowerCase(locale);
  return choices.find(code => [code, languageLabel(code, locale), languageLabel(code, "en"), languageLabel(code, code)]
    .some(label => label.toLocaleLowerCase(locale) === name));
}
export function SettingsLanguageField({ label, value, onChange, choices, disabled, describedBy }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  choices: readonly string[];
  disabled?: boolean;
  describedBy?: string;
}) {
  const list = useId();
  const locale = useLocale();
  return (
    <label className="om-field">
      <span className="om-label">{label}</span>
      <input className="om-input" list={list} value={value} disabled={disabled} aria-describedby={describedBy}
        onChange={event => onChange(event.target.value)} autoComplete="off" maxLength={80} />
      <datalist id={list}>
        {choices.map(code => <option key={code} value={languageLabel(code, locale)} />)}
      </datalist>
    </label>
  );
}
