"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { useManagerWorkspace } from "@/components/manager-workspace/ManagerWorkspaceProvider";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Ban, ChevronRight, ExternalLink, ListFilter, Mail, MousePointer2, Search } from "lucide-react";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { inboxReturnHref, type MailingListRow, type MailingListsResponse } from "@/lib/mailing-lists";
import { mailingListCopy } from "./mailing-lists-copy";
import styles from "./mailing-lists.module.css";
import { MailingListActivityDialog } from "./MailingListActivityDialog";
export function MailingListsPage() {
  const { emailTools } = useProductTransport();
 const {userId}=useManagerWorkspace();
 const locale=useLocale(), c=mailingListCopy[locale === "ja" ? "ja" : locale === "zh-CN" ? "zh-CN" : "en"];
 const frameworkParams=useSearchParams(),params=useClientSearchParams(frameworkParams);
 const accountId=params.get("accountId") ?? "",search=params.get("q") ?? "",status=params.get("status") ?? "all",sort=params.get("sort") ?? "recent";
 const back=inboxReturnHref(params.get("returnTo"));
 const scopeKey=userId+":"+accountId;
 const [snapshot,setSnapshot]=useState<{scope:string; data:MailingListsResponse}|null>(null);
 const [error,setError]=useState(""),[revision,setRevision]=useState(0),[selected,setSelected]=useState<string[]>([]),[review,setReview]=useState(false);
 const [submissionErrors,setSubmissionErrors]=useState<{scope:string; messages:Record<string,string>} | null>(null);
 const [busy,setBusy]=useState(false),[scanBusy,setScanBusy]=useState(false),[notice,setNotice]=useState("");
 const [activity,setActivity]=useState<{scope:string;row:MailingListRow}|null>(null);
 const version=useRef(0), scope=useRef(scopeKey),dialog=useRef<HTMLDialogElement>(null),bulkButton=useRef<HTMLButtonElement>(null);
 useLayoutEffect(() => { scope.current=scopeKey; });
 const data=snapshot?.scope===scopeKey?snapshot.data:null;
 const accountOptions=data?.accounts ?? (snapshot?.scope.startsWith(userId+":")?snapshot.data.accounts:[]);
 const update=(patch:Record<string,string>)=>{
   const next=new URLSearchParams(params.toString());
   for(const [key,value] of Object.entries(patch)) if(value) next.set(key,value); else next.delete(key);
   navigateClient("/inbox/mailing-lists?"+next,{replace:true,preserveState:true});
 };
 const refresh=useCallback(()=>setRevision(v=>v+1),[]);
  if (useInputsChanged(accountId, scopeKey, revision, c.loadError, emailTools)) { setError(""); }
 useEffect(()=>{
   const controller=new AbortController(),owner=++version.current;
   void emailTools.mailingLists.list(accountId,controller.signal).then(response=>{
     if(!response.ok) throw new Error();
     const result=response.value;
     if(!controller.signal.aborted && version.current===owner) setSnapshot({scope:scopeKey,data:result});
   }).catch(()=>{if(!controller.signal.aborted && version.current===owner)setError(c.loadError);});
   return ()=>controller.abort();
 },[accountId,scopeKey,revision,c.loadError,emailTools]);
  if (useInputsChanged(scopeKey, search, status, sort)) {
    setSelected([]); setReview(false); setNotice(""); setActivity(null);
  }
 useEffect(()=>{if(!data?.scans.some(s=>s.status==="queued" || s.status==="running"))return;const timer=setTimeout(refresh,5000);return()=>clearTimeout(timer);},[data,refresh]);
 useEffect(()=>{if(review)dialog.current?.showModal();else dialog.current?.close();},[review]);
 const rows=(data?.lists ?? []).filter(row=>(!accountId || row.accountId===accountId) &&
   (!search || [row.name,row.sender,row.accountEmail,row.listId].join(" ").toLowerCase().includes(search.toLowerCase())) &&
   (status==="all" || (status==="requested"?["request_sent","confirmed"].includes(row.status):!["request_sent","confirmed"].includes(row.status))))
   .sort((a,b)=>sort==="frequent"?b.recentCount-a.recentCount || Date.parse(b.lastReceivedAt)-Date.parse(a.lastReceivedAt):Date.parse(b.lastReceivedAt)-Date.parse(a.lastReceivedAt));
 const automatic=(row:MailingListRow)=>!row.senderBlocked && ["one_click","email"].includes(row.action) && ["detected","failed"].includes(row.status);
 const eligible=rows.filter(automatic);
 const toggle=(id:string)=>setSelected(ids=>ids.includes(id)?ids.filter(v=>v!==id):ids.length<10?[...ids,id]:ids);
 async function submit(ids:string[]) {
   if(busy)return;setBusy(true);setReview(false);setNotice("");const owner=scopeKey;
   if(scope.current===owner)setSubmissionErrors(null);
   try {
     const response=await emailTools.mailingLists.act({operation:"unsubscribe",ids});
     if(!response.ok) throw new Error();
     const results=response.value.results ?? [];
     if(scope.current===owner) {
       setSubmissionErrors({scope:owner,messages:Object.fromEntries(results.flatMap(item=>item.error ? [[item.id,item.error]] : []))});
       if(results.some(item=>item.status==="failed"))setNotice(c.actionError);
     }
   } catch {if(scope.current===owner)setNotice(c.actionError);}
   finally {setBusy(false);if(scope.current===owner){setSelected([]);refresh();}}
 }
 async function confirmUnsubscribe(row:MailingListRow) {
   if(busy || !row.attempt || !window.confirm(c.confirmPrompt))return;
   setBusy(true);setNotice("");const owner=scopeKey;
   try {
     const response=await emailTools.mailingLists.act({operation:"confirm",id:row.id,attemptId:row.attempt.id,senderConfirmed:true});
     if(!response.ok)throw new Error();
   } catch {if(scope.current===owner)setNotice(c.confirmError);}
   finally {setBusy(false);if(scope.current===owner)refresh();}
 }
 async function scan() {
   if(!data || scanBusy)return;setScanBusy(true);setNotice("");const owner=scopeKey;
   try {
     const accounts=data.accounts.filter(a=>(!accountId || a.id===accountId)&&a.scanSupported&&a.status==="connected"&&a.enabled!==false);
     for(const account of accounts) {
       const response=await emailTools.mailingLists.act({operation:"scan",accountId:account.id});
       if(!response.ok)throw new Error();
     }
   } catch {if(scope.current===owner)setNotice(c.scanError);}
   finally {setScanBusy(false);if(scope.current===owner)refresh();}
 }
 async function toggleSenderBlock(row:MailingListRow) {
   const sender=row.sender.match(/<([^<>]+)>/)?.[1] ?? row.sender;
   if(busy || !window.confirm((row.senderBlocked?c.unblockPrompt:c.blockPrompt).replace("{sender}",sender)))return;
   setBusy(true);setNotice("");const owner=scopeKey;
   try {
     const response=await emailTools.mailingLists.act({operation:"block_sender",id:row.id,blocked:!row.senderBlocked});
     if(!response.ok)throw new Error();
   } catch {if(scope.current===owner)setNotice(c.blockError);}
   finally {setBusy(false);if(scope.current===owner)refresh();}
 }
 const accounts=data?.accounts.filter(a=>!accountId || a.id===accountId) ?? [];
 const scans=data?.scans.filter(s=>!accountId || s.account_id===accountId) ?? [];
 const activeScan=scans.some(s=>s.status==="queued" || s.status==="running");
 const date=(value:string)=>new Intl.DateTimeFormat(locale,{month:"short",day:"numeric",year:"numeric"}).format(new Date(value));
 return <div className={"om-main-scroll "+styles.page}>
   <Link href={{pathname:"/inbox",search:back.slice("/inbox".length)}} onClick={(event) => {
     if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
     event.preventDefault();
     navigateClient(back);
   }} className={styles.back}><ArrowLeft size={15}/>{c.back}</Link>
   <header className={styles.heading}><ListFilter size={21}/><div><h1>{c.title}</h1><p>{c.description}</p></div></header>
   <div className={styles.toolbar}>
     <label className={styles.account}><span className="om-sr-only">{c.account}</span><select className="om-select" aria-label={c.account} value={accountId} onChange={e=>update({accountId:e.target.value})}>
       <option value="">{c.allAccounts}</option>{accountOptions.map(a=><option key={a.id} value={a.id}>{a.email}</option>)}
     </select></label>
     <label className={styles.search}><Search size={15}/><input aria-label={c.search} placeholder={c.search} value={search} onChange={e=>update({q:e.target.value})}/></label>
     <select className="om-select" aria-label={c.sort} value={sort} onChange={e=>update({sort:e.target.value})}><option value="recent">{c.recent}</option><option value="frequent">{c.frequent}</option></select>
   </div>
   <div className={styles.filters}>
     <div className={styles.tabs} role="group" aria-label={c.title}>{[["all",c.all],["detected",c.detected],["requested",c.requested]].map(([value,label])=><button type="button" key={value} aria-pressed={status===value} onClick={()=>update({status:value})}>{label}</button>)}</div>
     <button type="button" className="om-button om-button-secondary" disabled={scanBusy||activeScan||!accounts.some(a=>a.scanSupported&&a.status==="connected"&&a.enabled!==false)} onClick={()=>void scan()}>{scanBusy||activeScan?c.scanning:c.scan}</button>
   </div>
   <div className={styles.coverage} aria-live="polite">
     <p>{c.coverage}</p>
     {scans.map(scan=><p key={scan.account_id}>{data?.accounts.find(a=>a.id===scan.account_id)?.email}: {scan.status==="complete"?c.scanComplete:scan.status==="failed"?c.scanFailed:c.scanning} · {scan.inspected} {c.inspected}</p>)}
     {accounts.filter(a=>a.status!=="connected" || a.enabled===false).map(a=><p key={a.id}>{a.email}: {c.reconnect} <Link href={{pathname:"/settings/account"}}>{c.settings}</Link></p>)}
     {accounts.filter(a=>!a.scanSupported).map(a=><p key={a.id}>{a.email}: {c.unavailableScan}</p>)}
   </div>
   {notice?<p role="status" className={styles.notice}>{notice}</p>:null}
   {error?<div role="alert">{error} <button className="om-button om-button-secondary" onClick={refresh}>{c.retry}</button></div>:null}
   {!data&&!error?<p role="status">{c.loading}</p>:null}
   {data?<><div className={styles.selection}>
     <label><input type="checkbox" aria-label={c.selectAll} disabled={busy||eligible.length===0} checked={eligible.length>0 && eligible.slice(0,10).every(r=>selected.includes(r.id))} onChange={e=>setSelected(e.target.checked?eligible.slice(0,10).map(r=>r.id):[])}/><span>{rows.length} {c.lists}</span></label>
     {selected.length?<><span>{selected.length} {c.selected}</span><button type="button" ref={bulkButton} className="om-button om-button-secondary" disabled={busy} onClick={()=>setReview(true)}>{c.bulk}</button></>:null}
     {eligible.length>10?<span className={styles.limit}>{c.limit}</span>:null}
   </div>
   {!rows.length?<div className={styles.empty}><h2>{c.empty}</h2><p>{data.accounts.length?c.emptyHelp:c.noAccounts}</p>{!data.accounts.length?<Link href={{pathname:"/settings/account"}}>{c.settings}</Link>:null}</div>:<div className={styles.list} aria-busy={busy}>
     <div className={styles.tableHead} aria-hidden="true"><span/><span>{c.sender}</span><span>{c.account}</span><span>{c.activity}</span><span>{c.status}</span><span>{c.action}</span></div>
     {rows.map(row=>{
       const canConfirm=row.status!=="confirmed" && row.attempt?.canConfirm;
       const fallback=row.fallbackWebsite;
       const website=fallback ?? (row.manualUrl?.startsWith("https://")?row.manualUrl:undefined);
       const confirmButton=canConfirm?<button type="button" className="om-button om-button-secondary" title={c.confirmPrompt} disabled={busy} onClick={()=>void confirmUnsubscribe(row)}>{c.recordConfirmation}</button>:null;
       const automaticButton=automatic(row)?<button type="button" className="om-button om-button-secondary" title={row.action==="email"?c.emailRequest:c.methods.one_click} disabled={busy} onClick={()=>void submit([row.id])}>{row.action==="email"?<Mail size={15} aria-hidden="true"/>:<MousePointer2 size={15} aria-hidden="true"/>}{row.status==="failed"?c.retry:c.unsubscribe}</button>:null;
       const websiteButton=(url:string)=><a className="om-button om-button-secondary" href={url} target="_blank" rel="noopener noreferrer" aria-label={c.website}><ExternalLink size={15} aria-hidden="true"/>{c.openPage}</a>;
       const hasFallback=row.status==="failed" && (fallback || row.messageId);
       return <article key={row.id} className={styles.row} data-mailing-list={row.id}>
       <label className={styles.check}><input type="checkbox" aria-label={c.select+" "+row.name+" "+row.accountEmail} disabled={busy||!automatic(row)||(!selected.includes(row.id)&&selected.length>=10)} checked={selected.includes(row.id)} onChange={()=>toggle(row.id)}/></label>
       <details className={styles.details}><summary><ChevronRight size={14} className={styles.expand}/><div className={styles.identity}><strong title={row.name}>{row.name.replace(/^["\s]+|["\s]+$/g,"")}</strong><span title={row.sender}>{row.sender.match(/<([^<>]+)>/)?.[1] ?? row.sender}</span></div></summary>
         <div className={styles.evidence}><p>{c.last}: <time dateTime={row.lastReceivedAt}>{date(row.lastReceivedAt)}</time></p><p>{row.evidence==="headers"?c.headers:c.likely}</p>{row.listId?<p>{c.listId}: {row.listId}</p>:null}
         {row.messageId?<Link href={{pathname:"/inbox",query:{accountId:row.accountId,message:row.messageId}}}>{c.view}</Link>:null}
         {row.attempt?<p>{row.attempt.method?c.methods[row.attempt.method]:c.methodMissing}</p>:null}
         {(row.status==="failed" || row.status==="unknown") && (row.attempt?.reason || row.status==="failed")?
           <p>{row.attempt?.reason==="http" && row.attempt.httpStatus?
             (row.attempt.httpStatus>=300 && row.attempt.httpStatus<400?c.redirect:c.httpResponse)+" ("+row.attempt.httpStatus+")":
             row.attempt?.reason?c.reasons[row.attempt.reason]:c.reasonMissing}</p>:null}
         {row.status==="unknown"?<p>{c.unknownHelp}</p>:null}
         {row.status==="request_sent"?<p>{c.requestNote}</p>:null}
         {row.canBlockSender && (row.action==="unavailable" || row.senderBlocked)?<p>{c.blockHelp}</p>:null}
         {row.status==="failed" || website?<div className={styles.detailActions}>{hasFallback?automaticButton:null}{confirmButton}</div>:null}
         </div>
       </details>
       <span className={styles.recipient} title={row.accountEmail}><span className={styles.mobileLabel}>{c.account}: </span><span>{row.accountEmail}</span></span>
       <div className={styles.volume} title={c.last+": "+date(row.lastReceivedAt)}><button type="button" className={styles.activityCount} aria-label={c.activityOpen.replace("{count}",String(row.recentCount)).replace("{sender}",row.name)} onClick={()=>setActivity({scope:scopeKey,row})}>{row.recentCount} {row.recentCount===1?c.emailOne:c.emailMany}</button><span className={styles.period}>{c.period}</span></div>
       <div className={styles.status}><span className={styles.badge} data-status={row.senderBlocked?"blocked":row.status} title={row.senderBlocked?c.blockHelp:row.status==="unknown"?c.unknownHelp:row.status==="request_sent"?c.requestNote:undefined}>{row.senderBlocked?c.senderBlocked:row.status==="detected"?c.active:c[row.status]}</span></div>
       <div className={styles.action}>
         {row.senderBlocked || (row.action==="unavailable" && row.canBlockSender && ["detected","failed"].includes(row.status))?
           <button type="button" className="om-button om-button-secondary" title={c.blockHelp} disabled={busy} onClick={()=>void toggleSenderBlock(row)}><Ban size={15} aria-hidden="true"/>{row.senderBlocked?c.unblockSender:c.blockSender}</button>:
           hasFallback ? fallback?websiteButton(fallback):<Link className="om-button om-button-secondary" href={{pathname:"/inbox",query:{accountId:row.accountId,message:row.messageId!}}}>{c.view}</Link> :
           row.status!=="pending" && row.status!=="confirmed" && website?websiteButton(website):
           row.status==="request_sent" || row.status==="unknown"?confirmButton:
           row.status==="pending" || row.status==="confirmed"?null:
           automatic(row)?automaticButton:
           row.manualUrl?row.action==="website"?websiteButton(row.manualUrl):<a className="om-button om-button-secondary" href={row.manualUrl}><Mail size={15} aria-hidden="true"/>{c.manual}</a>:<span>{c.noAction}</span>}
       </div>
       {!row.senderBlocked && row.status!=="confirmed" && (website || row.status==="request_sent" || row.status==="unknown")?<p className={styles.rowHelp}>{website?c.websiteHelp:c.emailHelp}</p>:null}
       {submissionErrors?.scope===scopeKey && submissionErrors.messages[row.id]?<p role="alert" className={styles.rowError}>{submissionErrors.messages[row.id]}</p>:null}
     </article>})}
   </div>}
   <div className={styles.legend}><span><ExternalLink size={14} aria-hidden="true"/>{c.externalPage}</span><span><Mail size={14} aria-hidden="true"/>{c.methods.email}</span><span><MousePointer2 size={14} aria-hidden="true"/>{c.methods.one_click}</span></div><p className={styles.footer}>{c.requestNote}</p></>:null}
   {activity?.scope===scopeKey?<MailingListActivityDialog key={scopeKey+":"+activity.row.id} row={activity.row} locale={locale} onClose={()=>setActivity(null)}/>:null}
   <DismissibleDialog ref={dialog} className={styles.dialog} aria-labelledby="mailing-review-title" onKeyDown={event=>{
       if(event.key!=="Tab")return;
       const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
       const first=buttons[0],last=buttons[buttons.length-1];
       if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
       else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
     }} onCancel={()=>setReview(false)} onClose={()=>{setReview(false);bulkButton.current?.focus();}}>
     <h2 id="mailing-review-title">{c.review}</h2><p>{c.reviewHelp}</p>
     <ul>{rows.filter(r=>selected.includes(r.id)).map(row=><li key={row.id}><strong>{row.name}</strong><span>{row.accountEmail}</span></li>)}</ul>
     <div className={styles.dialogActions}><button type="button" className="om-button om-button-secondary" autoFocus onClick={()=>setReview(false)}>{c.cancel}</button><button type="button" className="om-button om-button-primary" disabled={busy} onClick={()=>void submit(selected)}>{c.submit}</button></div>
   </DismissibleDialog>
 </div>;
}
