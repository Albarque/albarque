// Script-based inbound email language detection for reply drafting.
// Pure heuristics — no model call. Kana is unique to Japanese, Hangul to
// Korean; CJK ideographs without kana are treated as Chinese; anything else
// Latin-dominant falls back to English, and empty input to the workspace
// language.

const KANA_PATTERN = /[぀-ヿ]/u;
const HANGUL_PATTERN = /[가-힯]/u;
const CJK_PATTERN = /[一-鿿]/u;
const LATIN_PATTERN = /[a-z]/iu;
const SCRIPT_MATCHERS: Array<{ language: string; pattern: RegExp }> = [
  { language: "ja", pattern: KANA_PATTERN },
  { language: "ko", pattern: HANGUL_PATTERN },
  { language: "zh", pattern: CJK_PATTERN }
];
export function normalizeEmailLanguage(value?: string | null) {
  const trimmed = (value ?? "").trim().toLowerCase().replace(/_/gu, "-");
  return trimmed || "";
}
export function detectEmailLanguage(
  input: { subject?: string | null; text?: string | null },
  fallback = "en"
): string {
  const sample = `${input.subject ?? ""}\n${input.text ?? ""}`.trim();
  if (!sample) return normalizeEmailLanguage(fallback) || "en";
  for (const { language, pattern } of SCRIPT_MATCHERS) {
    if (pattern.test(sample)) return language;
  }
  if (LATIN_PATTERN.test(sample)) return "en";
  return normalizeEmailLanguage(fallback) || "en";
}
// Greeting templates per language. "{name}" is required and is replaced with
// the resolved recipient name; "{placeholder}" is replaced with the localized
// unresolved-name token so the send guard can catch it.
const DEFAULT_REPLY_GREETING_TEMPLATES: Record<string, string> = {
  en: "Hi {name},",
  ja: "{name}様",
  zh: "{name}，您好"
};
const DEFAULT_REPLY_GREETING_TEMPLATE = DEFAULT_REPLY_GREETING_TEMPLATES.en;
export const REPLY_NAME_PLACEHOLDERS: Record<string, string> = {
  en: "[Name]",
  ja: "[名前]",
  zh: "[姓名]"
};
export function greetingTemplateFor(language: string, overrides?: Record<string, string>) {
  const lang = normalizeEmailLanguage(language);
  const custom = lang ? overrides?.[lang]?.trim() : "";
  if (custom) return custom;
  return DEFAULT_REPLY_GREETING_TEMPLATES[lang] ?? DEFAULT_REPLY_GREETING_TEMPLATE;
}
