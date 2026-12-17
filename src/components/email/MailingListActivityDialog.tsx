"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import type { MailingListActivity, MailingListActivityMessage, MailingListRow } from "@/lib/mailing-lists";
import type { InboxMessageBody } from "@/lib/types";
import { EmailPlainText } from "./EmailPlainText";
import { mailingListCopy } from "./mailing-lists-copy";
import styles from "./mailing-lists.module.css";
export function MailingListActivityDialog({row,locale,onClose}:{row:MailingListRow;locale:string;onClose:()=>void}) {
  const { emailTools } = useProductTransport();
  const c=mailingListCopy[locale==="ja"?"ja":locale==="zh-CN"?"zh-CN":"en"];
  const dialog=useRef<HTMLDialogElement>(null),close=useRef(onClose);
  useLayoutEffect(() => { close.current=onClose; });
  const [page,setPage]=useState<MailingListActivity|null>(null),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0);
  const [loading,setLoading]=useState(true),[error,setError]=useState(false);
  const [selected,setSelected]=useState<MailingListActivityMessage|null>(null),[body,setBody]=useState<InboxMessageBody|null>(null);
  const [bodyLoading,setBodyLoading]=useState(false),[bodyError,setBodyError]=useState(false),[bodyRevision,setBodyRevision]=useState(0);
  const readerBack=useRef<HTMLButtonElement>(null),lastSelected=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const element = dialog.current;
    element?.showModal();
    return ()=>{element?.close();if(previous?.isConnected)previous.focus();};
  },[]);
  if (useInputsChanged(row.id, offset, revision, emailTools)) { setLoading(true); setError(false); }
  useEffect(()=>{
    const controller=new AbortController();
    void emailTools.mailingLists.activity(row.id,offset,controller.signal)
      .then(response=>{if(!response.ok)throw new Error();return response.value;})
      .then(result=>{if(!controller.signal.aborted)setPage(previous=>({messages:[...new Map([...(offset?previous?.messages??[]:[]),...result.messages].map(item=>[item.id,item])).values()],nextOffset:result.nextOffset}));})
      .catch(()=>{if(!controller.signal.aborted)setError(true);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[row.id,offset,revision,emailTools]);
  if (useInputsChanged(selected, bodyRevision, emailTools)) {
    setBody(null); setBodyLoading(Boolean(selected)); setBodyError(false);
  }
  useEffect(()=>{
    if(!selected)return;
    readerBack.current?.focus();
    const controller=new AbortController();
    void emailTools.mailingLists.messageBody(selected.id,controller.signal)
      .then(response=>{if(!response.ok||!response.value.message)throw new Error();return response.value.message;})
      .then(result=>{if(!controller.signal.aborted)setBody(result);})
      .catch(()=>{if(!controller.signal.aborted)setBodyError(true);})
      .finally(()=>{if(!controller.signal.aborted)setBodyLoading(false);});
    return ()=>controller.abort();
  },[selected,bodyRevision,emailTools]);
  function back() {setSelected(null);setBody(null);setBodyError(false);requestAnimationFrame(()=>lastSelected.current?.focus());}
  const date=(value:string)=>new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"}).format(new Date(value));
  return <DismissibleDialog ref={dialog} className={styles.activityDialog} aria-labelledby="mailing-activity-title"
    onCancel={event=>{event.preventDefault();close.current();}}
    >
    <header className={styles.activityHeader}>
      <div><h2 id="mailing-activity-title">{c.activityTitle.replace("{sender}",row.name)}</h2><p>{row.accountEmail} · {c.period}</p></div>
      <button type="button" className="om-button om-button-secondary" aria-label={c.activityClose} autoFocus onClick={onClose}><X size={18}/></button>
    </header>
    <section className={styles.activityListPane} hidden={Boolean(selected)}>
      <p className={styles.activityCoverage}>{c.activityCoverage}</p>
      <div className={styles.activityScroll}>
        {page?.messages.length?<ul className={styles.activityMessages}>{page.messages.map(message=><li key={message.id}>
          <button type="button" onClick={event=>{lastSelected.current=event.currentTarget;setBody(null);setSelected(message);}}>
            <span><strong>{message.subject||c.activityNoSubject}</strong><span>{message.sender}</span><time dateTime={message.receivedAt}>{date(message.receivedAt)}</time></span><ChevronRight size={17} aria-hidden="true"/>
          </button>
        </li>)}</ul>:!loading&&!error?<p>{c.activityEmpty}</p>:null}
        {loading?<p role="status">{c.activityLoading}</p>:null}
        {error?<p role="alert">{c.activityError} <button type="button" className="om-button om-button-secondary" onClick={()=>setRevision(value=>value+1)}>{c.retry}</button></p>:null}
        {!loading&&!error&&page?.nextOffset!==undefined?<button type="button" className="om-button om-button-secondary" onClick={event=>{
          // This button goes away while loading; keep focus on the last message so Tab continues into the new ones.
          event.currentTarget.parentElement?.querySelector<HTMLElement>("li:last-child button")?.focus();
          setOffset(page.nextOffset!);
        }}>{c.activityMore}</button>:null}
      </div>
    </section>
    {selected?<section className={styles.activityReader}>
      <div className={styles.activityReaderToolbar}><button type="button" className="om-button om-button-secondary" ref={readerBack} onClick={back}><ArrowLeft size={15}/>{c.activityBack}</button></div>
      <div className={styles.activityScroll}>
        <h3>{selected.subject||c.activityNoSubject}</h3><p className={styles.activityMetadata}>{selected.sender}<br/><time dateTime={selected.receivedAt}>{date(selected.receivedAt)}</time></p>
        {bodyLoading?<p role="status">{c.activityBodyLoading}</p>:null}
        {bodyError?<p role="alert">{c.activityBodyError} <button type="button" className="om-button om-button-secondary" onClick={()=>setBodyRevision(value=>value+1)}>{c.retry}</button></p>:null}
        {body?<>{body.hasBlockedRemoteImages?<p className={styles.activityCoverage}>{c.activityImages}</p>:null}
          {/* Reviewed: bodyHtml comes from sanitizeEmailHtmlBody in the inbox projection. */}
          {/* nosemgrep: albarque-unsanitised-html */}
          {body.bodyHtml?<div className="om-email-thread-html" dangerouslySetInnerHTML={{__html:body.bodyHtml}}/>:<EmailPlainText className={styles.activityPlainBody} text={body.bodyText}/>}</>:null}
      </div>
    </section>:null}
  </DismissibleDialog>;
}
