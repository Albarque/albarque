"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { useCallback, useEffect, useState } from "react";
import { EmailPreviewLink } from "@/components/manager-workspace/EmailPreviewLink";
import { useLocale } from "next-intl";
type Update={id:string;automatic:boolean;reason:string;createdAt:string;undoneAt?:string;canUndo:boolean;before:Record<string,string>;after:Record<string,string>;sources:Array<{kind:string;id:string}>};
export function ContactUpdateHistory({contactId,onChanged}:{contactId:string;onChanged:()=>void}){
  const { relationships } = useProductTransport();
 const interfaceLocale = useLocale(), zh=interfaceLocale.startsWith("zh"),[events,setEvents]=useState<Update[]>([]),[error,setError]=useState("");
  const load = useCallback(() => relationships.history.list(contactId).then(result => {
    if (!result.ok) throw new Error(result.error);
    return result.value.events;
  }), [relationships, contactId]);
  if (useInputsChanged(contactId)) { setEvents([]); setError(""); }
  useEffect(() => {
    let active = true;
    void load().then(next => { if (active) setEvents(next); }).catch(error => {
      if (active) setError(error instanceof Error ? error.message : String(error));
    });
    return () => { active = false; };
  }, [load]);
 return <section className="om-card contact-update-history"><h3>{(interfaceLocale === "ja" ? "更新履歴" : zh?"更新历史":"Update history")}</h3>{error?<p role="alert">{error}</p>:null}{!events.length&&!error?<p>{(interfaceLocale === "ja" ? "まだ更新はありません。" : zh?"尚无更新。":"No updates yet.")}</p>:null}{events.map(e=><article key={e.id}><strong>{e.automatic?(zh?"已自动更新":"Updated automatically"):(zh?"根据你的回答更新":"Updated from your answer")}</strong><p>{e.reason}</p>{["label","organization","notes","relationship_summary"].filter(k=>e.before[k]!==e.after[k]).map(k=><p key={k}>{e.before[k]?`${e.before[k]} → `:""}{e.after[k]}</p>)}<p>{e.sources.map(s=>s.kind==="email"?<EmailPreviewLink key={`${s.kind}:${s.id}`} messageId={s.id}>{zh?"来源":"Source"}</EmailPreviewLink>:<a key={`${s.kind}:${s.id}`} href={`/knowledge?view=memory&memoryView=review&memoryEntry=${encodeURIComponent(s.id)}`}>{zh?"来源":"Source"} </a>)}</p>{e.undoneAt?<p>{zh?"已撤销":"Undone"}</p>:e.canUndo?<button className="om-button om-button-secondary" onClick={async()=>{setError("");try{const r=await relationships.history.undo(contactId,e.id);if(!r.ok)throw new Error(r.error);setEvents(await load());onChanged();notifyContextualReviewChanged();}catch(e){setError(e instanceof Error?e.message:String(e));}}}>{zh?"撤销此更新":"Undo this update"}</button>:null}</article>)}</section>;
}
