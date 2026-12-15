import type { ReviewPacketSummary } from "./types";
export const reviewDestinations = ["relationships", "work", "knowledge", "inbox"] as const;
export type ReviewDestination = typeof reviewDestinations[number];
export function mutationDestination(kind: string): ReviewDestination {
 if (/contact|affiliation/.test(kind)) return "relationships";
 if (/task|plan|calendar|opportunity/.test(kind)) return "work";
 if (kind === "email_reply") return "inbox";
 return "knowledge";
}
/** Project presentation only. Keep dependency metadata so hidden prerequisites are explicit. */
export function projectReviewPacket(packet: ReviewPacketSummary, destination: ReviewDestination): ReviewPacketSummary {
 const mutations = packet.mutations.filter(m => mutationDestination(m.kind) === destination);
 const ids = new Set(mutations.map(m => m.id));
 const requiredIds=new Set(mutations.flatMap(m=>m.dependsOnMutationIds??[]));
 const hiddenRequirements=packet.mutations.filter(m=>requiredIds.has(m.id)&&!ids.has(m.id));
 const knowledgeSuggestions = destination === "knowledge" ? packet.knowledgeSuggestions : [];
 return {...packet, mutations, knowledgeSuggestions,
 reviewDependencies:hiddenRequirements.map(m=>({mutationId:m.id,destination:mutationDestination(m.kind),title:m.contact?.label??m.task?.title??m.plan?.title??m.calendarItem?.title??m.title??m.kind.replaceAll("_"," ")})),
 selectedMutationIds: packet.selectedMutationIds.filter(id => ids.has(id)),
 dependencies: packet.dependencies.filter(d => ids.has(d.mutationId)),
 canApproveSelected: hiddenRequirements.length===0 && (packet.selectedMutationIds.some(id=>ids.has(id)) || !!knowledgeSuggestions?.some(k => k.status === "suggested"))};
}
export function reviewHref(destination: ReviewDestination, id: string, kind = "proposal") {
 return `/${destination}?${new URLSearchParams({review: id, reviewKind: kind})}`;
}
