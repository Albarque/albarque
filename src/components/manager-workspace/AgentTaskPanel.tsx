"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { localizedCopy } from "@/lib/preferences";
import { useLocale, useTranslations } from "next-intl";
import { activeAgentTask, type AgentTask } from "@/lib/agent-execution";
import "./agent-task-panel.css";
export function AgentTaskPanel({active=true,userId,onSelectConversation,onChanged,onActiveConversations}:{active?:boolean;userId:string;conversationId?:string;onSelectConversation:(id:string)=>void;onChanged:(id:string)=>void;onActiveConversations?:(ids:string[])=>void}){
  const { workspaceOps } = useProductTransport();
 const locale=useLocale();
 const t=useTranslations("agentTasks");const [tasks,setTasks]=useState<AgentTask[]>([]);const [error,setError]=useState(false);
 const seen=useRef(new Map<string,string>());const callbacks=useRef({onChanged,onSelectConversation,onActiveConversations});
 useLayoutEffect(() => { callbacks.current={onChanged,onSelectConversation,onActiveConversations}; });
 const pageActive=useRef(active);
 useLayoutEffect(() => { pageActive.current=active; });
 const wake=useRef(()=>{});const generation=useRef(0);const tasksRef=useRef(tasks);
 useLayoutEffect(() => { tasksRef.current=tasks; });
  if (useInputsChanged(userId, workspaceOps)) { setTasks([]); setError(false); }
 useEffect(()=>{
  const current=++generation.current;let disposed=false;let loading=false;let loaded=false;let timer:ReturnType<typeof setTimeout>|undefined;
  tasksRef.current=[];callbacks.current.onActiveConversations?.([]);seen.current.clear();
  const load=async()=>{
   if(disposed||loading)return;clearTimeout(timer);
   if(loaded&&(!pageActive.current||document.hidden)&&!tasksRef.current.some(x=>activeAgentTask(x.status)))return;
   loading=true;
   try{const data=await workspaceOps.agentTasks.list();
    if(disposed||generation.current!==current)return;
    const incoming=data.tasks??[];const byId=new Map(tasksRef.current.map(row=>[row.id,row]));for(const row of incoming){const local=byId.get(row.id);if(!local||row.updatedAt>=local.updatedAt)byId.set(row.id,row);}const rows=[...byId.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,100);for(const row of rows){const old=seen.current.get(row.id);if(old&&old!==row.status&&!activeAgentTask(row.status))callbacks.current.onChanged(row.conversationId);seen.current.set(row.id,row.status);}
    tasksRef.current=rows;setTasks(rows);callbacks.current.onActiveConversations?.([...new Set(rows.filter(row=>activeAgentTask(row.status)).map(row=>row.conversationId))]);setError(false);
   }catch{if(!disposed&&generation.current===current)setError(true);}
   finally{loading=false;loaded=true;const hasActive=tasksRef.current.some(x=>activeAgentTask(x.status));if(!disposed&&(hasActive||(pageActive.current&&!document.hidden)))timer=setTimeout(()=>void load(),hasActive?3000:30000);}
  };
  wake.current=()=>void load();void load();window.addEventListener("focus",wake.current);window.addEventListener("online",wake.current);document.addEventListener("visibilitychange",wake.current);
  return()=>{disposed=true;clearTimeout(timer);window.removeEventListener("focus",wake.current);window.removeEventListener("online",wake.current);document.removeEventListener("visibilitychange",wake.current);};
 },[userId,workspaceOps]);
 useEffect(()=>{wake.current();},[active]);
 const cancel=async(id:string)=>{const current=generation.current;try{await workspaceOps.agentTasks.cancel(id);if(current===generation.current)wake.current();}catch{if(current===generation.current)setError(true);}};
 return <section className="agent-task-panel" aria-label={t("heading")}>
  <h2>{t("heading")}</h2>
  {!tasks.length && !error && <p>{localizedCopy(locale,"No one-time tasks yet.","暂无一次性任务。","単発タスクはまだありません。")}</p>}
  {error?<p role="status">{t("error")}</p>:null}
  <ul>{tasks.map(task=><li key={task.id}><button className="agent-task-title" type="button" onClick={()=>callbacks.current.onSelectConversation(task.conversationId)}>{task.title}</button><span role="status">{t("status."+task.status)}</span>{activeAgentTask(task.status)?<button type="button" disabled={task.status==="cancel_requested"} onClick={()=>void cancel(task.id)}>{t("cancel")}</button>:null}{task.error?<p>{t("needsAttention")}</p>:null}</li>)}</ul>
 </section>;
}
