import type { ProposalFieldEvidence, ProposalSource } from "./types";
// Some stored email evidence prefixes the quotation with the message ID.
export function parseEmailEvidenceExcerpt(excerpt: string) {
  const match = excerpt.match(/^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):\s*"([\s\S]*)"$/i);
  return match ? { messageId: match[1].toLowerCase(), quote: match[2] } : undefined;
}
/** Group presentation only: retain all source/evidence rows for audit and approval. */
export function groupProposalEvidence(sources: ProposalSource[], evidence: ProposalFieldEvidence[]) {
  const sourceGroups = new Map<string, { source: ProposalSource; ids: string[] }>();
  const sourceKeys = new Map<string, string>();
  for (const source of sources) {
    const key = source.emailMessageId ? `email:${source.emailMessageId}`
      : source.sourceKey.startsWith("memory:") && source.sourceId ? `memory:${source.sourceId}`
      : source.sourceId ? `${source.type}:${source.sourceId}` : source.sourceKey || source.id;
    const group = sourceGroups.get(key);
    if (group) group.ids.push(source.id);
    else sourceGroups.set(key, { source, ids: [source.id] });
    sourceKeys.set(source.id, key);
  }
  const fieldGroups = new Map<string, { evidence: ProposalFieldEvidence; sourceIds: string[] }>();
  for (const item of evidence) {
    const key = JSON.stringify([item.mutationId, item.field, item.excerpt.trim(), item.value]);
    const group = fieldGroups.get(key);
    if (group) {
      if (!group.sourceIds.includes(item.sourceId)) group.sourceIds.push(item.sourceId);
    } else fieldGroups.set(key, { evidence: item, sourceIds: [item.sourceId] });
  }
  return {
    sources: Array.from(sourceGroups.values()),
    fields: Array.from(fieldGroups.values()).map(group => ({
      ...group,
      sources: Array.from(new Set(group.sourceIds.map(id => sourceKeys.get(id))))
        .flatMap(key => key && sourceGroups.get(key) ? [sourceGroups.get(key)!.source] : []),
    })),
  };
}
