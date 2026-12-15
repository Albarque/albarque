import type { ProactiveDraftJob } from "./proactive-draft-jobs";
import type { ProposedWorkspaceMutation, WorkspaceObjectSourceRef } from "./types";
export type ProactiveActionKind = "calendar" | "task" | "project" | "contact" | "affiliation" | "opportunity" | "knowledge" | "reply";
export type ProactiveAction = { id: string; kind: ProactiveActionKind; title: string; state: "review" | "saved" | "draft"; operation?: "create" | "update"; packetId?: string; mutationId?:string; draftId?: string; sourceChanged?: boolean; latestMessageId?: string; draftJob?: ProactiveDraftJob; object?: Pick<WorkspaceObjectSourceRef, "objectType" | "objectId"> };
export type ProactiveActionState = { sourceChanged?: boolean; latestMessageId?: string; status: "pending" | "running" | "succeeded" | "dead_lettered"; actions: ProactiveAction[]; waitingForModel?:boolean };
export function proactiveMutationData(mutation: ProposedWorkspaceMutation): Record<string, unknown> {
  switch (mutation.kind) {
    case "create_calendar_item": return { ...mutation.calendarItem };
    case "create_task": return { ...mutation.task };
    case "create_plan": return { ...mutation.plan };
    case "create_contact": return { ...mutation.contact };
    case "create_affiliation": return { ...mutation.affiliation };
    case "create_opportunity": return { ...mutation.opportunity };
    case "create_note": return { title: mutation.title, bodyMd: mutation.bodyMd, folderPath: mutation.folderPath, noteType: mutation.noteType };
    case "update_calendar_item": case "update_task": case "update_plan": case "update_contact": case "update_affiliation": case "update_opportunity": case "update_note": return { ...mutation.patch };
    default: return {};
  }
}
export function zonedDateTimeInput(value: string, timeZone: string): string {
 if(!value||!Number.isFinite(Date.parse(value)))return "";
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(value));
 const get=(type:string)=>parts.find(p=>p.type===type)?.value;
 return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}
export function zonedDateTimeISO(value: string,timeZone:string):string {
 if(!value)return "";
 const wanted=Date.parse(value+"Z");if(!Number.isFinite(wanted))throw new Error("Invalid date.");
 let candidate=wanted;
 for(let i=0;i<3;i++){const shown=Date.parse(zonedDateTimeInput(new Date(candidate).toISOString(),timeZone)+"Z");candidate+=wanted-shown;}
 const iso=new Date(candidate).toISOString();if(zonedDateTimeInput(iso,timeZone)!==value)throw new Error("This local time is not valid in the selected timezone.");return iso;
}
