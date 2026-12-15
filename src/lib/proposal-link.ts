import type { ReviewPacketSummary, Workspace } from "./types";
import { memoryRecallDate } from "./manual-memory-recall-ranking";
// Only objects with owner-scoped evidence links. An extension must support
// persistent source identity before it can participate.
export const linkKinds = {
  create_calendar_item: "calendar_item", create_task: "task", create_plan: "project",
  create_contact: "relationship", create_note: "note", create_opportunity: "opportunity",
} as const;
export function linkableMutation(packet: ReviewPacketSummary) {
  const [m] = packet.mutations;
  const emails = new Set([packet.source?.messageId, ...(packet.proposalSources ?? []).map(s => s.emailMessageId)].filter(Boolean));
  if (emails.size > 1) return;
  if (packet.status !== "pending" || packet.mutations.length !== 1 || packet.duplicateGroup ||
      packet.knowledgeSuggestions?.some(k => k.status === "suggested") ||
      packet.proposalDependencies?.length || m.dependsOnMutationIds?.length ||
      !Object.hasOwn(linkKinds, m.kind)) return;
  return m;
}
export type LinkChoice = { id: string; updatedAt: string; title: string; detail?: string };
export function linkChoices(packet: ReviewPacketSummary, workspace: Workspace, hint = "") {
  const mutation = linkableMutation(packet);
  if (!mutation) return [];
  const day = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value :
    memoryRecallDate(new Date(value), packet.calendarTimeZone);
  const candidates = (): LinkChoice[] => {
    switch (mutation.kind) {
      case "create_calendar_item": {
        if (!mutation.calendarItem?.startsAt) return [];
        const eventDay = (item: {startsAt:string; allDay?:boolean}) =>
          !Number.isFinite(Date.parse(item.startsAt)) ? undefined :
            item.allDay ? item.startsAt.slice(0,10) : day(item.startsAt);
        const date = eventDay({startsAt:mutation.calendarItem.startsAt, allDay:mutation.calendarItem.allDay});
        if (!date) return [];
        return (workspace.calendarItems ?? []).filter(item => eventDay(item) === date)
          .map(item => ({ ...item, detail: [date, item.allDay ? "" : new Date(item.startsAt).toLocaleTimeString(undefined,
            {timeZone:packet.calendarTimeZone, hour:"2-digit", minute:"2-digit"}), item.location].filter(Boolean).join(" · ") }));
      }
      case "create_task": return (workspace.tasks ?? []).filter(t => !t.dismissedAt && t.status !== "dismissed").map(t => ({...t, detail:t.dueAt?.slice(0,10)}));
      case "create_contact": return (workspace.contacts ?? []).filter(c => c.status !== "archived").map(c => ({...c, title:c.label, detail:c.organization}));
      case "create_note": return (workspace.notes ?? []).filter(n => !n.library?.archived && ["working","approved"].includes(n.trustState)).map(n => ({...n, detail:n.folderPath}));
      case "create_plan": return (workspace.plans ?? []).filter(p => p.status !== "archived");
      case "create_opportunity": return (workspace.opportunities ?? []).filter(o => o.status !== "archived");
      default: return [];
    }
  };
  // Order only. Never infer identity or authorize a write from similarity.
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase();
  const query = normalize(hint || packet.title);
  const score = (c: LinkChoice) => normalize(c.title).split(/[^\p{L}\p{N}]+/u)
    .reduce((sum, word) => sum + (word.length > 1 && query.includes(word) ? word.length : 0), 0);
  return candidates().filter(c => c.updatedAt && c.title).sort((a,b) => score(b)-score(a) || a.title.localeCompare(b.title));
}
