import type { WorkspaceContact } from "@/lib/types";
export type RelationshipFrameToken = "green" | "blue" | "amber" | "pink" | "red";
export const RELATIONSHIP_COLOR_TOKENS: Array<{ label: string; token: RelationshipFrameToken; cssVar: string }> = [
  { label: "Green", token: "green", cssVar: "var(--green)" },
  { label: "Blue", token: "blue", cssVar: "var(--blue)" },
  { label: "Amber", token: "amber", cssVar: "var(--amber)" },
  { label: "Pink", token: "pink", cssVar: "var(--pink)" },
  { label: "Red", token: "red", cssVar: "var(--red)" }
];
export const DEFAULT_FRAME_TOKENS: Record<NonNullable<WorkspaceContact["entityType"]>, RelationshipFrameToken> = {
  person: "green",
  organization: "blue"
};
export function entityTypeDefaultFrameToken(entityType: WorkspaceContact["entityType"]): RelationshipFrameToken {
  return DEFAULT_FRAME_TOKENS[entityType ?? "person"] ?? "green";
}
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/i;
export function normalizeContactColor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (HEX_COLOR.test(trimmed)) return trimmed;
  return null;
}
const TOKEN_NAMES = new Set<string>(RELATIONSHIP_COLOR_TOKENS.map((entry) => entry.token));
/** Stored form of a palette color: `--green`. Bare names are accepted for older clients. */
export function relationshipColorTokenValue(raw: string | null | undefined): string | null {
  const name = raw?.trim().replace(/^--/, "").toLowerCase();
  return name && TOKEN_NAMES.has(name) ? `--${name}` : null;
}
/** A saved override as CSS: a hex code, or a palette token as `var(--token)`. */
export function contactColorCss(raw: string | null | undefined): string | null {
  const token = relationshipColorTokenValue(raw);
  return token ? `var(${token})` : normalizeContactColor(raw);
}
export function resolveRelationshipFrameColor(contact: Pick<WorkspaceContact, "entityType" | "color">): { cssColor: string; isOverride: boolean } {
  const override = contactColorCss(contact.color);
  if (override) return { cssColor: override, isOverride: true };
  return { cssColor: `var(--${entityTypeDefaultFrameToken(contact.entityType)})`, isOverride: false };
}
export function frameCssVar(token: RelationshipFrameToken): string {
  return `var(--${token})`;
}
