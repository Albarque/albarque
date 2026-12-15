import type { EmailDraftingPreferences } from "./types";
import { normalizeEmailDraftingPreferences } from "./manual-email-drafting-preferences";
export function normalizeAccountDraftingOverrides(value: unknown): Partial<EmailDraftingPreferences> | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid account drafting settings.");
  const raw = value as Record<string, unknown>;
  const allowed = ["closingPhrase", "signatureName", "signatureText", "tone", "fontFamily", "fontSizePx", "languageOverrides"];
  if (Object.keys(raw).some(key => !allowed.includes(key))) throw new Error("Invalid account drafting setting.");
  for (const key of ["closingPhrase", "signatureName", "signatureText", "tone", "fontFamily"]) if (key in raw && typeof raw[key] !== "string") throw new Error("Invalid account drafting setting.");
  if ("fontSizePx" in raw && (typeof raw.fontSizePx !== "number" || !Number.isFinite(raw.fontSizePx))) throw new Error("Invalid font size.");
  if ("languageOverrides" in raw && (!raw.languageOverrides || typeof raw.languageOverrides !== "object" || Array.isArray(raw.languageOverrides))) throw new Error("Invalid language settings.");
  const normalized = normalizeEmailDraftingPreferences(raw);
  const result: Partial<EmailDraftingPreferences> = {};
  for (const key of allowed) if (key in raw) Object.assign(result, { [key]: normalized[key as keyof EmailDraftingPreferences] });
  for (const key of ["closingPhrase", "signatureName"] as const) if (key in raw) result[key] = String(raw[key]).trim().slice(0, 80);
  return result;
}
export function mergeAccountDraftingPreferences(shared: EmailDraftingPreferences, override?: Partial<EmailDraftingPreferences> | null): EmailDraftingPreferences {
  if (!override) return shared;
  const languages = { ...shared.languageOverrides };
  const accountSignature = override.signatureText !== undefined ? {
    closingPhrase: undefined,
    signatureName: undefined,
  } : {
    ...("closingPhrase" in override ? { closingPhrase: override.closingPhrase } : {}),
    ...("signatureName" in override ? { signatureName: override.signatureName } : {}),
  };
  const keys = new Set([...Object.keys(languages), ...Object.keys(override.languageOverrides ?? {}), ...("closingPhrase" in override ? ["ja", "zh"] : [])]);
  const customSignature = "signatureText" in override || "closingPhrase" in override || "signatureName" in override;
  for (const language of keys) {
    languages[language] = {
      ...languages[language],
      ...(customSignature ? { signatureText: undefined } : {}),
      ...accountSignature,
      ...override.languageOverrides?.[language],
    };
  }
  return {
    ...shared,
    ...(customSignature ? { signatureText: undefined } : {}),
    ...override,
    languageOverrides: languages,
    senderOverrides: shared.senderOverrides,
  };
}
