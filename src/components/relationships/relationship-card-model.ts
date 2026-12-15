import type { WorkspaceContact, WorkspaceRelationshipAffiliation } from "@/lib/types";
export type RelationshipCardMember = {
  contact: WorkspaceContact;
  title?: string;
};
export type RelationshipCardPresentation = {
  title?: string;
  organizationName?: string;
  members: RelationshipCardMember[];
};
function byAffiliationPriority(
  a: WorkspaceRelationshipAffiliation,
  b: WorkspaceRelationshipAffiliation,
) {
  if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
  return b.updatedAt.localeCompare(a.updatedAt);
}
function currentAffiliationForOrganization(
  contact: WorkspaceContact,
  organizationId: string,
) {
  return (contact.affiliations ?? [])
    .filter(
      (affiliation) =>
        affiliation.status === "current" &&
        affiliation.organizationId === organizationId,
    )
    .sort(byAffiliationPriority)[0];
}
export function getPrimaryCurrentAffiliation(
  contact: WorkspaceContact,
  contacts: WorkspaceContact[],
) {
  const organizationsById = new Map(
    contacts
      .filter((candidate) => candidate.entityType === "organization")
      .map((organization) => [organization.id, organization]),
  );
  const affiliation = (contact.affiliations ?? [])
    .filter(
      (candidate) =>
        candidate.status === "current" &&
        organizationsById.has(candidate.organizationId),
    )
    .sort(byAffiliationPriority)[0];
  if (!affiliation) return null;
  const organization = organizationsById.get(affiliation.organizationId);
  return organization ? { affiliation, organization } : null;
}
export function getRelationshipCardPresentation(
  contact: WorkspaceContact,
  contacts: WorkspaceContact[],
): RelationshipCardPresentation {
  if (contact.entityType === "organization") {
    const members = contacts
      .filter(
        (candidate) =>
          candidate.status !== "archived" &&
          (candidate.entityType ?? "person") === "person",
      )
      .flatMap((candidate) => {
        const affiliation = currentAffiliationForOrganization(candidate, contact.id);
        return affiliation
          ? [{ contact: candidate, title: affiliation.title }]
          : [];
      })
      .sort((a, b) => a.contact.label.localeCompare(b.contact.label));
    return { members };
  }

  const primary = getPrimaryCurrentAffiliation(contact, contacts);
  return {
    title: primary?.affiliation.title,
    organizationName: primary?.organization.label ?? contact.organization,
    members: [],
  };
}
