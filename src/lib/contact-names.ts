import type { WorkspaceContact } from "./types";
/** Names are supplied by the owner or literal source evidence, never transliterated. */
export function normalizeLocalizedLabels(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([language, name]) =>
    /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(language) && typeof name === "string" && !!name.trim() && name.trim().length <= 240
  ).map(([language, name]) => [language, (name as string).trim()]));
}
export function contactNames(contact: Pick<WorkspaceContact, "label" | "localizedLabels">, locale: string) {
  const names = normalizeLocalizedLabels(contact.localizedLabels);
  const primary = names[locale] || names[locale.split("-")[0]] || contact.label;
  const keyOf = (name: string) => name.normalize("NFKC").toLowerCase().replace(/\s+/g, "").trim();
  const components = (name: string) => {
    const pair = name.match(/^\s*([^()（）]+?)\s*[(（]([^()（）]+)[)）]\s*$/);
    return pair ? [keyOf(pair[1]), keyOf(pair[2])] : [];
  };
  const localizedKeys = new Set(Object.values(names).map(keyOf));
  const seen = new Set([keyOf(primary)]);
  // A literal compound label already displays these supplied names.
  for (const part of components(primary)) if (localizedKeys.has(part)) seen.add(part);
  const secondary = [contact.label, ...Object.values(names)].filter(name => {
    const key = keyOf(name);
    const parts = components(name);
    if (name !== primary && parts.length === 2 && parts.every(part => localizedKeys.has(part))) return false;
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
  return { primary, secondary };
}
