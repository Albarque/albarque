import type { RelationshipTag } from "./types";
export const RELATIONSHIP_TAG_LABEL_MAX = 40;
export function normalizeRelationshipTagLabel(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}
export function relationshipTagLabel(value: unknown): string {
  if (typeof value !== "string") throw new Error("Tag name must be text.");
  const label = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!label || Array.from(label).length > RELATIONSHIP_TAG_LABEL_MAX || /[\p{Cc}\p{Cf}]/u.test(label)) {
    throw new Error(`Tag name must be 1–${RELATIONSHIP_TAG_LABEL_MAX} readable characters.`);
  }
  return label;
}
export function filterRelationshipTagSuggestions(
  tags: RelationshipTag[],
  query: string,
  selectedTagIds: readonly string[] = [],
  limit = 6,
): { matches: RelationshipTag[]; canCreate: boolean } {
  const normalized = normalizeRelationshipTagLabel(query);
  const selected = new Set(selectedTagIds);
  const matches = tags
    .filter(tag => !selected.has(tag.id))
    .map(tag => {
      const candidate = normalizeRelationshipTagLabel(tag.label);
      const rank = !normalized ? 2
        : candidate === normalized ? 0
        : candidate.startsWith(normalized) ? 1
        : candidate.includes(normalized) ? 2
        : -1;
      return { tag, rank };
    })
    .filter(entry => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || b.tag.contactIds.length - a.tag.contactIds.length || a.tag.label.localeCompare(b.tag.label))
    .slice(0, limit)
    .map(entry => entry.tag);
  return {
    matches,
    canCreate: Boolean(normalized) && !tags.some(tag => normalizeRelationshipTagLabel(tag.label) === normalized),
  };
}
