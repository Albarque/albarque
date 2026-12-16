"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { SuggestionConflictReview } from "./SuggestionConflictReview";
import { SuggestionIdentityReview } from "./SuggestionIdentityReview";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { X } from "lucide-react";
import { RelationshipSourceEvidence, relationshipPacketSources } from "./RelationshipSourceEvidence";
import { groupProposalEvidence } from "@/lib/proposal-evidence";
import type { RelationshipReview, RelationshipReviewInput } from "@/lib/relationship-review";
import { contactNames } from "@/lib/contact-names";
export function RelationshipReviewSheet({id, onClose, onApproved, onOpenEmail, suspended=false, embedded=false}: {
 id:string; onClose:()=>void; onApproved:()=>Promise<void>; onOpenEmail:(id:string)=>void; suspended?:boolean; embedded?:boolean;
}) {
  const { proposals } = useProductTransport();
 const locale=useLocale(), zh=locale.startsWith("zh");
 const [review,setReview]=useState<RelationshipReview|null>(null);
 const [edits,setEdits]=useState<RelationshipReviewInput["edits"]>({});
 const [editing,setEditing]=useState<string|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [refreshRequired,setRefreshRequired]=useState(false);
 const sheet=useRef<HTMLElement>(null),closeButton=useRef<HTMLButtonElement>(null),inFlight=useRef(false),sequence=useRef(0),active=useRef(true);
 const load=useCallback(async(reconcile=false)=>{
  const seq=++sequence.current;setLoading(true);
  try {if(reconcile)await proposals.suggestionGroups.reconcile();const next=await proposals.relationshipReview.read(id);if(active.current&&sequence.current===seq){setEdits(previous=>{const mapped:typeof previous={};for(const [key,value] of Object.entries(previous))mapped[next.mutationRedirects?.[key]??key]={...value,...mapped[next.mutationRedirects?.[key]??key]};return mapped;});setReview(next);setRefreshRequired(false);setError("");}}
  catch(e){if(active.current&&sequence.current===seq)setError((e as Error).message);}
  finally{if(active.current&&sequence.current===seq)setLoading(false);}
 },[id,proposals]);
  if (useInputsChanged(load)) {
    setReview(null); setEdits({}); setEditing(null); setLoading(true);
  }
  useEffect(() => {
    active.current = true;
    void load();
    return () => { active.current = false; };
  }, [load]);
 useEffect(()=>{
  if(suspended || embedded)return;
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;closeButton.current?.focus();
  const key=(e:KeyboardEvent)=>{
   if(e.key==="Escape"&&!inFlight.current){e.preventDefault();onClose();}
   if(e.key!=="Tab")return;
   const nodes=Array.from(sheet.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input,select,textarea,[tabindex="0"]')??[]);
   if(!nodes.length)return;
   if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes.at(-1)?.focus();}
   else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0].focus();}
  };document.addEventListener("keydown",key);return()=>{document.removeEventListener("keydown",key);previous?.focus();};
 },[onClose,suspended,embedded]);
 const mutations=review?.packets.flatMap(p=>p.mutations)??[];
 const identityGroups=Array.from(new Map((review?.packets??[]).filter(p=>p.duplicateGroup).map(p=>[p.duplicateGroup!.id,p.duplicateGroup!])).values());
 const groupSources=identityGroups.flatMap(g=>g.members.flatMap(m=>(m.sources??[]).map(s=>({...s,type:s.emailMessageId?"email" as const:s.sourceKey.startsWith("memory:")?"note" as const:"chat" as const,relation:"evidence" as const}))));
 const evidence=groupProposalEvidence([...(review?.packets.flatMap(p=>p.proposalSources??[])??[]),...groupSources],review?.packets.flatMap(p=>p.fieldEvidence??[])??[]);
 // Quotations are shared across fields; preserve every field/value in the review payload.
 const orderedFields=[...(review?.packets.filter(p=>p.id===id)??[]),...(review?.packets.filter(p=>p.id!==id)??[])].flatMap(p=>p.fieldEvidence??[]);
 const groupExcerpts=identityGroups.flatMap(g=>g.members.flatMap(m=>(m.evidence??[]).map((excerpt,i)=>({id:g.id+":"+m.id+":"+i,excerpt}))));
 const excerpts=[...new Map([...orderedFields,...groupExcerpts].map(e=>[e.excerpt.trim().replace(/\s+/g," "),e])).values()];
 const mutationName=(ref:string)=>{
  const mutation=mutations.find(m=>ref===`mutation:${m.id}`||ref===`pending:${m.id}`);
  return mutation?edits[mutation.id]?.label??mutation.contact?.label:review?.contacts.find(c=>c.id===(review.contactReferences?.[ref.replace(/^(mutation|pending):/,"")]??ref))?.label;
 };
 async function approve(){
  if(!review||inFlight.current||refreshRequired||review.blockedReason||editing)return;
  inFlight.current=true;setBusy(true);setError("");
  try {
   await proposals.relationshipReview.approve(id,{packets:review.packets.map(p=>({id:p.id,updatedAt:p.updatedAt,selectedMutationIds:p.mutations.map(m=>m.id),requiredProposalIds:(p.proposalDependencies??[]).filter(d=>d.relation==="requires").map(d=>d.dependsOnProposalId)})),edits:Object.fromEntries(Object.entries(edits).filter(([key])=>mutations.some(m=>m.id===key)))});
   if(active.current)await onApproved();
  }catch(e){if(active.current){setError((e as Error).message);setRefreshRequired(true);}}
  finally{inFlight.current=false;if(active.current)setBusy(false);}
 }
 const text=(en:string,cn:string)=>zh?cn:en;
 const section=(mid:string,title:string,values:Record<string,string>,labels:Record<string,string>,content:React.ReactNode)=>{
  const fields={...values,...edits[mid]};
  return <section className="relationship-review-section" key={mid}>
   <div className="relationship-review-section-heading"><h3>{title}</h3><button type="button" className="om-button om-button-ghost" disabled={busy||loading||editing!==null&&editing!==mid} onClick={()=>setEditing(mid)}>{text("Edit","编辑")}</button></div>
   {editing===mid?<form onSubmit={e=>{e.preventDefault();setEditing(null);}}>
    {Object.entries(labels).map(([key,label])=><label key={key}>{label}{key==="status"?<select className="om-input" aria-label={label} value={fields[key]} onChange={e=>setEdits(v=>({...v,[mid]:{...v[mid],[key]:e.target.value}}))}><option value="current">{text("Current","当前")}</option><option value="former">{text("Former","曾任")}</option></select>:<input className="om-input" required={key==="label"} type={key==="email"?"email":"text"} maxLength={key==="label"?240:2000} value={fields[key]??""} onChange={e=>setEdits(v=>({...v,[mid]:{...v[mid],[key]:e.target.value}}))}/>}</label>)}
    <button className="om-button om-button-secondary">{text("Done","完成")}</button>
   </form>:content}
  </section>;
 };
 return <div hidden={suspended} inert={suspended}>
  {!embedded ? <div className="om-sheet-overlay om-proposal-sheet-overlay" aria-hidden="true" onClick={()=>{if(!busy)onClose();}}/> : null}
  <aside ref={sheet} className={`om-sheet om-proposal-sheet om-proposal-review-sheet relationship-review-sheet${embedded ? " om-embedded-review" : ""}`} role={embedded ? undefined : "dialog"} aria-modal={embedded ? undefined : true} aria-labelledby="relationship-review-title" aria-busy={loading||busy}>
   <header className="om-sheet-header om-proposal-sheet-header"><div><h2 id="relationship-review-title">{text("Review relationship","审核关系")}</h2><p className="quiet">{text("Person, organization & affiliation","联系人、机构与任职关系")}</p></div>{!embedded ? <button ref={closeButton} className="om-icon-button" aria-label={text("Close","关闭")} disabled={busy} onClick={onClose}><X size={20}/></button> : null}</header>
   <div className="om-sheet-body om-proposal-sheet-body">
    {loading?<p role="status">{text("Loading review…","正在加载…")}</p>:null}
    {identityGroups.map(group=><SuggestionIdentityReview key={group.id} group={group} showSources={false} onRefresh={()=>load(true)} onOpenEmail={onOpenEmail} onDecided={async()=>{await load();}}/>)}
    {review?.packets.filter(p=>p.identityConflicts?.length).map(p=><SuggestionConflictReview key={p.id} proposalId={p.id} updatedAt={p.updatedAt} conflicts={p.identityConflicts!} onSaved={()=>load()}/>)}
    {mutations.filter(m=>m.kind==="create_contact").sort((a,b)=>Number(a.contact?.entityType==="organization")-Number(b.contact?.entityType==="organization")).map(m=>{
     const c={...m.contact,...edits[m.id]},localizedLabels={...m.contact?.localizedLabels};
     for(const [key,value] of Object.entries(edits[m.id]??{}))if(key.startsWith("localizedLabels."))localizedLabels[key.slice(16)]=value;
     const names=contactNames({label:c.label??"",localizedLabels},locale);
     const alternateValues=Object.fromEntries(Object.entries(m.contact?.localizedLabels??{}).map(([language,name])=>["localizedLabels."+language,name]));
     const alternateLabels=Object.fromEntries(Object.keys(m.contact?.localizedLabels??{}).map(language=>["localizedLabels."+language,text("Name","姓名")+" ("+language+")"]));
     return section(m.id,text(c.entityType==="organization"?"Organization":"Person",c.entityType==="organization"?"机构":"联系人"),{label:m.contact?.label??"",email:m.contact?.email??"",relationshipSummary:m.contact?.relationshipSummary??"",...alternateValues},{...alternateLabels,label:text("Name","名称"),email:text("Email","邮箱"),relationshipSummary:text("Relationship context","关系背景")},<><p className="relationship-review-name">{names.primary}</p>{names.secondary.map(n=><p className="quiet" key={n}>{n}</p>)}{c.email?<p>{c.email}</p>:null}{c.relationshipSummary?<p>{c.relationshipSummary}</p>:null}{m.contact?.organizationParentName?<p className="quiet">{m.contact.organizationParentName}</p>:null}</>);
    })}
    {review?.contacts.map(c=><section key={c.id} className="relationship-review-section"><h3>{text(c.entityType==="organization"?"Organization":"Person",c.entityType==="organization"?"机构":"联系人")} <span className="quiet">{text("Already saved","已保存")}</span></h3><a href={`/relationships/${c.id}`}>{contactNames(c,locale).primary}</a></section>)}
    {mutations.filter(m=>m.kind==="create_affiliation").map(m=>{
     const a=m.affiliation as {personId?:string;organizationId?:string;title?:string;department?:string;status?:string}|undefined;const fields={title:a?.title??"",department:a?.department??"",status:a?.status??"current",...edits[m.id]};
     return section(m.id,text("Affiliation","任职关系"),{title:a?.title??"",department:a?.department??"",status:a?.status??"current"},{title:text("Role","职务"),department:text("Department","部门"),status:text("Status","状态")},<><div className="relationship-review-connection"><p>{mutationName(a?.personId??"")??text("Person unavailable","联系人不可用")}</p><p>{mutationName(a?.organizationId??"")??text("Organization unavailable","机构不可用")}</p></div><dl className="relationship-review-details"><dt>{text("Status","状态")}</dt><dd>{fields.status==="former"?text("Former","曾任"):text("Current","当前")}</dd><dt>{text("Role","职务")}</dt><dd>{fields.title||text("Not specified","未指定")}</dd>{fields.department?<><dt>{text("Department","部门")}</dt><dd>{fields.department}</dd></>:null}{a && "startsAt" in a && a.startsAt ? <><dt>{text("From","开始日期")}</dt><dd>{String(a.startsAt)}</dd></>:null}{a && "endsAt" in a && a.endsAt ? <><dt>{text("Until","结束日期")}</dt><dd>{String(a.endsAt)}</dd></>:null}</dl></>);
    })}
    {embedded ? <RelationshipSourceEvidence
     sources={[...(review?.packets.flatMap(relationshipPacketSources) ?? []), ...groupSources]}
     fields={orderedFields}
     excerpts={[...groupExcerpts.map(item=>item.excerpt), ...mutations.flatMap(mutation=>mutation.evidence??[])]}
     onOpenEmail={onOpenEmail}
    /> : evidence.sources.length||excerpts.length?<section className="relationship-review-section"><h3>{text("Sources","来源")}</h3>{evidence.sources.map(({source:s})=><p key={s.id}>{s.emailMessageId?<button className="om-button om-button-ghost" onClick={()=>onOpenEmail(s.emailMessageId!)}>{s.label}</button>:s.sourceKey.startsWith("memory:")&&s.sourceId?<a href={`/knowledge?view=memory&memoryView=review&memoryEntry=${encodeURIComponent(s.sourceId)}`}>{s.label}</a>:s.label}</p>)}{excerpts[0]?<blockquote>{excerpts[0].excerpt}</blockquote>:null}{excerpts.length>1?<details><summary>{text("More source evidence","更多来源证据")}</summary>{excerpts.slice(1).map(e=><blockquote key={e.id}>{e.excerpt}</blockquote>)}</details>:null}</section>:null}
    {review?.blockedReason?<p role="alert">{text(review.blockedReason,"相关建议需要澄清或已变更，请先解决后再批准。")}</p>:null}
    {error?<p role="alert">{zh?"审核未完成。请刷新后重试；所有修改仍保留。":error}</p>:null}
    {(refreshRequired||!review&&!loading)?<button className="om-button om-button-secondary" disabled={busy||loading} onClick={()=>void load(true)}>{text("Refresh review","刷新审核")}</button>:null}
   </div>
   <footer className="om-sheet-footer om-proposal-sheet-footer relationship-review-footer"><p className="quiet">{text("All changes save together.","所有修改将一起保存。")}</p><div><button className="om-button om-button-secondary" disabled={busy} onClick={onClose}>{text("Cancel","取消")}</button><button className="om-button om-button-primary" disabled={busy||loading||!review||!!review.blockedReason||!!editing||refreshRequired||!mutations.length} onClick={()=>void approve()}>{busy?text("Approving…","正在批准…"):text(`Approve all ${mutations.length}`,`批准全部 ${mutations.length} 项`)}</button></div></footer>
  </aside>
 </div>;
}
