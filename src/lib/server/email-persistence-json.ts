/** Preserve valid text and replace only unmatched UTF-16 surrogates at the JSON boundary. */
function wellFormedValue(value: unknown): unknown {
  if (typeof value === "string") return value.toWellFormed();
  if (Array.isArray(value)) {
    const normalized = value.map(wellFormedValue);
    return normalized.some((entry, index) => entry !== value[index]) ? normalized : value;
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = Object.entries(value);
    const normalized = entries.map(([key, entry]) => [key, wellFormedValue(entry)] as const);
    return normalized.some(([, entry], index) => entry !== entries[index][1]) ? Object.fromEntries(normalized) : value;
  }
  return value;
}
export function prepareEmailInsert(payload: Record<string, unknown>) {
  const repairedFields: string[] = [];
  const normalized = Object.fromEntries(Object.entries(payload).map(([field, value]) => {
    const next = wellFormedValue(value);
    if (next !== value) repairedFields.push(field);
    return [field, next];
  }));
  return { payload: normalized, repairedFields };
}
