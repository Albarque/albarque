import type { ProposedWorkspaceMutation } from "./types";
/** Resolve mutation references before writes, regardless of card display order. */
export function orderWorkspaceMutations(mutations: ProposedWorkspaceMutation[]) {
  const byId = new Map(mutations.map(m => [m.id, m]));
  const ordered: ProposedWorkspaceMutation[] = [], visiting = new Set<string>(), visited = new Set<string>();
  function visit(m: ProposedWorkspaceMutation) {
    if (visited.has(m.id)) return;
    if (visiting.has(m.id)) throw new Error("Proposal dependencies contain a cycle.");
    visiting.add(m.id);
    const refs = new Set(m.dependsOnMutationIds ?? []);
    collectMutationReferences(m, refs);
    for (const id of refs) { const dependency = byId.get(id); if (dependency) visit(dependency); }
    visiting.delete(m.id); visited.add(m.id); ordered.push(m);
  }
  mutations.forEach(visit);
  return ordered;
}
const referenceFields = new Set(["contactId","personId","organizationId","organizationContactId","parentOrganizationId","projectId","planId","taskId","nextActionTaskId","opportunityId","calendarItemId","noteId","sessionId","sourceId"]);
export function collectMutationReferences(value: unknown, refs = new Set<string>(), key = ""): Set<string> {
  if (typeof value === "string" && referenceFields.has(key) && /^(mutation|pending):/.test(value)) refs.add(value.slice(value.indexOf(":") + 1));
  else if (Array.isArray(value)) value.forEach(v => collectMutationReferences(v, refs, key));
  else if (value && typeof value === "object") Object.entries(value).forEach(([field, v]) => collectMutationReferences(v, refs, field));
  return refs;
}
