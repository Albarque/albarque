"use client";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { navigateClient } from "@/lib/client-navigation";
import { reviewHref } from "@/lib/contextual-review";
import type { ChatMessage } from "@/lib/types";
import "./chat-saved-context.css";
/** Small receipts remain attached to the saved assistant message across navigation/reload. */
export function ChatSavedContext({message}:{message:ChatMessage}) {
 const locale=useLocale();
 if(!message.calendarReceipt&&!message.personProposal)return null;
 return <div className="om-chat-saved-context">
  {message.calendarReceipt?.items.map(item=><article className="om-chat-saved-card" key={item.id}>
   <strong>{item.title}</strong>
   <span>{new Intl.DateTimeFormat(locale,{month:"short",day:"numeric",...(item.allDay?{timeZone:"UTC"}:{})}).format(new Date(item.startsAt))}</span>
   <span>{item.allDay?(message.calendarReceipt?.timeUnspecified?localizedCopy(locale,"All day · time not set","全天 · 时间未定","終日・時刻未定"):localizedCopy(locale,"All day","全天","終日")):new Intl.DateTimeFormat(locale,{hour:"numeric",minute:"2-digit"}).format(new Date(item.startsAt))}</span>
   <span>{item.location?.trim()||localizedCopy(locale,"Location not set","地点未定","場所未定")}</span>
   <button type="button" className="om-button om-button-quiet" onClick={()=>navigateClient(`/calendar?${new URLSearchParams({itemId:item.id,date:item.startsAt.slice(0,10)})}`)}>{localizedCopy(locale,"Open event","打开日程","予定を開く")}</button>
  </article>)}
  {message.personProposal?<article className="om-chat-saved-card"><strong>{message.personProposal.label}</strong><span>{localizedCopy(locale,"Person-card suggestion","人物卡片建议","人物カードの提案")}</span><button type="button" className="om-button om-button-quiet" onClick={()=>navigateClient(reviewHref("relationships",message.personProposal!.id))}>{localizedCopy(locale,"Review person card","审核人物卡片","人物カードを確認")}</button></article>:null}
 </div>;
}
