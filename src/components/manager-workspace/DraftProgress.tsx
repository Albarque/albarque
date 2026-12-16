"use client";
import { useInputsChanged, useBrowserState } from "@/lib/use-render-inputs";
import { createHttpUpdateActions, type UpdateActionsTransport } from "@/lib/update-actions-client";
import { useProductTransport } from "@/lib/product-transport/context";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { NotificationSlot } from "@/components/primitives/NotificationDock";
import { X } from "lucide-react";
import { lazy, Suspense } from "react";
const UpdatesDraftWindow=lazy(()=>import("./UpdatesContextActions").then(module=>({default:module.UpdatesDraftWindow})));
import type { ProactiveDraftJob, ProactiveDraftResult } from "@/lib/proactive-draft-jobs";
async function enqueueWith(drafts:UpdateActionsTransport["draftJobs"],eventId:string):Promise<ProactiveDraftResult>{
 const response=await drafts.enqueue(eventId);if(!response.ok)throw new Error(response.error??"Could not queue this draft.");return response.value;
}
/** Without a provider (a surface rendered on its own) a draft is queued through the product routes. */
const enqueue=(eventId:string)=>enqueueWith(createHttpUpdateActions().draftJobs,eventId);
const DraftProgressContext=createContext<{jobs:ProactiveDraftJob[];makeDraft:typeof enqueue}>({jobs:[],makeDraft:enqueue});
export function useDraftProgress(){return useContext(DraftProgressContext);}
export function DraftProgressProvider({userId,children}:{userId:string;children:ReactNode}) {
 const t=useTranslations("managerConversation.updates.actions");
 const {updateActions}=useProductTransport();
 const storageKey=`albarque:draft-progress:${userId}`;
  const readHidden = () => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(stored)) return stored.filter((id): id is string => typeof id === "string");
    } catch { /* Optional preference. */ }
    return [];
  };
 const [jobs,setJobs]=useState<ProactiveDraftJob[]>([]);const [hidden,setHidden]=useBrowserState<string[]>([], readHidden);const [collapsed,setCollapsed]=useState(false);
 const [opened,setOpened]=useState<string>();const [error,setError]=useState(false);const mounted=useRef(true);
  if (useInputsChanged(storageKey)) {
    setJobs([]); setHidden(readHidden()); setOpened(undefined); setError(false);
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, [storageKey]);
 const makeDraft=useCallback(async(eventId:string)=>{const result=await enqueueWith(updateActions.draftJobs,eventId);if(mounted.current&&result.job){setJobs(current=>[result.job!,...current.filter(j=>j.messageId!==result.job!.messageId)]);setCollapsed(false);setHidden(current=>current.filter(id=>id!==result.job!.id));}return result;},[updateActions, setHidden]);
 const active=jobs.some(j=>j.status==="queued"||j.status==="running");
 useEffect(()=>{
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  const load=async()=>{try{const r=await updateActions.draftJobs.list(controller.signal);if(!r.ok)throw new Error("status");const data=r.value;if(controller.signal.aborted)return;setJobs(current=>{const rows:ProactiveDraftJob[]=data.jobs??[];const merged=new Map(current.map(j=>[j.messageId,j]));for(const j of rows){const old=merged.get(j.messageId);if(!old||Date.parse(j.updatedAt)>=Date.parse(old.updatedAt))merged.set(j.messageId,j);}return [...merged.values()];});setError(false);if(active||(data.jobs??[]).some((j:ProactiveDraftJob)=>j.status==="queued"||j.status==="running"))timer=setTimeout(()=>void load(),document.hidden?10000:2000);}catch{if(!controller.signal.aborted){setError(true);timer=setTimeout(()=>void load(),document.hidden?10000:5000);}}};
  const wake=()=>{clearTimeout(timer);void load();};void load();document.addEventListener("visibilitychange",wake);
  return()=>{controller.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",wake);};
 },[userId,active,updateActions]);
 const visible=jobs.filter(j=>!hidden.includes(j.id));
 const dismiss=()=>{const ids=[...new Set([...hidden,...visible.map(j=>j.id)])];setHidden(ids);try{localStorage.setItem(storageKey,JSON.stringify(ids.slice(-300)));}catch{/* Optional UI preference. */}};
 return <DraftProgressContext.Provider value={{jobs,makeDraft}}>{children}
 {visible.length>0?<NotificationSlot order={20}><aside className="draft-progress-panel" aria-label={t("draftProgress")}>
  <header><button type="button" className="draft-progress-heading" onClick={()=>setCollapsed(v=>!v)} aria-expanded={!collapsed}>{t("draftProgress")} ({visible.length})</button><button type="button" className="draft-progress-close" aria-label={t("hideProgress")} onClick={dismiss}><X size={16}/></button></header>
  {error?<p role="status">{t("progressDisconnected")}</p>:null}
  {!collapsed?<ul>{visible.map(job=><li key={job.id}>
   {job.subject?<strong className="draft-progress-subject">{job.subject}</strong>:null}
   <span className="draft-progress-state" role="status">{t(job.status==="queued"?"queued":job.status==="running"?"drafting":job.draftId?"draftReady":job.status==="source_changed"?"sourceChanged":"draftFailed")}</span>
   {job.status==="queued"||job.status==="running"?<div className="draft-progress-track" role="progressbar" aria-label={t("drafting")}><span/></div>:null}
   {job.draftId?<button type="button" className="om-button om-button-secondary" onClick={()=>setOpened(job.eventId)}>{t("viewDraft")}</button>:job.status==="failed"?<button type="button" className="om-button om-button-secondary" onClick={()=>void makeDraft(job.eventId).catch(()=>setError(true))}>{t("retryDraft")}</button>:job.status==="source_changed"?<UpdatesLatestEmail eventId={job.eventId}/>:null}
  </li>)}</ul>:null}
 </aside></NotificationSlot>:null}
 {opened?<Suspense fallback={<p role="status">{t("loading")}</p>}><UpdatesDraftWindow eventId={opened} onClose={()=>setOpened(undefined)}/></Suspense>:null}
 </DraftProgressContext.Provider>;
}
function UpdatesLatestEmail({eventId}:{eventId:string}){
 const t=useTranslations("managerConversation.updates.actions");const [open,setOpen]=useState(false);
 return <><button type="button" className="om-button om-button-secondary" onClick={()=>setOpen(true)}>{t("reviewLatest")}</button>{open?<Suspense fallback={<p role="status">{t("loading")}</p>}><UpdatesDraftWindow eventId={eventId} latestOnly onClose={()=>setOpen(false)}/></Suspense>:null}</>;
}
