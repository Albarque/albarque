import { calendarBlocksTime, type CalendarTimeMeaning } from "./calendar-time-meaning";
export type ScheduleEvent=CalendarTimeMeaning & {id:string;type:"calendar"|"email";version:string;title:string;startsAt:string;endsAt:string;location:string;tentative:boolean;dateInferred?:boolean;estimatedEnd?:boolean};
export type RouteEstimate={minutes:number;mode:"TRANSIT"|"DRIVE"|"WALK";provider:"Google Routes";checkedAt:string};
export type ScheduleRisk={kind:"overlap"|"buffer"|"travel"|"travel_check";first:ScheduleEvent;second:ScheduleEvent;minutes:number;route?:RouteEstimate};
export function physicalLocation(value:string){const s=value.trim();return s.length>=3&&s.length<=500&&!/https?:|\b(?:online|zoom|teams|remote|tbd|tba|to be confirmed)\b|オンライン|未定|线上|線上/i.test(s);}
function reservesScheduleTime(event: ScheduleEvent) {
 return event.type === "calendar" && !event.tentative && !event.dateInferred && calendarBlocksTime(event);
}
export function scheduleRisk(first:ScheduleEvent,second:ScheduleEvent,gap:number,route?:RouteEstimate):ScheduleRisk|undefined{
 if(!reservesScheduleTime(first)||!reservesScheduleTime(second))return;
 if(gap<0)return {kind:"overlap",first,second,minutes:Math.round((Math.min(Date.parse(first.endsAt),Date.parse(second.endsAt))-Date.parse(second.startsAt))/60000)};
 // Prefer silence to speculative conflicts: only a material, checked travel shortfall warrants a heads-up.
 if(first.estimatedEnd||second.estimatedEnd)return;
 if(!physicalLocation(first.location)||!physicalLocation(second.location)||first.location.normalize("NFKC").trim().toLowerCase()===second.location.normalize("NFKC").trim().toLowerCase())return;
 if(route?.provider==="Google Routes"&&["TRANSIT","DRIVE","WALK"].includes(route.mode)&&Number.isFinite(route.minutes)&&Number.isFinite(Date.parse(route.checkedAt))&&route.minutes-gap>=10)return {kind:"travel",first,second,minutes:Math.floor(gap),route};
}
/** Recheck persisted risks as well as new candidates when the warning policy changes. */
export function scheduleRiskStillSupported(risk:ScheduleRisk){
 const gap=(Date.parse(risk.second.startsAt)-Date.parse(risk.first.endsAt))/60000;
 return scheduleRisk(risk.first,risk.second,gap,risk.route)?.kind===risk.kind;
}
