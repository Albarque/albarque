"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { isTicketUpdate } from "@/lib/today-model";
import { localizedCopy } from "@/lib/preferences";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { UpdateLinkedText } from "./UpdateLinkedText";
import type { ChatMessage } from "@/lib/types";
export function ConnectedUpdateFinding({message,onReply,onOpen}:{message:ChatMessage;onReply:()=>void;onOpen?:(sourceId:string)=>void}){
 const { updateActions } = useProductTransport();
 const t=useTranslations("connectedFinding"),locale=useLocale();
 const [dismissed,setDismissed]=useState(message.updateFinding?.dismissed??false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [source,setSource]=useState<{title:string;body:string;changed:boolean}>();
 const dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement|null>(null);
 useEffect(()=>{if(message.updateFinding?.dismissed)setDismissed(true);},[message.updateFinding?.dismissed]);
 useEffect(()=>{if(source)dialog.current?.showModal();},[source]);
 const finding=message.updateFinding;if(!finding||dismissed)return null;
 async function dismiss(){
  setBusy(true);setError("");
  try{const r=await updateActions.findings.dismiss(finding!.id);if(!r.ok)throw new Error();setDismissed(true);}catch{setError(t("error"));}finally{setBusy(false);}
 }
 async function openSource(index:number,button:HTMLButtonElement){
  trigger.current=button;setBusy(true);setError("");
  try{const r=await updateActions.findings.source(finding!.id,index);if(!r.ok)throw new Error();setSource(r.value);}catch{setError(t("unavailable"));}finally{setBusy(false);}
 }
 return <article id={"update-"+message.id} className="message assistant updates-highlight connected-finding">
  <div className="updates-highlight-meta">{(finding.urgent || isTicketUpdate(message)) && <span className="om-today-priority">{localizedCopy(locale, "Important", "重要", "重要")}</span>}{message.createdAt?<time dateTime={message.createdAt}>{new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"}).format(new Date(message.createdAt))}</time>:null}</div>
  <div className="updates-highlight-content">
   <UpdateLinkedText text={finding.summary} links={finding.relatedLinks} placement="summary"/>{finding.significance?<UpdateLinkedText text={finding.significance} links={finding.relatedLinks} placement="significance"/>:null}{finding.nextStep?<UpdateLinkedText text={finding.nextStep} links={finding.relatedLinks} placement="nextStep"/>:null}
   <div className="connected-source-links">{finding.sources.map((s,index)=>s.quotes?.length?<button type="button" className="updates-source-link" disabled={busy} key={s.type+":"+s.id} onClick={e=>{if(onOpen&&s.type==="email")onOpen(s.id);else void openSource(index,e.currentTarget);}}>{s.title}</button>:null)}</div>
   <details><summary>{t("details")}</summary><p className="om-hint">{t("bounded")}</p>{finding.sources.some(s=>s.truncated)?<p className="om-hint">{t("truncated")}</p>:null}{finding.sources.flatMap(s=>(s.quotes??[]).map((q,i)=><blockquote key={s.id+":"+i}>{q}</blockquote>))}</details>
   <div className="connected-finding-actions"><button type="button" onClick={onReply}>{t("ask")}</button><button type="button" disabled={busy} onClick={()=>void dismiss()}>{t("dismiss")}</button></div>
   {error?<p role="alert">{error}</p>:null}
  </div>
  <DismissibleDialog ref={dialog} className="connected-source-dialog" aria-label={source?.title} onClose={()=>{setSource(undefined);trigger.current?.focus();}}>
   {source?<><h2>{source.title}</h2>{source.changed?<p>{t("unavailable")}</p>:null}<pre>{source.body}</pre><form method="dialog"><button type="submit">{(locale === "ja" ? "閉じる" : locale==="zh-CN"?"关闭":"Close")}</button></form></>:null}
  </DismissibleDialog>
 </article>;
}
