import type { ExtensionField, ExtensionManifest, Localized } from "./manifest";
import type { RecordData } from "./records";
export const OPTION_KEY_MAX = 40;
/** The stored key of a new option: its name, tidied. Keys of built-in options are kept as they are. */
export function optionKey(name: unknown) {
  return typeof name === "string" ? name.normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, OPTION_KEY_MAX) : "";
}
const sameLabel = (name: string): Localized => ({ en: name, "zh-CN": name, ja: name });
/** Collections that hold custom options, with the fields they serve. */
export function optionCollections(manifest: ExtensionManifest) {
  const out = new Map<string, { collection: string; field: string }[]>();
  for (const c of manifest.collections) {
    for (const f of c.fields) {
      if (f.type === "enum" && f.custom) out.set(f.custom.collection, [...(out.get(f.custom.collection) ?? []), { collection: c.id, field: f.name }]);
    }
  }
  return out;
}
/** One field with the user's options folded in. */
export function withCustomOptions(field: ExtensionField, rows: RecordData[]): ExtensionField {
  if (field.type !== "enum" || !field.custom) return field;
  const options = [...(field.options ?? [])];
  const labels: Record<string, Localized> = { ...(field.optionLabels ?? {}) };
  const hidden = new Set<string>();
  for (const row of rows) {
    const key = typeof row.key === "string" ? row.key : "";
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!key) continue;
    if (!options.includes(key)) options.push(key);
    if (name) labels[key] = sameLabel(name);
    if (row.hidden === true) hidden.add(key);
  }
  // Never hide them all: a record must still be able to get a value.
  if (hidden.size >= options.length) hidden.clear();
  return { ...field, options, optionLabels: labels, ...(hidden.size ? { hiddenOptions: [...hidden] } : {}) };
}
/** The manifest with every custom-option field folded in, from records per option collection. */
export function effectiveManifest(manifest: ExtensionManifest, rowsByCollection: Map<string, RecordData[]>): ExtensionManifest {
  if (!optionCollections(manifest).size) return manifest;
  return {
    ...manifest,
    collections: manifest.collections.map((c) => ({
      ...c,
      fields: c.fields.map((f) => (f.custom ? withCustomOptions(f, rowsByCollection.get(f.custom.collection) ?? []) : f)),
    })),
  };
}
/** Options a form or the model may choose from now (hidden ones stay valid on old records). */
export function offeredOptions(field: ExtensionField) {
  const hidden = new Set(field.hiddenOptions ?? []);
  return (field.options ?? []).filter((o) => !hidden.has(o));
}
export type FieldOverride = { collection: string; field: string; options: string[]; optionLabels: Record<string, Localized>; hiddenOptions: string[] };
/** The page's copy of the manifest with the option lists a view sent along. */
export function applyFieldOverrides(manifest: ExtensionManifest, overrides: FieldOverride[] | undefined): ExtensionManifest {
  if (!overrides?.length) return manifest;
  return {
    ...manifest,
    collections: manifest.collections.map((c) => ({
      ...c,
      fields: c.fields.map((f) => {
        const o = overrides.find((x) => x.collection === c.id && x.field === f.name);
        return o ? { ...f, options: o.options, optionLabels: o.optionLabels, hiddenOptions: o.hiddenOptions } : f;
      }),
    })),
  };
}
