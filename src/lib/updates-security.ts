import type { ChatMessage } from "./types";
import { localDateKey } from "./today-model";
/** Legacy highlights predate topic metadata. Only explicit security notices qualify. */
export function isSecurityHighlight(message: ChatMessage): boolean {
  const h = message.proactive?.highlight;
  if (message.role !== "assistant" || !h || h.postSendReview || h.replyAppropriate) return false;
  if (h.topic === "security") return true;
  const text = [h.summary, ...(h.sourceReferences?.map(source => source.label) ?? [])].join("\n");
  return /\b(?:security (?:notice|alert|advisory|update)|data breach|suspicious (?:login|sign.in|activity)|unauthori[sz]ed access|password reset (?:required|deadline))\b|安全(?:通知|警报|更新)|数据泄露|可疑登录|不正アクセス|セキュリティ(?:通知|警告|更新)/i.test(text);
}
/** Preserve chronology, reply anchors and the unread boundary; never cross a chat reply. */
export function groupUpdatesSecurity(messages: ChatMessage[], firstUnreadId?: string, timeZone = "UTC"): ChatMessage[][] {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const day = (message: ChatMessage) => message.createdAt && Number.isFinite(Date.parse(message.createdAt)) ? date.format(new Date(message.createdAt)) : undefined;
  const groups: ChatMessage[][] = [];
  for (const message of messages) {
    const previous = groups.at(-1);
    const last = previous?.at(-1);
    if (last && previous && previous.length < 6 && message.id !== firstUnreadId && isSecurityHighlight(message) && isSecurityHighlight(last) && day(message) && day(message) === day(last)) previous.push(message);
    else groups.push([message]);
  }
  return groups;
}
export function groupConnectedUpdates(groups:ChatMessage[][],firstUnreadId?:string, separateLocalDays = false):ChatMessage[][] {
 const result:ChatMessage[][]=[];
 for(const group of groups){
  const previous=result.at(-1),first=group[0],last=previous?.at(-1);
  if(group.length===1 && previous && previous.length<3 && previous.every(m=>m.updateFinding&&!m.updateFinding.urgent&&!m.updateFinding.dismissed)
    && first.updateFinding && !first.updateFinding.urgent && !first.updateFinding.dismissed && first.id!==firstUnreadId && last?.createdAt && first.createdAt
    && (!separateLocalDays || localDateKey(first.createdAt) === localDateKey(last.createdAt))
    && Date.parse(first.createdAt)-Date.parse(last.createdAt)>=0 && Date.parse(first.createdAt)-Date.parse(previous[0].createdAt!)<=5*60000)previous.push(first);
  else result.push([...group]);
 }
 return result;
}
