/** Composer evidence, kept separate from the current user's instruction. */
export type ContextualChat = { relationshipId?: string; notes?: string };
/** Old clients stored indistinguishable instructions and evidence in one body. */
export function hasLegacyContextualChatEvidence(message: string): boolean {
  return /^\s*\[Relationship:/.test(message) ||
    /(?:^|\n)\[[\s\S]{0,240}\.(?:txt|md|pdf|docx)\]\n/i.test(message);
}
