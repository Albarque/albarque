/**
 * Facts whose disagreement between sources is worth a review. Prose (reasons,
 * summaries, notes, evidence lists) and titles drift with every extraction
 * and are never a conflict.
 */
const CONFLICT_FACT_FIELDS = new Set([
  "email",
  "organization",
  "organizationRole",
  "organizationParentName",
  "startsAt",
  "endsAt",
  "dueAt",
  "location",
]);
function factValues(field: string, value: unknown): Array<[string, string]> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, nested]) =>
      CONFLICT_FACT_FIELDS.has(key) && (typeof nested === "string" || typeof nested === "number") && String(nested).trim()
        ? [[key, String(nested).trim()] as [string, string]]
        : [],
    );
  }
  const leaf = field.split(".").at(-1) ?? field;
  return CONFLICT_FACT_FIELDS.has(leaf) && (typeof value === "string" || typeof value === "number") && String(value).trim()
    ? [[leaf, String(value).trim()]]
    : [];
}
/**
 * Sources that state different values for the same fact. Values are compared
 * after Unicode, case and whitespace normalization; each fact is reported once
 * with every distinct value.
 */
export function proposalEvidenceConflicts(
  evidence: Array<{ field: string; value?: unknown }>,
): Array<{ field: string; values: string[] }> {
  const byFact = new Map<string, Map<string, string>>();
  for (const item of evidence) {
    for (const [fact, value] of factValues(item.field, item.value)) {
      const key = value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/gu, " ");
      const values = byFact.get(fact) ?? new Map<string, string>();
      if (!values.has(key)) values.set(key, value);
      byFact.set(fact, values);
    }
  }
  return [...byFact.entries()]
    .filter(([, values]) => values.size > 1)
    .map(([field, values]) => ({ field, values: [...values.values()] }));
}
