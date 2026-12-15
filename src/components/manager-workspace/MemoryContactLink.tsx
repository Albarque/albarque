"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { startBackoffPolling } from "@/lib/visible-polling";
import { contextualReviewChangedEvent } from "@/lib/contextual-review-events";
import { createContext, useContext, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { reviewHref } from "@/lib/contextual-review";
type Links=Record<string,Array<{proposalId?:string;contactId?:string;state?:"pending"|"dismissed"}>>;
const MemoryLinksContext=createContext<Links>({});
export function MemoryContactLinksProvider({entryIds,children}:{entryIds:string[];children:React.ReactNode}) {
  const { memory } = useProductTransport();
 const [links,setLinks]=useState<Links>({});const [error,setError]=useState("");
 const key=entryIds.join(":");
 useEffect(()=>{let live=true;const load=async()=>{try{const r=await memory.contactLinks.list();if(!r.ok)throw new Error(r.error??"Could not load contact suggestions.");if(live){setLinks(r.value.links??{});setError("");}}catch(e){if(live)setError(e instanceof Error?e.message:String(e));}};
 void memory.contactLinks.prepare().then(r=>{if(!r.ok)throw new Error("Could not prepare contact suggestions.");return load();}).catch(e=>{if(live)setError(e.message);});
 const changed=()=>void load();window.addEventListener(contextualReviewChangedEvent,changed);const stopPolling=startBackoffPolling(30000,changed);return()=>{live=false;stopPolling();window.removeEventListener(contextualReviewChangedEvent,changed);};},[key,memory]);
 return <MemoryLinksContext.Provider value={links}>{error?<p role="alert">{error}</p>:null}{children}</MemoryLinksContext.Provider>;
}
export function MemoryContactLink({entryId}:{entryId:string}) {
 const zh=useLocale().startsWith("zh");const links=useContext(MemoryLinksContext);
 return <div className="memory-contact-link">{links[entryId]?.map((l,i)=><Link key={i} href={(l.contactId?`/relationships/${l.contactId}`:reviewHref("relationships",l.proposalId!)+(l.state==="dismissed"?"&reviewView=history":"")) as never}>{l.contactId?(zh?"查看联系人":"View contact"):l.state==="dismissed"?(zh?"已忽略联系人建议 · 历史":"Contact suggestion dismissed · History"):(zh?"联系人建议 · 在人脉中查看":"Contact proposal · Review in Relationships")}</Link>)}</div>;
}
