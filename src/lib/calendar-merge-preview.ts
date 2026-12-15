export type MergeDetail = { kind:"seat"|"ticket"|"preparation"|"reference"|"other"; text:string; sourceId:string; quote:string };
export type CalendarMergePreview = {
  title:string; retainedId:string; startsAt:string; endsAt?:string; allDay:boolean; location:string;
  details:MergeDetail[]; notes:string; links:string[]; reminders?:unknown; estimatedEnd:boolean; removedIds:string[]; conflictingSeating?:boolean;
};
export function mergeReminderMinutes(reminders:unknown):number|undefined {
  if(!reminders||typeof reminders!=="object")return;
  const r=reminders as {minutes?:number;useDefault?:boolean;overrides?:Array<{method?:string;minutes?:number}>};
  if(typeof r.minutes==="number")return r.minutes;
  if(r.useDefault===false&&r.overrides?.length===1&&r.overrides[0].method==="popup")return r.overrides[0].minutes;
}
