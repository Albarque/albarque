import type { ReviewPacketSummary } from "@/lib/types";
type PacketMutation = ReviewPacketSummary["mutations"][number];
export function mutationActionLabel(kind: string, tActions: (key: string) => string) {
  const known = [
    "create_contact",
    "update_contact",
    "create_opportunity",
    "update_opportunity",
    "create_task",
    "update_task",
    "create_calendar_item",
    "update_calendar_item",
    "create_plan",
    "update_plan",
    "create_note",
    "update_note",
    "create_folder",
  ];
  if (known.includes(kind)) return tActions(kind);
  return kind.replaceAll("_", " ");
}
export function mutationDisplay(
  mutation: PacketMutation,
  tActions?: (key: string) => string,
  tFallback?: (key: string) => string,
  tConfidence?: (params: { percent: number }) => string,
): { action: string; title: string; summary: string } {
  const defaultAction = (kind: string) => {
    const labels: Record<string, string> = {
      create_contact: "Create relationship",
      update_contact: "Update relationship",
      add_contact_tag: "Add relationship tag",
      create_opportunity: "Create opportunity",
      update_opportunity: "Update opportunity",
      create_task: "Create task",
      update_task: "Update task",
      create_calendar_item: "Create calendar item",
      update_calendar_item: "Update calendar item",
      create_plan: "Create project",
      update_plan: "Update project",
      create_note: "Create note",
      update_note: "Update note",
      create_folder: "Create folder",
    };
    return labels[kind] ?? kind.replaceAll("_", " ");
  };
  const defaultFallback = (kind: string) => {
    if (kind.endsWith("_contact")) return "Relationship";
    if (kind.endsWith("_calendar_item")) return "Calendar item";
    if (kind.endsWith("_opportunity")) return "Opportunity";
    if (kind.endsWith("_task")) return "Task";
    if (kind.endsWith("_plan")) return "Project";
    if (kind.endsWith("_affiliation")) return "Affiliation";
    return defaultAction(kind);
  };
  const action = tActions ? mutationActionLabel(mutation.kind, tActions) : defaultAction(mutation.kind);
  const title =
    (mutation.kind === "add_contact_tag" ? mutation.contactTag?.tagLabel : undefined) ??
    (mutation.kind === "create_contact" ? mutation.contact?.label : undefined) ??
    (mutation.kind === "update_contact"
      ? mutation.patch?.label ?? mutation.contactId
      : undefined) ??
    (mutation.kind === "create_opportunity"
      ? mutation.opportunity?.title
      : undefined) ??
    (mutation.kind === "update_opportunity"
      ? mutation.patch?.title ?? mutation.opportunityId
      : undefined) ??
    (mutation.kind === "create_calendar_item"
      ? mutation.calendarItem?.title
      : undefined) ??
    (mutation.kind === "update_calendar_item"
      ? mutation.patch?.title ?? mutation.calendarItemId
      : undefined) ??
    (mutation.kind === "create_affiliation"
      ? mutation.affiliation?.title
      : undefined) ??
    (mutation.kind === "update_affiliation"
      ? mutation.patch?.title ?? mutation.affiliationId
      : undefined) ??
    mutation.plan?.title ??
    mutation.task?.title ??
    mutation.title ??
    mutation.path ??
    (tFallback && tActions ? mutationFallbackTitle(mutation.kind, tActions, tFallback) : defaultFallback(mutation.kind));
  return {
    action,
    title,
    summary:
      mutation.confidence !== undefined
        ? (tConfidence ? tConfidence({ percent: Math.round(mutation.confidence * 100) }) : `${Math.round(mutation.confidence * 100)}% confidence`)
        : "",
  };
}
function mutationFallbackTitle(kind: string, tActions: (key: string) => string, tFallback: (key: string) => string) {
  if (kind.endsWith("_contact")) return tFallback("relationship");
  if (kind.endsWith("_calendar_item")) return tFallback("calendarItem");
  if (kind.endsWith("_opportunity")) return tFallback("opportunity");
  if (kind.endsWith("_task")) return tFallback("task");
  if (kind.endsWith("_plan")) return tFallback("project");
  if (kind.endsWith("_affiliation")) return tFallback("affiliation");
  return mutationActionLabel(kind, tActions);
}
