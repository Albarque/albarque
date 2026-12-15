"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import type { SuggestionValueConflict } from "@/lib/suggestion-identity";
export function SuggestionConflictReview({proposalId,updatedAt,conflicts,onSaved}:{
 proposalId:string;updatedAt:string;conflicts:SuggestionValueConflict[];onSaved:()=>void|Promise<void>;
}) {
  const { proposals } = useProductTransport();
 const interfaceLocale = useLocale(), zh=interfaceLocale.startsWith("zh"), flight=useRef(false), active=useRef(true);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const [choices,setChoices]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function save(){
  if(flight.current)return;flight.current=true;setBusy(true);setError("");
  try{await proposals.resolveIdentityConflicts(proposalId,{expectedUpdatedAt:updatedAt,choices});if(active.current)await onSaved();notifyContextualReviewChanged();}
  catch(e){setError((e as Error).message);}finally{flight.current=false;setBusy(false);}
 }
 return <section className="relationship-review-section"><h3>{(interfaceLocale === "ja" ? "保持する値を選択" : zh?"选择要保留的值":"Choose which values to keep")}</h3><p>{(interfaceLocale === "ja" ? "ソースが異なっています。各値を確認してから承認してください。" : zh?"来源中的值有冲突。请逐项选择后再批准。":"The sources disagree. Review each value before approving.")}</p>
 {conflicts.map((c,index)=><fieldset key={c.field}><legend>{zh?"字段":"Field"}: {c.field.split(".").at(-1)}</legend>{(["existing","incoming"] as const).map(choice=><label key={choice} style={{display:"block",overflowWrap:"anywhere"}}><input type="radio" name={proposalId+"-"+index} checked={choices[c.field]===choice} disabled={busy} onChange={()=>setChoices(old=>({...old,[c.field]:choice}))}/>{typeof c[choice==="existing"?"existingValue":"incomingValue"]==="string"?String(c[choice==="existing"?"existingValue":"incomingValue"]):JSON.stringify(c[choice==="existing"?"existingValue":"incomingValue"])}</label>)}</fieldset>)}
 {error?<p role="alert">{error}</p>:null}<button className="om-button om-button-secondary" disabled={busy||conflicts.some(c=>!choices[c.field])} onClick={()=>void save()}>{(interfaceLocale === "ja" ? "選択した値を保持" : zh?"保留所选值":"Keep selected values")}</button></section>;
}
