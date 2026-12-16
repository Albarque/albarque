"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { onChange } from "@/lib/change-events";
import { useEffect, useState } from "react";
import type { ChatMessage } from "@/lib/types";
import { updateActionSources, type SharedUpdateAction } from "@/lib/shared-update-actions";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
export function useSharedUpdateActions(messages:ChatMessage[]):{actions:SharedUpdateAction[];ready:boolean;knownMessageIds:string[];hiddenMessageIds:string[];error:boolean;refresh:()=>void} {
 const {userId}=useManagerWorkspace();
 const {updateActions}=useProductTransport();
 const ids=JSON.stringify([...new Set(messages.flatMap(updateActionSources))].sort());
 const messageIds=JSON.stringify(messages.map(message=>message.id).sort());
 const scope=ids+"|"+messageIds;
 const [state,setState]=useState<{owner:string;ids:string;messageIds:string[];actions:SharedUpdateAction[];ready:boolean;hiddenMessageIds:string[]}>();
 const [version,setVersion]=useState(0);
 useEffect(()=>{
  const refresh=()=>setVersion(v=>v+1);
  const stopChanges=onChange(["review","updates"],refresh);
  window.addEventListener("focus",refresh);
  return()=>{stopChanges();window.removeEventListener("focus",refresh);};
 },[]);
 useEffect(()=>{
  const sources=JSON.parse(ids) as string[];const publications=JSON.parse(messageIds) as string[];const controller=new AbortController();
   if (!sources.length && !publications.length) return;
  // Chunk histories while retaining one lookup for an ordinary Today card.
  void Promise.all(Array.from({length:Math.ceil(Math.max(sources.length,publications.length)/40)},(_,i)=>updateActions.actionState(sources.slice(i*40,i*40+40),publications.slice(i*40,i*40+40),controller.signal).then(response=>{if(!response.ok)throw new Error("Action state unavailable");const payload=response.value;return {actions:payload.actions??[],hiddenMessageIds:payload.hiddenMessageIds??[]};})))
   .then(results=>{if(!controller.signal.aborted)setState({owner:userId,ids:scope,messageIds:publications,actions:results.flatMap(result=>result.actions),hiddenMessageIds:results.flatMap(result=>result.hiddenMessageIds),ready:true});})
   .catch(()=>{if(!controller.signal.aborted)setState(previous=>({owner:userId,ids:scope,messageIds:previous?.owner===userId?previous.messageIds:[],actions:previous?.owner===userId?previous.actions:[],hiddenMessageIds:previous?.owner===userId?previous.hiddenMessageIds:[],ready:false}));});
  return()=>controller.abort();
 },[userId,ids,messageIds,scope,version,updateActions]);
 const empty = ids === "[]" && messageIds === "[]";
 const visible = !empty && state?.owner === userId ? state : undefined;
 const current = visible?.ids === scope ? visible : undefined;
 return { actions: visible?.actions ?? [], hiddenMessageIds: visible?.hiddenMessageIds ?? [], knownMessageIds: visible?.messageIds ?? [],
   ready: empty || Boolean(current?.ready), error: current?.ready === false, refresh: () => setVersion(v => v + 1) };
}
