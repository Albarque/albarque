import type { ChatMessage } from "./types";
import { localizedCopy } from "./preferences";
export type SharedUpdateAction = {
 id:string; proposalId:string; mutationId?:string; title:string; kind:string;
 state:"review"|"saved"|"dismissed"; sourceIds:string[]; startsAt?:string;
 object?:{objectType:string;objectId:string};
};
export function savedUpdateActionHref(action: SharedUpdateAction): string | undefined {
 if (action.state !== "saved" || !action.object) return undefined;
 const id = encodeURIComponent(action.object.objectId);
 switch (action.object.objectType) {
  case "calendar_item": return `/calendar?itemId=${id}`;
  case "project": return `/projects?project=${id}`;
  case "relationship": return `/relationships/${id}`;
  case "note": return `/knowledge?view=notes&note=${id}`;
 }
}
export function updateActionSources(message:ChatMessage):string[] {
 return [...new Set([message.calendarGap?.sourceId,message.proactive?.sourceMessageId,
  ...(message.updateThread?.sourceIds??[]),
  ...(message.todayReview?.sourceIds??[]),
  ...(message.proactive?.highlight?.sourceReferences??[]).map(s=>s.messageId),
  ...(message.updateFinding?.sources??[]).filter(s=>s.type==="email").map(s=>s.id),
 ].filter((id):id is string=>!!id))];
}
export function actionsForUpdate(message:ChatMessage,actions:SharedUpdateAction[]) {
 const sources=new Set(updateActionSources(message));
 return actions.filter(action=>action.sourceIds.some(id=>sources.has(id)) &&
  !(action.kind==="calendar" && action.startsAt && message.calendarGap?.event.startsAt && Date.parse(action.startsAt)!==Date.parse(message.calendarGap.event.startsAt)));
}
export function sharedActionLabel(action:Pick<SharedUpdateAction,"state"|"kind">,locale:string) {
 if(action.state==="dismissed")return localizedCopy(locale,"Proposal dismissed","已忽略建议","提案を非表示にしました");
 if(action.state==="review")return localizedCopy(locale,"Awaiting review","待审核","確認待ち");
 return action.kind==="calendar"?localizedCopy(locale,"Added to calendar","已添加到日历","カレンダーに追加済み")
  :localizedCopy(locale,"Action completed","已处理","対応済み");
}
/** Legacy calendar invitations belong to the action, not the news preview. Keep stored prose intact. */
export function updateNewsPreview(text:string,calendarGap:boolean) {
 if(!calendarGap)return text;
 return text.replace(/(?:Would you like me to|Shall I|Should I|Do you want me to)\s+(?:add|save|put)\b[^?]*\?\s*$/i, "").trim();
}
