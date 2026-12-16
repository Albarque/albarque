"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { SuggestedTodosReview } from "./SuggestedTodosReview";
import { CalendarProposalColor } from "./CalendarProposalColor";
import { ContactProposalFields } from "./ContactProposalFields";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { BookOpen, Building2, CalendarPlus, CheckSquare, ChevronRight, FileText, FolderPlus, Inbox, Mail, Sparkles, UserPlus, X } from "lucide-react";
import { EmailDraftCard } from "@/components/manager-desk/email-draft-card";
import { SafeMessageMarkdown } from "./BriefingReport";
import { proactiveMutationData, zonedDateTimeInput, zonedDateTimeISO, type ProactiveAction, type ProactiveActionState } from "@/lib/proactive-actions";
import type { PendingEmailDraft, WorkspaceContact } from "@/lib/types";
import type { DraftRecipientUpdate } from "@/lib/email-draft-recipients";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { useDraftProgress } from "./DraftProgress";
import { EmailSourcePreviewSheet } from "./EmailSourcePreviewSheet";
import { knowledgeReviewRevisions } from "@/lib/memory-reconciliation";
import { contactEmails } from "@/lib/contact-emails";
import { useQueuedDraftSend, type QueuedDraftSendResult } from "@/components/email/use-queued-draft-send";
export type { Prepared } from "@/lib/update-actions-client";
import type { Prepared } from "@/lib/update-actions-client";
import { updatesActionsPollDelay } from "@/lib/client/updates-actions-poll";
export function UpdatesContextActions({eventId, hideCalendar = false}:{eventId:string;hideCalendar?:boolean}) {
  const { workspaceOps } = useProductTransport();
  const { updateActions } = useProductTransport();
 const [reviewGroup,setReviewGroup]=useState<"task"|"calendar">();const [savingTodos,setSavingTodos]=useState(false);
 const progress=useDraftProgress();
 const [queueing,setQueueing]=useState(false);const [latestEmail,setLatestEmail]=useState<string>();
 const manager=useManagerWorkspace();
 const queuedSend=useQueuedDraftSend();const tSend=useTranslations("emailSend");
 const t=useTranslations("managerConversation.updates.actions");const tUpdates=useTranslations("managerConversation.updates");
 const [state,setState]=useState<ProactiveActionState>();const [error,setError]=useState("");const [opened,setOpened]=useState<ProactiveAction>();const [prepared,setPrepared]=useState<Prepared>();const [loading,setLoading]=useState(false);const [stillPreparingFor,setStillPreparingFor]=useState<string>();const request=useRef<AbortController|undefined>(undefined);
  const refresh = useCallback((signal?: AbortSignal) => updateActions.state(eventId, signal).then(result => {
    if (!result.ok) throw new Error(result.error ?? t("error"));
    if (!signal?.aborted) setState(result.value);
  }), [eventId, t, updateActions]);
 useEffect(()=>{const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;const startedAt=Date.now();
  const load=async()=>{try{const r=await updateActions.state(eventId,controller.signal);if(!r.ok)throw new Error(r.error??t("error"));const p=r.value;if(controller.signal.aborted)return;setState(p);if(["pending","running"].includes(p.status)){const delay=updatesActionsPollDelay(Date.now()-startedAt);if(delay===null)setStillPreparingFor(eventId);else{setStillPreparingFor(undefined);timer=setTimeout(()=>void load(),delay);}}else setStillPreparingFor(undefined);}catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:t("error"));}};void load();return()=>{controller.abort();clearTimeout(timer);};
 },[eventId,t,updateActions]);
 const close=useCallback(()=>{request.current?.abort();setOpened(undefined);setPrepared(undefined);setLoading(false);},[]);
 useEffect(()=>()=>request.current?.abort(),[]);
 async function open(action:ProactiveAction){
 if(action.kind==="reply"&&action.state==="review"){
  if(action.sourceChanged){setLatestEmail(action.latestMessageId);return;}
  if(queueing||progress.jobs.some(j=>j.messageId===action.draftJob?.messageId&&["queued","running"].includes(j.status)))return;
  setQueueing(true);setError("");try{const result=await progress.makeDraft(eventId);if(result.draftId)await refresh();}catch(e){setError(e instanceof Error?e.message:t("error"));}finally{setQueueing(false);}return;
 }
 request.current?.abort();const controller=new AbortController();request.current=controller;setOpened(action);setPrepared(undefined);setError("");setLoading(true);try{const r=await updateActions.prepare(eventId,action.id,controller.signal);if(!r.ok)throw new Error(r.error??t("error"));if(!controller.signal.aborted)setPrepared(r.value);}catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:t("error"));}finally{if(!controller.signal.aborted)setLoading(false);}}
 const job=progress.jobs.find(j=>j.eventId===eventId)??state?.actions.find(a=>a.kind==="reply")?.draftJob;const preparing=queueing||job?.status==="queued"||job?.status==="running";
  useEffect(() => {
    if (!job?.draftId && job?.status !== "source_changed") return;
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [job?.draftId, job?.status, refresh]);
 const replySending=(a:ProactiveAction)=>a.kind==="reply"&&Boolean(a.draftId)&&queuedSend.isSending(a.draftId!);
 const label=(a:ProactiveAction)=>replySending(a)?tSend("cardSending"):a.kind==="reply"?t(a.state==="saved"?"viewReply":a.state==="draft"?"viewDraft":preparing?"drafting":a.sourceChanged?"reviewLatest":"makeDraft"):t(`${a.state==="saved"?"view":a.operation==="update"?"update":"add"}.${a.kind}`);
 const createTasks=state?.actions.filter(a=>a.kind==="task"&&a.operation!=="update")??[];
 const pendingTasks=createTasks.filter(a=>a.state==="review");
 const grouped=createTasks.length>1&&pendingTasks.length>0;
 const pendingCalendar=hideCalendar ? [] : state?.actions.filter(a=>a.kind==="calendar"&&a.state==="review")??[];
 const calendarGrouped=pendingCalendar.length>1;
 const visibleActions=(state?.actions??[]).filter(a=>(!hideCalendar||a.kind!=="calendar")&&(!grouped||!pendingTasks.includes(a))&&(!calendarGrouped||!pendingCalendar.includes(a)));
 const buttons:React.ReactNode[]=visibleActions.map(a=><button type="button" className="om-button om-button-secondary" key={a.id} disabled={a.kind==="reply"&&a.state==="review"&&preparing||replySending(a)} title={a.title||undefined} onClick={()=>void open(a)}>{label(a)}</button>);
 if(grouped)buttons.splice(Math.max(0,(state?.actions??[]).findIndex(a=>pendingTasks.includes(a))),0,<button type="button" className="om-button om-button-secondary" key="suggested-todos" onClick={()=>setReviewGroup("task")}>{t("reviewTodos",{count:pendingTasks.length})}</button>);
 if(calendarGrouped)buttons.unshift(<button type="button" className="om-button om-button-secondary" key="calendar-revision" onClick={()=>setReviewGroup("calendar")}>{t("reviewCalendar",{count:pendingCalendar.length})}</button>);
 const groupActions=reviewGroup==="calendar"?pendingCalendar:pendingTasks;
 return <div className="updates-context-actions">
  {buttons.slice(0,3)}
  {buttons.length>3?<details className="updates-more-actions"><summary>{t("more")}</summary><div>{buttons.slice(3)}</div></details>:null}
  {reviewGroup?createPortal(<ActionWindow title={t(reviewGroup==="calendar"?"reviewCalendar":"reviewTodos",{count:groupActions.length})} onClose={()=>{if(!savingTodos)setReviewGroup(undefined);}}><SuggestedTodosReview kind={reviewGroup} actions={groupActions} eventId={eventId} onBusyChange={setSavingTodos} onCancel={()=>setReviewGroup(undefined)} onReview={a=>{setReviewGroup(undefined);void open(a);}} onChanged={async()=>{await refresh();const {workspace}=await workspaceOps.workspace.get<typeof manager.workspace>();if(workspace)manager.updateWorkspaceState(current=>({...current,tasks:workspace.tasks,calendarItems:workspace.calendarItems}));}} onDone={()=>setReviewGroup(undefined)}/></ActionWindow>,document.body):null}
  {!opened&&error?<span role="alert">{error}</span>:null}
  {state?.waitingForModel?<span role="status" className="quiet">{t("waitingForModel")}</span>:null}
  {stillPreparingFor===eventId?<span role="status" className="quiet">{tUpdates("actionsStillPreparing")}</span>:null}
  {state?.status==="dead_lettered"&&!state.actions.length?<span className="quiet">{t("unavailable")}</span>:null}
  {latestEmail?createPortal(<ActionWindow title={t("reviewLatest")} onClose={()=>setLatestEmail(undefined)}><EmailSourcePreviewSheet emailId={latestEmail} embedded onBack={()=>setLatestEmail(undefined)}/></ActionWindow>,document.body):null}
  {opened?createPortal(<ActionWindow title={label(opened)} onClose={close} kind={opened.kind} saved={opened.state==="saved"}>{loading?<p className="updates-action-status" role="status">{t("loading")}</p>:prepared?<ActionReview key={opened.id} prepared={prepared} eventId={eventId} sendDraft={(id,body)=>queuedSend.send(id,undefined,body,()=>void refresh().catch(()=>{}))} onCancel={close} onSaved={async()=>{await refresh();const {workspace}=await workspaceOps.workspace.get<typeof manager.workspace>();if(workspace)manager.updateWorkspaceState(current=>({...current,contacts:workspace.contacts,tasks:workspace.tasks,plans:workspace.plans,calendarItems:workspace.calendarItems,notes:workspace.notes,emailDrafts:workspace.emailDrafts}));}} onDone={async()=>{await refresh();close();const {workspace}=await workspaceOps.workspace.get<typeof manager.workspace>();if(workspace)manager.updateWorkspaceState(current=>({...current,contacts:workspace.contacts,tasks:workspace.tasks,plans:workspace.plans,calendarItems:workspace.calendarItems,notes:workspace.notes,emailDrafts:workspace.emailDrafts}));}}/>:null}{error?<p className="updates-action-status" role="alert">{error}</p>:null}</ActionWindow>,document.body):null}
 </div>;
}
export function UpdatesDraftWindow({eventId,onClose,latestOnly=false}:{eventId:string;onClose:()=>void;latestOnly?:boolean}) {
  const { updateActions } = useProductTransport();
 const t=useTranslations("managerConversation.updates.actions");const [prepared,setPrepared]=useState<Prepared>();const [error,setError]=useState("");const [latest,setLatest]=useState<string>();
 useEffect(()=>{const c=new AbortController();const load=async()=>{try{
  const r=latestOnly?await updateActions.state(eventId,c.signal):await updateActions.prepare(eventId,"reply",c.signal);
  if(!r.ok)throw new Error(r.error??t("error"));const p=r.value as ProactiveActionState&Prepared;if(c.signal.aborted)return;
  if(latestOnly){const id=p.latestMessageId??p.actions?.find((a:ProactiveAction)=>a.kind==="reply")?.latestMessageId;if(!id)throw new Error(t("sourceChanged"));setLatest(id);}else setPrepared(p);
 }catch(e){if(!c.signal.aborted)setError(e instanceof Error?e.message:t("error"));}};void load();return()=>c.abort();},[eventId,latestOnly,t,updateActions]);
 if(latest)return createPortal(<EmailSourcePreviewSheet emailId={latest} onBack={onClose} closeLabel={t("close")}/>,document.body);
 return createPortal(<ActionWindow title={t(latestOnly?"reviewLatest":"viewDraft")} onClose={onClose} kind="reply">{error?<p role="alert">{error}</p>:prepared?<ActionReview prepared={prepared} eventId={eventId} onDone={async()=>onClose()}/>:<p className="updates-action-status" role="status">{t("loading")}</p>}</ActionWindow>,document.body);
}
function ActionWindow({title,onClose,children,kind,saved=false}:{title:string;onClose:()=>void;children:React.ReactNode;kind?:ProactiveAction["kind"];saved?:boolean}) {
 const t=useTranslations("managerConversation.updates.actions");const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;const overflow=document.body.style.overflow;const dialog=ref.current;document.body.style.overflow="hidden";dialog?.showModal();return()=>{dialog?.close();document.body.style.overflow=overflow;previous?.focus();};},[]);
 return <DismissibleDialog ref={ref} className={`updates-action-dialog updates-review-dialog${kind==="contact"?" updates-relationship-dialog":""}`} data-kind={kind} onCancel={e=>{e.preventDefault();onClose();}} aria-label={title}>
  <header><div><h2>{title}</h2>{kind?<p className="updates-review-subtitle">{t(saved&&kind!=="reply"?"savedReviewHint":`reviewHint.${kind}`)}</p>:null}</div><button autoFocus type="button" className="om-button om-button-quiet updates-review-close" onClick={onClose} aria-label={t("close")}><X size={16} aria-hidden="true"/></button></header><div className="updates-action-body">{children}</div>
 </DismissibleDialog>;
}
function ActionReview({prepared,eventId,onDone,onSaved,onCancel,sendDraft}:{onCancel?:()=>void;prepared:Prepared;eventId:string;onDone:()=>Promise<void>;onSaved?:()=>Promise<void>;sendDraft?:(draftId:string,body:Record<string,unknown>)=>Promise<QueuedDraftSendResult>}) {
  const { mailDrafts } = useProductTransport();
  const ownQueuedSend = useQueuedDraftSend();
  const { updateActions } = useProductTransport();
 const t=useTranslations("managerConversation.updates.actions");const {action}=prepared;const [packet,setPacket]=useState(prepared.packet);const [contactEditing,setContactEditing]=useState(false);
 const [sharedContact]=useState(()=>action.kind === "contact" && ["create_contact","update_contact"].includes(prepared.packet?.mutations.find(m=>m.id===action.mutationId)?.kind??""));
 const mutation=packet?.mutations.find(m=>m.id===action.mutationId);const data=mutation?proactiveMutationData(mutation):{};
 const [latestEmail,setLatestEmail]=useState<string>();
 const [fields,setFields]=useState<Record<string,string>>(()=>({...Object.fromEntries(Object.entries(data).filter(([,v])=>typeof v==="string") as [string,string][]),...(data.deadlineDate?{dueAt:String(data.deadlineDate)}:{})}));
 const [accepted,setAccepted]=useState<string[]>([]);const [acceptedMutations,setAcceptedMutations]=useState<string[]>([]);const [linkContactId,setLinkContactId]=useState("");const [linkProjectId,setLinkProjectId]=useState("");const [updateProject,setUpdateProject]=useState(false);const [busy,setBusy]=useState(false);const [saved,setSaved]=useState(false);const [error,setError]=useState("");const [draft,setDraft]=useState(prepared.draft);
 const set=(key:string,value:string)=>setFields(current=>({...current,[key]:value}));
 const timeZone=prepared.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone;
 const endHintId=useId();
 const editableKeys=action.kind==="calendar"?["title","startsAt","endsAt","location","notes"]:action.kind==="task"?["title","dueAt","projectId","contactId"]:action.kind==="contact"?["label","notes"]:action.kind==="project"?["title","summary","outcome"]:action.kind==="knowledge"?["title","bodyMd"]:action.kind==="affiliation"?["title","department"]:["title","summary","notes"];
 async function confirm(e:React.FormEvent){e.preventDefault();if(busy)return;setBusy(true);setError("");try{
  const submitted=sharedContact?{}:Object.fromEntries(editableKeys.filter(k=>fields[k]!==undefined).map(k=>[k,fields[k]]));
  const r=await updateActions.confirm(eventId,{actionId:action.id,expectedUpdatedAt:packet?.updatedAt,...(!mutation && packet ? {expectedKnowledgeRevisions:knowledgeReviewRevisions(packet.knowledgeSuggestions)} : {}),fields:submitted,acceptedDependencyProposalIds:accepted,acceptedMutationIds:acceptedMutations,linkContactId:linkContactId||undefined,linkProjectId:linkProjectId||undefined,updateProject});if(!r.ok)throw new Error(r.error??t("error"));const p=r.value;
  notifyContextualReviewChanged();if(p.calendarSync?.some((s:{status:string})=>s.status==="failed")){setSaved(true);setError(t("syncFailed"));await onSaved?.();}else await onDone();
 }catch(e){setError(e instanceof Error?e.message:t("error"));}finally{setBusy(false);}}
 async function saveDraft(recipients?:DraftRecipientUpdate){if(!draft)throw new Error(t("error"));await mailDrafts.patchEmailDraft(draft.id,{...recipients,suggestedReply:draft.suggestedReply,expectedUpdatedAt:recipients?.expectedUpdatedAt??draft.updatedAt});const r=await updateActions.prepare(eventId,"reply");if(!r.ok)throw new Error(r.error??t("error"));const p=r.value;setDraft(p.draft);return p.draft as PendingEmailDraft;}
 if(draft)return <>{prepared.sourceChanged?<div className="updates-stale-draft" role="status"><p>{t("staleDraft")}</p><button type="button" className="om-button om-button-secondary" onClick={()=>setLatestEmail(prepared.latestMessageId??prepared.message?.id)}>{t("openLatest")}</button></div>:null}{latestEmail?createPortal(<EmailSourcePreviewSheet emailId={latestEmail} onBack={()=>setLatestEmail(undefined)} closeLabel={t("close")}/>,document.body):null}<div className="updates-review-draft"><EmailDraftCard draft={draft} recipientSource={prepared.message} onChange={value=>setDraft({...draft,suggestedReply:value})} onSave={saveDraft} onSend={async recipients=>{const saved=await saveDraft(recipients);await (sendDraft??((id,body)=>ownQueuedSend.send(id,undefined,body)))(saved.id,{expectedUpdatedAt:saved.updatedAt});await onDone();}} onReject={async()=>{await mailDrafts.deleteEmailDraft(draft.id);await onDone();}}/></div></>;
 if(prepared.object)return <SavedAction action={action} object={prepared.object} onClose={onCancel}/>;
 if(!packet)return null;
 const requirements=(prepared.dependencies??[]).filter(d=>!(linkContactId&&action.kind==="contact")&&!(action.kind==="task"&&fields.projectId!==undefined&&!fields.projectId.startsWith("mutation:")&&d.mutations.some(m=>m.kind==="create_plan"||m.kind==="update_plan"))&&!(action.kind==="task"&&fields.contactId!==undefined&&!fields.contactId.startsWith("mutation:")&&d.mutations.some(m=>m.kind==="create_contact"||m.kind==="update_contact")));
 const affiliationNames=action.kind==="affiliation"?["personId","organizationId"].flatMap(key=>{
  const id=data[key];if(typeof id!=="string")return [];
  const contact=prepared.contacts?.find(c=>c.id===id);
  const proposed=id.startsWith("mutation:")?packet.mutations.find(m=>m.id===id.slice(9)):undefined;
  const label=contact?.label??(proposed?proactiveMutationData(proposed).label:undefined);
  return typeof label==="string"&&label.trim()?[{key,label}]:[];
 }):[];
 const internal=(prepared.internalDependencies??[]).filter(m=>!(linkContactId&&action.kind==="contact")&&!(action.kind==="task"&&fields.projectId!==undefined&&!fields.projectId.startsWith("mutation:")&&(m.kind==="create_plan"||m.kind==="update_plan"))&&!(action.kind==="task"&&fields.contactId!==undefined&&!fields.contactId.startsWith("mutation:")&&(m.kind==="create_contact"||m.kind==="update_contact")));
 return <>{sharedContact?<ContactProposalFields focused reviewContext={<div className="updates-relationship-description">{packet.reason.trim()!==packet.summary.trim()?<p>{packet.reason}</p>:null}<SafeMessageMarkdown>{packet.summary}</SafeMessageMarkdown></div>} packet={packet} mutationId={action.mutationId} onEditingChange={setContactEditing} onSaved={async(nextPacket)=>{if(["approved","superseded"].includes(nextPacket.status)){await onDone();return;}const response=await updateActions.prepare(eventId,action.id);if(!response.ok||!response.value.packet)throw new Error((response.ok?response.value.error:response.error)??t("error"));const result=response.value;setPacket(result.packet);}}/>:null}<form onSubmit={e=>void confirm(e)} className="updates-action-form" aria-label={t(`details.${action.kind}`)}><div className="updates-review-main">

  {action.kind==="contact"&&!sharedContact?<p>{contactEmails({email:typeof data.email==="string"?data.email:undefined,identities:data.identities as WorkspaceContact["identities"]}).join(", ")}{data.organization?` — ${String(data.organization)}`:""}</p>:null}
  {!sharedContact?<section className="updates-review-details"><h3>{t(`details.${action.kind}`)}</h3>{action.kind==="knowledge"&&data.folderPath?<p className="updates-review-destination">{t("folder")}: {String(data.folderPath)}</p>:null}<dl className="updates-review-related">{affiliationNames.map(({key,label})=><div key={key}><dt>{t(key==="personId"?"relatedContact":"fields.organization")}</dt><dd>{label}</dd></div>)}</dl><div className="updates-review-field-grid">{!mutation?packet.knowledgeSuggestions.map(k=><section key={k.id}><h3>{k.topicTitle}</h3><SafeMessageMarkdown>{k.bodyMd}</SafeMessageMarkdown></section>):editableKeys.map(key=>key==="endsAt"&&action.kind==="calendar"&&!data.allDay?
  <div className="updates-review-field updates-review-field-endsAt" key={key}>
    <label className="updates-review-field-label">{t("fields.endsAt")}
      <ActionFieldInput name={key} value={fields.endsAt??""} onChange={value=>set(key,value)} required timeZone={timeZone} dateOnly={false} describedBy={endHintId}/>
    </label>
    <small id={endHintId} className="updates-review-timezone">{t(fields.endsAt?"timeZone":"endRequired")} {timeZone}</small>
  </div>:["projectId","contactId"].includes(key)?<label key={key} className={`updates-review-field updates-review-field-${key}`}>{t(key==="projectId"?"project":"relatedContact")}<select className="om-input" value={fields[key]??""} onChange={e=>set(key,e.target.value)}><option value="">{t(key==="projectId"?"noProject":"noContact")}</option>{data[key]&&String(data[key]).startsWith("mutation:")?<option value={String(data[key])}>{t("suggestedDependency")}</option>:null}{key==="projectId"?prepared.projects?.map(p=><option value={p.id} key={p.id}>{p.title}</option>):prepared.contacts?.map(c=><option value={c.id} key={c.id}>{c.label} — {c.email}</option>)}</select></label>:<label key={key} className={`updates-review-field updates-review-field-${key}`}>{t(`fields.${action.kind==="affiliation"&&key==="title"?"role":key}`)}{["bodyMd","notes","summary","outcome"].includes(key)?<textarea className="om-input" value={fields[key]??""} onChange={e=>set(key,e.target.value)} rows={key==="bodyMd"?8:3}/>:<ActionFieldInput name={key} value={fields[key]??""} onChange={value=>set(key,value)} required={["title","label"].includes(key)||action.kind==="calendar"&&["startsAt","endsAt"].includes(key)&&!data.allDay} timeZone={timeZone} dateOnly={Boolean(data.allDay)||key==="dueAt"&&(!data.dueAt||Boolean(data.deadlineDate))}/>}</label>)}</div>
  {action.kind==="calendar"?<CalendarProposalColor title={fields.title??String(data.title??action.title)} colorId={typeof data.colorId==="string"?data.colorId:undefined}/>:null}
  </section>:null}
  {!sharedContact&&(packet.summary.trim()||packet.reason.trim())?<section className="updates-review-context"><h3>{t("updateContext")}</h3>{packet.summary.trim()?<SafeMessageMarkdown>{packet.summary}</SafeMessageMarkdown>:null}{packet.reason.trim()!==packet.summary.trim()?<p className="updates-review-reason">{packet.reason}</p>:null}</section>:null}
  {mutation?.kind==="create_contact"&&!sharedContact?<><label>{t("existingContact")}<select className="om-input" value={linkContactId} onChange={e=>{setLinkContactId(e.target.value);setAccepted([]);}}><option value="">{t("newContact")}</option>{prepared.contacts?.filter(c=>c.entityType!=="organization").map(c=><option key={c.id} value={c.id}>{c.label} — {contactEmails(c).join(", ")}</option>)}</select></label>{linkContactId?<p>{t("linkConfirmation")}</p>:null}</>:null}
  {mutation?.kind==="create_contact"&&!sharedContact&&prepared.suggestedContacts?.length?<section><h3>{t("possibleContact")}</h3>{prepared.suggestedContacts.map(({contact,reason})=><div key={contact.id}><strong>{contact.label}</strong><p>{contact.email}</p><p>{reason}</p><button type="button" className="om-button om-button-secondary" onClick={()=>{setLinkContactId(contact.id);setAccepted([]);}}>{t("chooseContact")}</button></div>)}</section>:null}
  {mutation?.kind==="create_plan"?<><label>{t("existingProject")}<select className="om-input" value={linkProjectId} onChange={e=>setLinkProjectId(e.target.value)}><option value="">{t("newProject")}</option>{prepared.projects?.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>{linkProjectId?<><p>{prepared.projects?.find(p=>p.id===linkProjectId)?.summary}</p><label className="updates-dependency"><input type="checkbox" checked={updateProject} onChange={e=>setUpdateProject(e.target.checked)}/>{t("updateProject")}</label></>:null}</>:null}
  {requirements.length?<fieldset><legend>{t("dependencies")}</legend>{requirements.map(d=><label className="updates-dependency" key={d.id}><input type="checkbox" checked={accepted.includes(d.id)} onChange={e=>setAccepted(old=>e.target.checked?[...old,d.id]:old.filter(id=>id!==d.id))}/><span><strong>{d.title}</strong><p>{d.summary}</p></span></label>)}</fieldset>:null}
  {internal.length?<fieldset><legend>{t("dependencies")}</legend>{internal.map(m=><label className="updates-dependency" key={m.id}><input type="checkbox" checked={acceptedMutations.includes(m.id)} onChange={e=>setAcceptedMutations(old=>e.target.checked?[...old,m.id]:old.filter(id=>id!==m.id))}/><span><strong>{String(proactiveMutationData(m).title??proactiveMutationData(m).label??m.kind)}</strong><p>{m.reason}</p></span></label>)}</fieldset>:null}
  {packet.conflicts.length?<p role="alert">{t("conflicts")}</p>:null}
  {!sharedContact?<ActionEvidence quotes={mutation?.evidence}/>:null}
  {error?<p className="updates-review-error" role="alert">{error}</p>:null}
 </div><footer className="updates-review-footer"><span className="updates-review-origin"><Inbox size={14} aria-hidden="true"/>{t("fromUpdates")}</span><div className="updates-review-actions">{onCancel?<button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onCancel}>{t("cancel")}</button>:null}<button type="submit" className="om-button om-button-primary" disabled={saved||busy||contactEditing||requirements.some(d=>!accepted.includes(d.id))||internal.some(m=>!acceptedMutations.includes(m.id))||packet.conflicts.length>0}><ActionIcon kind={action.kind}/>{busy?t("saving"):saved?t("saved"):t(linkContactId?"confirmLink":`${action.operation==="update"?"update":"add"}.${action.kind}`)}</button></div></footer>
 </form></>;
}
const actionIcons={calendar:CalendarPlus,task:CheckSquare,project:FolderPlus,contact:UserPlus,affiliation:Building2,opportunity:Sparkles,knowledge:BookOpen,reply:Mail};
function ActionIcon({kind}:{kind:ProactiveAction["kind"]}) {
 const Icon=actionIcons[kind];return <Icon size={16} aria-hidden="true"/>;
}
function ActionEvidence({quotes}:{quotes?:string[]}) {
 const t=useTranslations("managerConversation.updates.actions");
 if(!quotes?.length)return null;
 return <details className="updates-review-evidence"><summary><FileText size={14} aria-hidden="true"/>{t("evidence")}<ChevronRight size={14} className="updates-review-chevron" aria-hidden="true"/></summary>{quotes.map((quote,i)=><blockquote key={i}>{quote}</blockquote>)}</details>;
}
function SavedAction({action,object:o,onClose}:{action:ProactiveAction;object:Record<string,unknown>;onClose?:()=>void}) {
 const t=useTranslations("managerConversation.updates.actions"),locale=useLocale();
 const detailKeys={starts_at:"startsAt",ends_at:"endsAt",location:"location",deadline_date:"dueAt",due_at:"dueAt",email:"email",organization:"organization",department:"department",outcome:"outcome"};
 const content=[...new Set([o.body_md,o.summary,o.relationship_summary,o.notes].filter((value):value is string=>typeof value==="string"&&Boolean(value.trim())))];
 return <><article className="updates-saved-record"><div className="updates-saved-heading"><span className="updates-saved-icon"><ActionIcon kind={action.kind}/></span><div><h3>{String(o.title??o.label??action.title)}</h3><p>{t("savedRecord")}</p></div></div><dl>{Object.entries(detailKeys).flatMap(([key,label])=>{const value=o[key];if(typeof value!=="string"||!value.trim())return [];const date=["starts_at","ends_at"].includes(key)&&Number.isFinite(Date.parse(value));return <div key={key}><dt>{t(`fields.${label}`)}</dt><dd>{date?new Date(value).toLocaleString(locale):value}</dd></div>;})}</dl>{content.map((text,i)=><SafeMessageMarkdown key={i}>{text}</SafeMessageMarkdown>)}</article><footer className="updates-review-footer"><span className="updates-review-origin"><Inbox size={14} aria-hidden="true"/>{t("fromUpdates")}</span>{onClose?<button type="button" className="om-button om-button-secondary" onClick={onClose}>{t("close")}</button>:null}</footer></>;
}
function ActionFieldInput({name,value,onChange,required,timeZone,dateOnly,describedBy}:{name:string;value:string;onChange:(value:string)=>void;required:boolean;timeZone:string;dateOnly:boolean;describedBy?:string}) {
 const [error,setError]=useState("");const isDate=["startsAt","endsAt","dueAt"].includes(name);
 const shown=isDate?(dateOnly?value.slice(0,10):zonedDateTimeInput(value,timeZone)):value;
 return <><input className="om-input" type={isDate?(dateOnly?"date":"datetime-local"):"text"} value={shown} required={required} aria-describedby={describedBy} onChange={e=>{try{onChange(isDate&&!dateOnly?zonedDateTimeISO(e.target.value,timeZone):e.target.value);setError("");}catch(error){setError(error instanceof Error?error.message:"Invalid date.");}}}/>{error?<small role="alert">{error}</small>:null}</>;
}
