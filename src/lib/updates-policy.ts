export const updateSourceTypes = ["email", "calendar", "task", "plan", "note", "memory"] as const;
export type UpdateSourceType = typeof updateSourceTypes[number];
export type UpdatesPreferences = {
  sources: UpdateSourceType[];
  languageMode: "product" | "source" | "designated";
  language: string;
  notifications: "urgent" | "all" | "off";
  quietStart: string; quietEnd: string; urgentBypass: boolean;
};
export const defaultUpdatesPreferences: UpdatesPreferences = {
  sources: [...updateSourceTypes], languageMode: "product", language: "en",
  notifications: "urgent", quietStart: "22:00", quietEnd: "08:00", urgentBypass: false,
};
export function parseUpdatesPreferences(value: unknown): UpdatesPreferences | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !Object.prototype.hasOwnProperty.call(defaultUpdatesPreferences,k))) return;
  const p = { ...defaultUpdatesPreferences, ...v } as UpdatesPreferences;
  if (!Array.isArray(p.sources) || !p.sources.every(s => updateSourceTypes.includes(s)) || new Set(p.sources).size !== p.sources.length) return;
  if (!["product", "source", "designated"].includes(p.languageMode) || typeof p.language !== "string" || p.language.length > 35) return;
  try { new Intl.Locale(p.language); } catch { return; }
  if (!["urgent", "all", "off"].includes(p.notifications) || typeof p.urgentBypass !== "boolean") return;
  if (![p.quietStart, p.quietEnd].every(t => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return;
  return p;
}
export function updatesOutputLanguage(p: UpdatesPreferences, product: string, sourceLanguages: string[] = []) {
  if (p.languageMode === "designated") return p.language;
  // The first source is the trigger. Retrieved context must not change its language.
  if (p.languageMode === "source" && sourceLanguages[0]) return sourceLanguages[0] === "zh" ? "zh-CN" : sourceLanguages[0];
  return product;
}
export function matchesUpdateOutputLanguage(summary: string | undefined, locale = "en"): boolean {
  const language = locale.toLowerCase().split("-")[0];
  const kana = summary?.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  const han = summary?.match(/\p{Script=Han}/gu)?.length ?? 0;
  const hangul = summary?.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  // A Japanese organization name inside Chinese prose is not Japanese output.
  if (language === "ja") return kana > 0 && kana >= han / 6;
  if (language === "zh") return han > 0 && kana <= Math.max(2, han / 6);
  if (language === "en") {
    const latin = summary?.match(/[A-Za-z]/g)?.length ?? 0;
    const length = summary?.length ?? 0;
    return kana === 0 && hangul === 0 && (han <= Math.max(2, Math.floor(length / 12)) || latin >= han * 3);
  }
  return true;
}
export type UpdateEvidenceSource = {
  type: UpdateSourceType; id: string; version: string; title: string; body: string;
  sender?: string; receivedAt?: string; direction?: string; language?: string;
  attachments?: Array<{ attachmentId: string; filename: string }>;
  supportsFollowUp?: boolean; truncated?: boolean; links: string[]; deadlineAt?: string;
};
