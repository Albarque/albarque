import type { WorkspaceContact } from "./types";
import { contactEmails } from "./contact-emails";
import { normalizeLocalizedLabels } from "./contact-names";
import { lastingRelationshipContext } from "./relationship-context";
export type ContactReconciliation = {
  classification: "new_person" | "existing_update" | "clarification" | "already_known";
  targetContactId?: string;
  targetContactLabel?: string;
  candidateContactIds: string[];
  question?: string;
  reason: string;
  changes: Record<string, string>;
  conflicts: Array<{field: string; existingValue: string; incomingValue: string}>;
  evidence: string[];
  automatic?: boolean;
  resolved?: boolean;
  identityConfirmed?: boolean;
};
// A mailbox or bare hostname does not establish an institutional affiliation.
export function contactAffiliation(value?: string): string | undefined {
  const text=value?.trim();
  return !text || /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text) || /^(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}\/?$/iu.test(text) ? undefined : text;
}
export function actualContactConflicts(conflicts: ContactReconciliation["conflicts"]) {
  return conflicts.filter(c=>c.field!=="email" && (c.field!=="organization" || !!contactAffiliation(c.incomingValue) && !!contactAffiliation(c.existingValue)) && c.existingValue.trim() && c.incomingValue.trim() && c.existingValue.normalize("NFKC").trim().toLowerCase()!==c.incomingValue.normalize("NFKC").trim().toLowerCase());
}
export type ContactCandidate = {label: string; localizedLabels?: Record<string,string>; email?: string; organization?: string; notes?: string; relationshipSummary?: string; identities?: WorkspaceContact["identities"]};
export type IdentityDecision = {identity_key: string; contact_id: string; decision: "same" | "different"};
export function normalizePersonName(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\b(?:professor|prof|dr|mr|mrs|ms)\b\.?\s*/giu, "").replace(/(?:先生|老师|教授|[-().])/gu, " ").replace(/\s+/g, " ").trim();
}
// Spacing between Han characters varies across address books and email headers.
function personNameMatchKey(value: string) {
  return normalizePersonName(value).replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, "$1");
}
export function contactIdentityKey(candidate: ContactCandidate) {
  // Include relationship context: a decision about one namesake must not bind every person with that name.
  return JSON.stringify([normalizePersonName(candidate.label), candidate.email?.trim().toLowerCase() ?? "", candidate.organization?.normalize("NFKC").toLowerCase().trim() ?? "", (candidate.relationshipSummary ?? candidate.notes ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim()]);
}
export function matchContactIdentity(candidate: ContactCandidate, contacts: WorkspaceContact[], decisions: IdentityDecision[], targetId?: string) {
  const key=contactIdentityKey(candidate);
  const different=new Set(decisions.filter(d=>d.identity_key===key && d.decision==="different").map(d=>d.contact_id));
  const people=contacts.filter(c=>c.entityType!=="organization" && !different.has(c.id));
  const remembered=decisions.filter(d=>d.identity_key===key && d.decision==="same").map(d=>d.contact_id);
  const emails=contactEmails(candidate);
  const strong=people.filter(c=>c.id===targetId || remembered.includes(c.id) || emails.some(email=>contactEmails(c).includes(email)));
  const incomingNames = new Set([candidate.label,...Object.values(normalizeLocalizedLabels(candidate.localizedLabels))].map(personNameMatchKey).filter(Boolean));
  const names=people.filter(c=>[c.label,...Object.values(normalizeLocalizedLabels(c.localizedLabels))].some(name=>incomingNames.has(personNameMatchKey(name))));
  return {strong:strong.length===1?strong[0]:undefined, candidates:strong.length?strong:names, identityKey:key};
}
export function contactProposalPresentation(
  candidate: ContactCandidate,
  contacts: WorkspaceContact[],
  reconciliation?: ContactReconciliation
): ContactReconciliation | undefined {
  // A different-person answer records its own reason and clears the candidates.
  if (reconciliation && (reconciliation.classification !== "new_person" ||
    reconciliation.reason !== "No existing person matches this evidence.")) return reconciliation;
  const match = matchContactIdentity(candidate, contacts, []);
  if (!match.candidates.length) return reconciliation;
  return {
    classification: "clarification",
    targetContactId: match.strong?.id,
    targetContactLabel: match.strong?.label,
    candidateContactIds: match.candidates.map(contact => contact.id),
    changes: {},
    conflicts: [],
    reason: "",
    evidence: [],
  };
}
export function contactChangeForDisplay(field: string, value: string, saved?: WorkspaceContact) {
  const previous = field === "notes" ? saved?.notes?.trim() : undefined;
  return previous && value.startsWith(previous + "\n\n") ? value.slice(previous.length + 2) : value;
}
export function additiveContactChanges(candidate: ContactCandidate, target: WorkspaceContact) {
  const changes:Record<string,string>={};
  const conflicts:ContactReconciliation["conflicts"]=[];
  const incomingNames=new Set([candidate.label,...Object.values(normalizeLocalizedLabels(candidate.localizedLabels))].map(personNameMatchKey));
  if(![target.label,...Object.values(normalizeLocalizedLabels(target.localizedLabels))].some(name=>incomingNames.has(personNameMatchKey(name))))conflicts.push({field:"label",existingValue:target.label,incomingValue:candidate.label});
  const savedNames=normalizeLocalizedLabels(target.localizedLabels);
  for(const [language,name] of Object.entries(normalizeLocalizedLabels(candidate.localizedLabels))) {
    const existing=savedNames[language];
    if(existing && personNameMatchKey(existing)===personNameMatchKey(name))continue;
    const field=`localizedLabels.${language}`;
    if(existing)conflicts.push({field,existingValue:existing,incomingValue:name});
    else changes[field]=name;
  }
  const organization=contactAffiliation(candidate.organization);
  if(organization && organization.toLowerCase()!==(target.organization??"").trim().toLowerCase()) {
    if(contactAffiliation(target.organization))conflicts.push({field:"organization",existingValue:target.organization!,incomingValue:organization});
    else changes.organization=organization;
  }
  const incoming=(candidate.relationshipSummary??candidate.notes??"").trim();
  const known=[target.relationshipSummary,target.notes].filter(Boolean).join("\n").normalize("NFKC").toLowerCase().replace(/\s+/g," ");
  if(incoming && !known.includes(incoming.normalize("NFKC").toLowerCase().replace(/\s+/g," "))) {
    changes.notes=[target.notes?.trim(),incoming].filter(Boolean).join("\n\n");
    // Notes or event text never become relationship context; only a lasting proposed summary does.
    const summary=lastingRelationshipContext(candidate.relationshipSummary);
    if(summary&&!target.relationshipSummary?.trim())changes.relationshipSummary=summary;
  }
  const email=contactEmails(candidate).find(value=>!contactEmails(target).includes(value));
  if(email)changes.email=email;
  return {changes,conflicts};
}
