import type { Workspace, WorkspaceCalendarItem, WorkspaceContact } from "./types";
export type ChatWorkspaceChanges={calendarItems:WorkspaceCalendarItem[];contacts:WorkspaceContact[];noteIds?:string[]};
/** Read-your-writes receipt: merge rows by durable ID/version, never replace unrelated workspace state. */
export function applyChatWorkspaceChanges(current:Workspace,changes:ChatWorkspaceChanges):Workspace {
 function merge<T extends {id:string;updatedAt:string}>(old:T[],rows:T[]) {const map=new Map(old.map(row=>[row.id,row]));for(const row of rows){const previous=map.get(row.id);if(!previous||Date.parse(row.updatedAt)>=Date.parse(previous.updatedAt))map.set(row.id,row);}return [...map.values()];}
 return {...current,calendarItems:merge(current.calendarItems,changes.calendarItems),contacts:merge(current.contacts,changes.contacts)};
}
