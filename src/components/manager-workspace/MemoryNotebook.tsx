"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { MemoryMarkdown } from "./MemoryMarkdown";
import { ChevronDown, ChevronLeft, ChevronRight, List, Search } from "lucide-react";
import type { CanonicalMemoryEntry } from "@/lib/types";
import { emptyNotebook, foundationIds, notebookExcerpt, notebookGroups, notebookReadingGroups, type NotebookState } from "@/lib/memory-notebook";
import { SlideOver } from "@/components/primitives/SlideOver";
import { MemoryTopicActions } from "./MemoryTopicActions";
import { memoryEvidenceHref } from "@/lib/memory-evidence";
type Props = {
 userId?: string; entries: CanonicalMemoryEntry[]; notebook?: NotebookState; busy: boolean; automaticEntryIds: string[];
 highlightedEntryIds: string[]; onPatch: (id: string, patch: Record<string, unknown>, message: string) => Promise<void>;
 onReload: () => Promise<void>;
};
export function MemoryNotebook({ userId = "memory-panel", entries, notebook = emptyNotebook, busy, automaticEntryIds, highlightedEntryIds, onPatch, onReload }: Props) {
  const { memory } = useProductTransport();
 const t = useTranslations("route.memory.notebook");
 const tEmpty = useTranslations("route.memory.emptyStates");
 const [query,setQuery] = useState("");
 const [contentsOpen,setContentsOpen] = useState(false);
 const [railHidden,setRailHidden] = useState(false);
 const [expanded,setExpanded] = useState<Set<string>>(new Set());
 const [active,setActive] = useState("");
 const [error,setError] = useState("");
 const [saving,setSaving] = useState(false);
 const rootRef = useRef<HTMLDivElement>(null);
 const navigationVersion = useRef(0);
 const tocRef = useRef<HTMLElement>(null);
 const previousScroll = useRef({reading:0,contents:0});
 const [folded,setFolded] = useState<Set<string>>(new Set());
 const [openedSources,setOpenedSources] = useState<Set<string>>(new Set());
 const [preferencesReady,setPreferencesReady] = useState("");
 const preferencesKey = 'om-memory-contents:' + userId;
 useEffect(()=>{
  setPreferencesReady("");
  try {const saved=JSON.parse(localStorage.getItem(preferencesKey)||'null');
   setFolded(new Set(saved?.folded ?? []));setRailHidden(saved?.hidden===true);
  }catch{setFolded(new Set());setRailHidden(false);}
  setPreferencesReady(preferencesKey);
 },[preferencesKey]);
 useEffect(()=>{if(preferencesReady===preferencesKey)try{localStorage.setItem(preferencesKey,JSON.stringify({folded:[...folded],hidden:railHidden}));}catch{/* Navigation still works without storage. */}},[folded,railHidden,preferencesKey,preferencesReady]);
 useEffect(()=>{
  const root=rootRef.current,scroller=root?.closest<HTMLElement>('.om-main-scroll');
  if(!root || !scroller)return;
  const update=()=>{
   const rail=root.querySelector('.om-notebook-contents');if(!rail)return;
   const bounds=scroller.getBoundingClientRect();
   root.style.setProperty('--notebook-available-height',Math.max(80,bounds.bottom-Math.max(bounds.top+16,rail.getBoundingClientRect().top)-16)+'px');
  };
  let frame=0;const onScroll=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;update();});};
  update();scroller.addEventListener('scroll',onScroll,{passive:true});
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(update);observer?.observe(scroller);
  return()=>{scroller.removeEventListener('scroll',onScroll);cancelAnimationFrame(frame);observer?.disconnect();};
 },[]);
 const lastLinkedEntry = useRef("");
 const groups = useMemo(() => notebookReadingGroups(entries,notebook),[entries,notebook]);
 const canonicalGroups = useMemo(()=>notebookGroups(entries,notebook),[entries,notebook]);
 const groupAliases=useMemo(()=>{
  const aliases=new Map<string,string[]>();
  for(const original of canonicalGroups){
   if(groups.some(g=>g.id===original.id))continue;
   const owner=groups.find(g=>g.entries.some(e=>original.entries.some(source=>source.id===e.id)));
   if(owner)aliases.set(owner.id,[...(aliases.get(owner.id)??[]),original.id]);
  }
  return aliases;
 },[canonicalGroups,groups]);
 const needle = query.normalize("NFKC").toLocaleLowerCase().trim();
 const visible = useMemo(()=>groups.map(g => {
  const matches=(text:string)=>text.normalize('NFKC').toLocaleLowerCase().includes(needle);
  const selected=g.entries.filter(e=>!needle || matches(g.title+' '+e.topicTitle+' '+e.bodyMd) || g.sections?.some(s=>s.claims.some(c=>matches(s.title+' '+c.text) && c.evidence.some(source=>source.entryId===e.id))));
  return {...g,entries:selected,sections:needle?g.sections?.filter(s=>matches(g.title+' '+s.title+' '+s.claims.map(c=>c.text).join(' '))):g.sections};
 })
  .filter(g => !needle || g.entries.length),[groups,needle]);
 useEffect(()=>{
  if(!highlightedEntryIds.length)return;
  setOpenedSources(previous=>{const next=new Set(previous);for(const group of groups)if(group.entries.some(e=>highlightedEntryIds.includes(e.id)))next.add(group.id);return next;});
 },[groups,highlightedEntryIds]);
 const label = (id: string,title: string) => id === "user_profile" ? t("profile") : id === "preferences" ? t("preferences") : id === "other" ? t("other") : title;
 const closeContents = useCallback(() => setContentsOpen(false),[]);
 const jump = useCallback((id: string,group = false) => {
  const navigation=++navigationVersion.current;
  const contentsPosition=tocRef.current?.scrollTop;
  setContentsOpen(false);
  if (!group && !id.startsWith('overview:')) {
   setExpanded(previous => new Set(previous).add(id));
   const owner=groups.find(g=>g.entries.some(e=>e.id===id));
   if(owner)setOpenedSources(previous=>new Set(previous).add(owner.id));
  }
  setActive(group ? "group-"+id : id);
  if(needle && !visible.some(g=>g.entries.some(e=>e.id===id) || g.id===id || g.sections?.some(s=>id==='overview:'+g.id+'--'+s.id)))setQuery("");
  requestAnimationFrame(() => requestAnimationFrame(() => {
   if(navigation!==navigationVersion.current || !rootRef.current)return;
   const anchor = group ? 'memory-group-'+id : id.startsWith('overview:') ? 'memory-overview-'+id.slice(9) : 'memory-topic-'+id;
   const element=document.getElementById(anchor),scroller=rootRef.current?.closest<HTMLElement>('.om-main-scroll');
   const toolbar=rootRef.current.querySelector<HTMLElement>('.om-notebook-toolbar');
   const inset=16+(toolbar && getComputedStyle(toolbar).position==='sticky'?toolbar.getBoundingClientRect().height+(scroller?parseFloat(getComputedStyle(scroller).paddingTop)||0:0):0);
   if(element && scroller)scroller.scrollTo({top:scroller.scrollTop+element.getBoundingClientRect().top-scroller.getBoundingClientRect().top-inset,behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
   if(element){const url=new URL(window.location.href);url.searchParams.delete('memoryEntry');url.hash=anchor;window.history.replaceState(window.history.state,'',url.toString());element.focus({preventScroll:true});}
   if(tocRef.current && contentsPosition!==undefined)tocRef.current.scrollTop=contentsPosition;
  }));
 },[groups,needle,visible]);
 useEffect(() => {
  function navigateLink(){
   const hash=window.location.hash;
   const id=new URLSearchParams(window.location.search).get('memoryEntry') || (hash.startsWith('#memory-topic-')?hash.slice(14):hash.startsWith('#memory-entry-')?hash.slice(14):'');
   if(id && entries.some(e=>e.id===id)){lastLinkedEntry.current=id;jump(id);}
   else if(hash.startsWith('#memory-overview-') && document.getElementById(hash.slice(1))){lastLinkedEntry.current=hash;jump('overview:'+hash.slice(17));}
   else if(hash.startsWith('#memory-group-') && document.getElementById(hash.slice(1))){lastLinkedEntry.current=hash;jump(hash.slice(14),true);}
   else if(!id && !hash)lastLinkedEntry.current='loaded';
  }
  if(!lastLinkedEntry.current)navigateLink();
  window.addEventListener('hashchange',navigateLink);window.addEventListener('popstate',navigateLink);
  return()=>{window.removeEventListener('hashchange',navigateLink);window.removeEventListener('popstate',navigateLink);};
 },[entries,jump]);
 useEffect(() => {
  if (typeof IntersectionObserver === "undefined") return;
  const observer = new IntersectionObserver(records => {
   const first = records.filter(record => record.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top)[0];
   if (first) setActive(first.target.getAttribute("data-memory-location") || first.target.id.replace("memory-topic-",""));
  },{root:rootRef.current?.closest(".om-main-scroll") ?? null,rootMargin:"-15% 0px -65% 0px"});
  rootRef.current?.querySelectorAll("[data-memory-location]").forEach(el=>observer.observe(el));
  return () => observer.disconnect();
 },[entries,query,groups]);
 async function edit(edit: Record<string,unknown>) {
  setSaving(true);setError("");
  try { await memory.notebook.edit({expectedRevision:notebook.revision,edit},t("failed")); await onReload(); }
  catch(failure){setError(failure instanceof Error ? failure.message : t("failed"));}
  finally{setSaving(false);}
 }
 async function retry() {
  setSaving(true);setError("");
  try {await memory.notebook.retry(t("failed"));await onReload();}
  catch(failure){setError(failure instanceof Error ? failure.message : t("failed"));}
  finally{setSaving(false);}
 }
 const toc = (mobile=false) => <nav ref={mobile?undefined:tocRef} aria-label={t("contents")} className="om-notebook-toc">{visible.map(group => {
  const isFolded=needle?false:folded.has(group.id) || (!folded.has('open:'+group.id) && !foundationIds.includes(group.id as typeof foundationIds[number]));
  return <div key={group.id} className="om-notebook-toc-group">
   <div className="om-notebook-toc-heading"><button type="button" aria-label={t(isFolded?'expandGroup':'collapseGroup',{group:label(group.id,group.title)})} aria-expanded={!isFolded} aria-controls={(mobile?'mobile-':'')+'toc-'+group.id} onClick={()=>setFolded(previous=>{
    const next=new Set(previous);if(isFolded){next.delete(group.id);next.add('open:'+group.id);}else{next.add(group.id);next.delete('open:'+group.id);}return next;
   })}>{isFolded?<ChevronRight size={14}/>:<ChevronDown size={14}/>}</button>
   <a href={'#memory-group-'+group.id} aria-current={active==='group-'+group.id || group.entries.some(e=>e.id===active) || group.sections?.some(s=>active==='overview:'+group.id+'--'+s.id)?'location':undefined} onClick={event=>{event.preventDefault();jump(group.id,true);}}>{label(group.id,group.title)} <span>{group.entries.length}</span></a></div>
   <ul id={(mobile?'mobile-':'')+'toc-'+group.id} hidden={isFolded}>{group.sections?.length && !needle ? group.sections.map(section=><li key={section.id}><a href={'#memory-overview-'+group.id+'--'+section.id} aria-current={active==='overview:'+group.id+'--'+section.id?'location':undefined} onClick={event=>{event.preventDefault();jump('overview:'+group.id+'--'+section.id);}}>{section.title}</a></li>):group.entries.map(entry=><li key={entry.id}><a href={'#memory-topic-'+entry.id} aria-current={active===entry.id?'location':undefined} onClick={event=>{event.preventDefault();jump(entry.id);}}>{entry.topicTitle || notebookExcerpt(entry.bodyMd).slice(0,60)}</a></li>)}</ul>
  </div>;
 })}</nav>;
 return <div className="om-notebook" ref={rootRef}>
  <div className="om-notebook-toolbar">
   <button type="button" className="om-notebook-mobile-contents om-button om-button-secondary" onClick={()=>setContentsOpen(true)}><List size={16}/>{t("contents")}</button>
   <label className="om-notebook-search"><Search size={16} aria-hidden/><span className="om-sr-only">{t("search")}</span><input type="search" value={query} placeholder={t("search")} onChange={event=>{
    const navigation=++navigationVersion.current;const next=event.target.value;const scroller=rootRef.current?.closest<HTMLElement>('.om-main-scroll');
    if(!query && next)previousScroll.current={reading:scroller?.scrollTop??0,contents:tocRef.current?.scrollTop??0};setQuery(next);
    if(!next)requestAnimationFrame(()=>{if(navigation!==navigationVersion.current)return;if(scroller)scroller.scrollTop=previousScroll.current.reading;if(tocRef.current)tocRef.current.scrollTop=previousScroll.current.contents;});
   }}/></label>
  </div>
  {notebook.processing && notebook.processing.status!=="succeeded" ? <div className="om-notebook-progress" role="status">
   <span>{["failed","paused"].includes(notebook.processing.status) ? t("paused") : notebook.processing.status === "pending" ? t("waiting") : t("organizing")}</span>
   {["failed","paused"].includes(notebook.processing.status) ? <button type="button" disabled={saving} onClick={()=>void retry()}>{t("retry")}</button> : null}
  </div>:null}
  {error ? <p role="alert">{error}</p>:null}
  <div className={railHidden ? "om-notebook-layout om-notebook-layout-wide":"om-notebook-layout"}>
   <aside className="om-notebook-contents">
    <button type="button" className="om-notebook-rail-toggle" aria-label={railHidden ? t("showContents"):t("hideContents")} aria-expanded={!railHidden} onClick={()=>setRailHidden(!railHidden)}>
     {!railHidden ? t("contents"):null}{railHidden ? <ChevronRight size={16}/>:<ChevronLeft size={16}/>}
    </button>{!railHidden ? toc():null}
   </aside>
   <div className="om-notebook-pages">
    {!entries.length ? <p role="status">{tEmpty("nothingSavedTitle")}</p>:null}
    {needle && !visible.length ? <p role="status">{t("noResults")}</p>:null}
    {visible.map(group=><section key={group.id} id={"memory-group-"+group.id} tabIndex={-1} className="om-notebook-group" data-memory-location={"group-"+group.id}>
     {groupAliases.get(group.id)?.map(id=><span key={id} id={'memory-group-'+id} tabIndex={-1} aria-label={canonicalGroups.find(g=>g.id===id)?.title}/>)}
     <header><h3>{label(group.id,group.title)}</h3>
      {!foundationIds.includes(group.id as typeof foundationIds[number]) && group.id!=="other" ? <details className="om-notebook-group-options"><summary aria-label={t("groupOptions",{group:canonicalGroups.find(g=>g.id===group.id)?.title??group.title})}>⋯</summary>
       <form onSubmit={event=>{event.preventDefault();const form = new FormData(event.currentTarget);void edit({action:"rename",groupId:group.id,title:form.get("title")});}}>
        <label>{t("groupName")}<input name="title" defaultValue={canonicalGroups.find(g=>g.id===group.id)?.title??group.title} maxLength={80} required/></label><button disabled={busy||saving} type="submit">{t("save")}</button>
       </form>
       {(["up","down"] as const).map(direction=><button key={direction} type="button" disabled={saving || (direction==="up" ? [...notebook.groups].sort((a,b)=>a.position-b.position).findIndex(g=>g.id===group.id)===0:[...notebook.groups].sort((a,b)=>a.position-b.position).findIndex(g=>g.id===group.id)===notebook.groups.length-1)} onClick={()=>{
        const ids = [...notebook.groups].sort((a,b)=>a.position-b.position).map(g=>g.id);const i=ids.indexOf(group.id);const j=i+(direction==="up"?-1:1);
        if(j>=0 && j<ids.length){[ids[i],ids[j]]=[ids[j],ids[i]];void edit({action:"reorder",groupId:group.id,ids});}
       }}>{t(direction)}</button>)}
      </details>:null}
     </header>
     {!group.entries.length ? <p className="om-notebook-empty">{t("foundationEmpty")}</p>:null}
     {group.sections?.map(section=><section key={section.id} className="om-notebook-overview-section" id={'memory-overview-'+group.id+'--'+section.id} tabIndex={-1} data-memory-location={'overview:'+group.id+'--'+section.id}>
      <h4>{section.title}</h4>{section.claims.map((claim,i)=><p key={i}>{claim.text}</p>)}
     </section>)}
     {group.sections?.length ? <button className="om-notebook-source-toggle" type="button" aria-expanded={openedSources.has(group.id)} onClick={()=>setOpenedSources(previous=>{const next=new Set(previous);if(next.has(group.id))next.delete(group.id);else next.add(group.id);return next;})}>{openedSources.has(group.id)?t('hideDetails'):t('detailsSources')}</button>:null}
     <div hidden={!!group.sections?.length && !openedSources.has(group.id) && !needle} className={group.sections?.length?'om-notebook-supporting':undefined}>
     {group.entries.map(entry=>{
      const member=notebook.members.find(m=>m.entryId===entry.id && m.revision===(entry.revision??1));
      const open=expanded.has(entry.id)||highlightedEntryIds.includes(entry.id);
      return <article id={"memory-topic-"+entry.id} key={entry.id} tabIndex={-1} data-memory-location={entry.id} className={highlightedEntryIds.includes(entry.id) ? "om-notebook-entry om-memory-topic-highlighted":"om-notebook-entry"}>
       <span id={"memory-entry-"+entry.id}/>
       {entry.topicTitle !== label(group.id,group.title) || group.sections ? <h4>{entry.topicTitle || label(group.id,group.title)}</h4>:null}
       <p className="om-notebook-excerpt">{member?.summary || notebookExcerpt(entry.bodyMd)}</p>
       <details open={open} onToggle={event=>{const isOpen=event.currentTarget.open;setExpanded(previous=>{if(previous.has(entry.id)===isOpen)return previous;const next=new Set(previous);if(isOpen)next.add(entry.id);else next.delete(entry.id);return next;});}}>
        <summary>{open ? t("hideDetails"):t("showDetails")}</summary>
        {open ? <div className="om-memory-markdown"><MemoryMarkdown gfm>{entry.bodyMd}</MemoryMarkdown></div>:null}
        <details className="om-notebook-evidence"><summary>{t("sourcesActions")}</summary>
         <p>{entry.sourceLabel}</p>
         {entry.reconciliation?.sources?.map((s,i)=><blockquote key={i}><small>{memoryEvidenceHref(s) ? <a href={memoryEvidenceHref(s)}>{s.sourceLabel}</a>:s.sourceLabel}{s.observedAt ? <> — <time dateTime={s.observedAt}>{s.observedAt.slice(0,10)}</time></>:null}</small>{s.evidenceQuote ? <p>{s.evidenceQuote}</p>:null}</blockquote>)}
         <MemoryTopicActions entry={entry} automatic={automaticEntryIds.includes(entry.id)} busy={busy||saving} onPatch={onPatch}/>
         <label className="om-notebook-move">{t("moveTo")}<select value={canonicalGroups.find(g=>g.entries.some(e=>e.id===entry.id))?.id??group.id} disabled={busy||saving} onChange={event=>void edit({action:"move",entryId:entry.id,entryRevision:entry.revision??1,groupId:event.target.value})}>
          {canonicalGroups.map(g=><option key={g.id} value={g.id}>{label(g.id,g.title)}</option>)}
         </select></label>
         <a href={"?memoryView=history"}>{t("changes")}</a>
        </details>
       </details>
      </article>;
     })}</div>
    </section>)}
   </div>
  </div>
  <SlideOver open={contentsOpen} title={t("contents")} onClose={closeContents}>{toc(true)}</SlideOver>
 </div>;
}
export function NotebookHistory({ notebook, onReload }: {notebook?: NotebookState;onReload:()=>Promise<void>}) {
  const { memory } = useProductTransport();
 const t=useTranslations("route.memory.notebook");
 const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 async function undo(id:string){
  setBusy(true);setError("");
  try{await memory.notebook.undo(id,t("undoFailed"));await onReload();}
  catch(failure){setError(failure instanceof Error ? failure.message:t("undoFailed"));}
  finally{setBusy(false);}
 }
 if(!notebook?.changes?.length)return null;
 return <section className="om-notebook-history"><h3>{t("automaticChanges")}</h3>{error?<p role="alert">{error}</p>:null}
  {notebook.changes.map(change=><article key={change.id}><p>{change.reason}</p><time dateTime={change.createdAt}>{change.createdAt.slice(0,10)}</time>
   {change.undone?<span>{t("undone")}</span>:<button type="button" disabled={busy} onClick={()=>void undo(change.id)}>{t("undo")}</button>}
  </article>)}
 </section>;
}
