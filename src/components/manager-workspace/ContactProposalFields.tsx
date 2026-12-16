"use client";
import { useInputsChanged, useBrowserState } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { useLayoutEffect, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronRight, FileText, Pencil } from "lucide-react";
import { useLocale } from "next-intl";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { actualContactConflicts, contactAffiliation, contactChangeForDisplay, contactProposalPresentation, type ContactReconciliation } from "@/lib/contact-reconciliation";
import type { ReviewPacketSummary } from "@/lib/types";
import { ContactName } from "@/components/relationships/ContactName";
import { contactNames, normalizeLocalizedLabels } from "@/lib/contact-names";
export function ContactReconciliationLabel({value,name,entityType}:{value?:ContactReconciliation;name?:string;entityType?:string}) {
 const interfaceLocale = useLocale(), zh=interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");const kind=value?.classification??"new_person";name??=value?.targetContactLabel;
 if(entityType==="organization")return <span className="contact-reconciliation-label">{(interfaceLocale === "ja" ? "組織" : zh?"机构":"Organization")}</span>;
 return <span className={`contact-reconciliation-label contact-reconciliation-${kind}`}>{kind==="clarification" && actualContactConflicts(value?.conflicts??[]).length ? (interfaceLocale==="ja"?"相違点を確認":zh?"核对差异":"Review differences") : kind==="clarification"?((interfaceLocale === "ja" ? "身元確認" : zh?"需要确认":"Check identity")):kind==="existing_update"?(zh?`更新${name?` · ${name}`:""}`:`Update person${name?` · ${name}`:""}`):kind==="already_known"?((interfaceLocale === "ja" ? "既に知っている" : zh?"已记录":"Already known")):((interfaceLocale === "ja" ? "新しい人" : zh?"新联系人":"New person"))}</span>;
}
export function ContactProposalFields({packet,mutationId,onSaved,onEditingChange,focused=false,reviewContext,suggestionEvidence,actionBusy=false}:{focused?:boolean;reviewContext?:ReactNode;suggestionEvidence?:ReactNode;actionBusy?:boolean;packet:ReviewPacketSummary;mutationId?:string;onEditingChange:(editing:boolean)=>void;onSaved:(packet:ReviewPacketSummary)=>Promise<void>|void}) {
  const { workspaceOps } = useProductTransport();
  const { proposals } = useProductTransport();
 const manager=useManagerWorkspace(),locale=useLocale(),zh=locale.startsWith("zh"), ja = locale.startsWith("ja");
 const mutation=packet.mutations.find(m=>(m.kind==="create_contact"||m.kind==="update_contact")&&(!mutationId||m.id===mutationId));
 const target=mutation?.kind==="update_contact"?manager.workspace.contacts.find(c=>c.id===mutation.contactId):undefined;
 const draft: {label?:string;localizedLabels?:Record<string,string>;email?:string;organization?:string;parentOrganizationId?:string|null;organizationParentName?:string;organizationRole?:string;entityType?:string;relationshipSummary?:string} = mutation?.kind==="create_contact"?(mutation.contact??{}):mutation?.kind==="update_contact"?{...mutation.reconciliationCandidate,...mutation.patch}:{};
 const isOrganization=(draft.entityType??target?.entityType)==="organization";
 const [parentId,setParentId]=useState(draft.parentOrganizationId??target?.parentOrganizationId??"");
 const [fields,setFields]=useState({label:draft.label??target?.label??"",email:draft.email??"",organization:draft.organization??"",relationshipSummary:draft.relationshipSummary??""});
 const [localizedLabels,setLocalizedLabels]=useState(()=>({...normalizeLocalizedLabels(target?.localizedLabels),...normalizeLocalizedLabels(draft.localizedLabels)}));
 const storageKey=`contact-answer:${packet.id}:${mutation?.id}`;
  const storedAnswer = () => {
    try { return sessionStorage.getItem(storageKey) ?? ""; } catch { return ""; }
  };
 const [editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[answer,setAnswer]=useBrowserState("", storedAnswer);
 const suggestionCard = suggestionEvidence !== undefined;
 const [showAnswer, setShowAnswer] = useBrowserState(false, () => Boolean(storedAnswer()));
  if (useInputsChanged(storageKey)) {
    const next = storedAnswer();
    setAnswer(next); setShowAnswer(Boolean(next));
  }
 const [linkContactId,setLinkContactId]=useState("");
 const answerKey = useRef<{ text: string; key: string } | undefined>(undefined);
 const inFlight = useRef(false);
 const meta=isOrganization?undefined:contactProposalPresentation(
  {...fields,localizedLabels},manager.workspace.contacts??[],mutation?.contactReconciliation
 );
 const conflicts=actualContactConflicts(meta?.conflicts??[]);
 const textConflict=conflicts.some(c=>c.field==="notes"||c.field==="relationshipSummary");
 const question=textConflict ? (ja?"保存済みのメモと関係の背景は保持されます。関係の背景を変えるには、連絡先を直接編集してください。":zh?"已保存的笔记和关系背景会保留。如需更改关系背景，请直接编辑联系人。":"Saved notes and relationship context are kept. To change the relationship context, edit the contact directly.") : conflicts.length ? (locale==="ja"?"以下の相違点について、どの情報を残しますか？":zh?"请说明以下差异应保留哪些信息。":"Which details should be kept for the differences shown above?") : ((meta?.conflicts.length && !conflicts.length) ? undefined : meta?.question)??(meta?.classification==="clarification" && !meta.identityConfirmed
  ? ((locale === "ja" ? "同じ人ですか？" : zh?"这是同一个人吗？":"Is this the same person?"))
  : ((locale === "ja" ? "追加すべき新しい情報は？" : zh?"你希望如何更新这位联系人？":"What new information should be added?")));
 const contacts = manager.workspace.contacts ?? [];
 const existing=contacts.find(c=>c.id===meta?.targetContactId);
 const candidates = contacts.filter(contact => meta?.candidateContactIds.includes(contact.id) || contact.id === existing?.id);
 const needsAnswer = meta?.classification === "clarification" || meta?.classification === "existing_update";
 const quickIdentity = suggestionCard && mutation?.kind === "create_contact" &&
   meta?.classification === "clarification" && !meta.identityConfirmed && candidates.length > 0 &&
   candidates.length === new Set([...meta.candidateContactIds, ...(existing ? [existing.id] : [])]).size;
 const blocked=editing||busy||(meta?.classification==="clarification"||meta?.classification==="existing_update");
 const gate=useRef(onEditingChange);
 useLayoutEffect(() => { gate.current=onEditingChange; });
 useEffect(()=>{gate.current(blocked);},[blocked]);useEffect(()=>()=>gate.current(false),[]);
 if(!mutation)return null;
 async function reload(){const r=await proposals.get(packet.id);if(!r.ok)throw new Error(r.error);const p=r.value;const {workspace}=await workspaceOps.workspace.get<typeof manager.workspace>();if(workspace)manager.updateWorkspaceState(current=>({...current,contacts:workspace.contacts}));await onSaved(p.proposal);notifyContextualReviewChanged();}
 async function submitAnswer(text: string) {
  const submitted = text.trim();
  if (inFlight.current || editing || actionBusy || !submitted || !mutation) return;
  inFlight.current = true;
  setBusy(true);
  setError("");
  if (answerKey.current?.text !== submitted) {
   answerKey.current = { text: submitted, key: crypto.randomUUID() };
  }
  try {
   const response = await proposals.answer(packet.id, {
    mutationId: mutation.id, answer: submitted, expectedUpdatedAt: packet.updatedAt,
    idempotencyKey: answerKey.current.key,
   });
   if (!response.ok) throw new Error(response.error);
   const data = response.value;
   await reload();
   setNotice(data.receipt.status === "applied"
    ? ((ja ? "連絡先を更新しました。" : zh ? "已更新联系人。" : "Relationship updated."))
    : data.receipt.status === "new_person"
      ? ((ja ? "別の人として記録しました。追加する前に確認してください。" : zh ? "已确认是另一个人，请审核后添加。" : "Recorded as a different person. Review before adding."))
      : (locale === "ja" ? "回答を受け取りましたが、まだ確認が必要です。回答は残してあります。内容を補足するか修正してください。"
        : zh ? "已收到你的回答，但仍需更多信息。你的回答已保留，请补充或修改。"
        : "Your answer was received, but it didn’t settle this suggestion yet. It’s kept below — add detail or edit it."));
   if (data.receipt.status === "applied" || data.receipt.status === "new_person") {
    setAnswer("");
    sessionStorage.removeItem(storageKey);
    answerKey.current = undefined;
    setShowAnswer(false);
   }
  } catch (error) {
   setError(error instanceof Error ? error.message : String(error));
  } finally {
   inFlight.current = false;
   setBusy(false);
  }
 }
 function submitWrittenAnswer(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  void submitAnswer(answer);
 }
 const names=locale==="ja"?{label:"名前",email:"メール",organization:"所属",relationshipSummary:"関係の背景"}:zh?{label:"姓名",email:"邮箱",organization:"所属机构",relationshipSummary:"关系背景"}:{label:"Name",email:"Email",organization:"Affiliation",relationshipSummary:"Relationship context"};
 const fieldLabel=(key:string)=>key.startsWith("localizedLabels.")?`${names.label} (${key.slice(16)})`:names[key as keyof typeof names]??names.relationshipSummary;
 const identity=<ContactName contact={(suggestionCard && mutation.kind === "create_contact" ? undefined : existing ?? target) ?? {label:fields.label,localizedLabels}} locale={locale}/>;
 const badge=<ContactReconciliationLabel value={meta} name={existing?.label??target?.label} entityType={isOrganization?"organization":"person"}/>;
 const compact = focused || suggestionCard;
 const editButton = !editing ? (
  <button type="button" className={compact ? "om-button om-button-quiet updates-relationship-edit" : "om-button om-button-secondary"}
   disabled={busy || actionBusy} onClick={() => setEditing(true)}>
   {compact ? <Pencil size={14} aria-hidden="true" /> : null}
   {compact ? ((locale === "ja" ? "詳細を編集" : zh ? "编辑详情" : "Edit details")) : ((locale === "ja" ? "編集" : zh ? "编辑" : "Edit"))}
  </button>
 ) : null;
 const affiliation = !contactAffiliation(fields.organization)
  ? "" : fields.organization;
 const identityMeta = [fields.email, affiliation, draft.organizationRole].filter(Boolean).join(" · ");
 const candidateLinks = candidates.map(contact => (
  <p key={contact.id}>
   {suggestionCard ? <span className="quiet">{(ja ? "既存の連絡先" : zh ? "现有联系人" : "Existing contact")}{" "}</span> : null}
   <a href={"/relationships/" + contact.id}>
    {suggestionCard ? contactNames(contact, locale).primary : <ContactName contact={contact} locale={locale}/>}
   </a>
   {!suggestionCard && contact.id !== existing?.id ? <>
    {contact.email ? " · " + contact.email : ""}
    {contact.relationshipSummary ? " — " + contact.relationshipSummary : ""}
   </> : null}
  </p>
 ));
 const answerForm = (
  <form className={suggestionCard ? "contact-suggestion-answer" : undefined} onSubmit={submitWrittenAnswer}>
   <label>{quickIdentity ? ((locale === "ja" ? "この一致について何を知るべきですか？" : zh ? "关于此联系人，你希望补充什么？" : "What should we know about this match?")) : question}
    <textarea className="om-input" value={answer} maxLength={2400} disabled={busy || editing || actionBusy}
     onChange={event => {setAnswer(event.target.value);sessionStorage.setItem(storageKey,event.target.value);}}
     placeholder={conflicts.length ? (locale==="ja"?"例：保存済みの所属を残してください。":zh?"例如：保留现有的所属机构。":"For example: Keep the saved affiliation.") : (locale === "ja" ? "例：同じ人です；セミナーの詳細を追加。" : zh?"例如：是同一个人，请补充研讨班信息。":"For example: That’s the same person; add the seminar detail.")}/>
   </label>
   <button className="om-button om-button-primary" disabled={busy || editing || actionBusy || !answer.trim()}>
    {busy ? ((locale === "ja" ? "回答を適用しています…" : zh ? "正在处理…" : "Applying answer…")) : ((locale === "ja" ? "提出" : zh ? "提交回答" : "Submit answer"))}
   </button>
  </form>
 );
 return <section className={suggestionCard ? "contact-proposal-fields contact-suggestion-card" : compact ? "contact-proposal-fields updates-relationship-review" : "contact-proposal-fields"}>
 {compact ? (
  <div className="updates-relationship-person">
   <span className="updates-relationship-avatar" aria-hidden="true">{Array.from(fields.label.trim().split(/\s+/).map(word=>Array.from(word)[0]??"").join("")).slice(0,2).join("")}</span>
   <div className="updates-relationship-identity">
    <div className="updates-relationship-name"><h3>{identity}</h3>{suggestionCard ? null : badge}</div>
    {identityMeta ? <p className="updates-relationship-meta">{identityMeta}</p> : null}
   </div>
   {suggestionCard ? (quickIdentity
    ? <span className="contact-reconciliation-label contact-reconciliation-clarification">{(locale === "ja" ? "類似の連絡先" : zh ? "可能匹配" : "Possible match")}</span>
    : badge) : null}
  </div>
 ) : <>{badge}<p>{identity}</p><p>{identityMeta}</p></>}
 {!suggestionCard && meta?.classification === "clarification" && meta.reason ? <p>{meta.reason}</p> : null}
 {!suggestionCard || !needsAnswer ? candidateLinks : null}
 {isOrganization&&(parentId||draft.organizationParentName)?<p>{(locale === "ja" ? "親組織" : zh?"上级机构":"Parent organization")}: {manager.workspace.contacts.find(c=>c.id===parentId)?.label??draft.organizationParentName??((locale === "ja" ? "保留中の組織" : zh?"待审核机构":"Pending organization"))}</p>:null}
 {suggestionCard ? (fields.relationshipSummary ? <p className="contact-suggestion-context quiet">{fields.relationshipSummary}</p> : null) : focused?<div className="updates-relationship-context"><div className="updates-relationship-section-heading"><h3>{(locale === "ja" ? "関係の文脈" : zh?"关系背景":"Relationship context")}</h3>{editButton}</div>{fields.relationshipSummary?<p className="updates-relationship-focus">{fields.relationshipSummary}</p>:null}{reviewContext}</div>:<p>{fields.relationshipSummary}</p>}
 {meta?.changes&&Object.keys(meta.changes).length?<div><strong>{(locale === "ja" ? "提案された変更" : zh?"建议更新":"Proposed changes")}</strong>{Object.entries(meta.changes).map(([key,value])=><p key={key}>{key==="email" ? (locale==="ja"?"追加するメールアドレス":zh?"新增邮箱":"Email to add") : fieldLabel(key)}: {contactChangeForDisplay(key,value,existing??target)}</p>)}</div>:null}
 {conflicts.length ? <section aria-label={locale==="ja"?"相違点":zh?"信息差异":"Differences to review"}><dl>{conflicts.map((c,i)=><div key={i}><dt><strong>{fieldLabel(c.field)}</strong></dt><dd>{locale==="ja"?"保存済み":zh?"现有信息":"Saved"}: {c.existingValue}</dd><dd>{locale==="ja"?"新しい情報":zh?"新信息":"Incoming"}: {c.incomingValue}</dd></div>)}</dl></section> : null}
 {(!suggestionCard && !!mutation.evidence?.length)?<details className={focused?"updates-relationship-evidence":undefined}><summary>{focused?<FileText size={14} aria-hidden="true"/>:null}{(locale === "ja" ? "証拠" : zh?"来源证据":"Source evidence")}{focused?<ChevronRight className="updates-relationship-chevron" size={14} aria-hidden="true"/>:null}</summary>{mutation.evidence.map(q=><blockquote key={q}>{q}</blockquote>)}</details>:null}
 {needsAnswer ? (suggestionCard ? (
  <div className="contact-suggestion-decision" aria-busy={busy}>
   {quickIdentity ? <h4>{(locale === "ja" ? "同じ人ですか？" : zh ? "这是同一个人吗？" : "Is this the same person?")}</h4> : null}
   {candidateLinks}
   {quickIdentity ? (
    <div className="contact-suggestion-actions">
     {candidates.length === 1 ? (
      <button type="button" className="om-button om-button-primary" disabled={busy || editing || actionBusy} onClick={() => void submitAnswer("Same person")}>
       {(locale === "ja" ? "同一人物" : zh ? "同一个人" : "Same person")}
      </button>
     ) : null}
     <button type="button" className="om-button om-button-secondary" disabled={busy || editing || actionBusy} onClick={() => void submitAnswer("Different person")}>
      {(locale === "ja" ? "異なる人物" : zh ? "另一个人" : "Different person")}
     </button>
     <button type="button" className="om-button om-button-quiet" disabled={busy || editing || actionBusy} aria-expanded={showAnswer} onClick={() => setShowAnswer(open => !open)}>
      {(locale === "ja" ? "回答を記入" : zh ? "填写回答" : "Write an answer")}
     </button>
    </div>
   ) : null}
   {!quickIdentity || showAnswer ? answerForm : null}
   {busy && quickIdentity ? <p role="status">{(locale === "ja" ? "回答を適用しています…" : zh ? "正在处理…" : "Applying answer…")}</p> : null}
   {busy && !quickIdentity ? <p role="status" className="quiet">{(locale === "ja" ? "回答を確認しています。最大1分ほどかかる場合があります。" : zh ? "正在核对你的回答，最多可能需要一分钟。" : "Checking your answer against saved relationships. This can take up to a minute.")}</p> : null}
  </div>
 ) : answerForm) : null}
 {notice?<p role="status">{notice}</p>:null}{error?<p role="alert">{error}</p>:null}
 {suggestionCard ? <div className="contact-suggestion-tools">{suggestionEvidence}{editButton}</div> : !focused ? editButton : null}
 {editing?<form onSubmit={async e=>{e.preventDefault();if(busy||actionBusy)return;setBusy(true);setError("");try{const r=await proposals.patchContact(packet.id,{mutationId:mutation.id,expectedUpdatedAt:packet.updatedAt,fields:{...fields,localizedLabels:normalizeLocalizedLabels(localizedLabels),...(isOrganization?{parentOrganizationId:parentId||null}:{})},linkContactId:linkContactId||undefined});if(!r.ok)throw new Error(r.error);const p=r.value;await onSaved(p.proposal);setEditing(false);notifyContextualReviewChanged();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}}>
 {(Object.keys(names) as Array<keyof typeof fields>).map(k=><label key={k}>{names[k]}{k==="relationshipSummary"?<textarea className="om-input" value={fields[k]} onChange={e=>setFields({...fields,[k]:e.target.value})}/>:<input className="om-input" type={k==="email"?"email":"text"} required={k==="label"} value={fields[k]} onChange={e=>{setFields({...fields,[k]:e.target.value});if(k==="email")setLinkContactId("");}}/>}</label>)}
 {isOrganization?<label>{(locale === "ja" ? "親組織" : zh?"上级机构":"Parent organization")}<select className="om-input" aria-label={(locale === "ja" ? "親組織" : zh?"上级机构":"Parent organization")} value={parentId} onChange={e=>setParentId(e.target.value)}><option value="">{(locale === "ja" ? "なし" : zh?"无":"None")}</option>{parentId.startsWith("mutation:")?<option value={parentId}>{draft.organizationParentName??((locale === "ja" ? "保留中の組織" : zh?"待审核机构":"Pending organization"))}</option>:null}{manager.workspace.contacts.filter(c=>c.entityType==="organization"&&c.id!==target?.id&&c.label.trim().toLowerCase()!==fields.label.trim().toLowerCase()).map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>:null}
 {[...new Set(["en","ja","zh-CN",...Object.keys(localizedLabels)])].map(language=><label key={language}>{(locale==="ja"?{en:"英語の名前",ja:"日本語の名前","zh-CN":"中国語の名前"}:{en:zh?"英文姓名":"English name",ja:zh?"日文姓名":"Japanese name","zh-CN":zh?"中文姓名":"Chinese name"} as Record<string,string>)[language]??language}<input className="om-input" maxLength={240} lang={language} value={localizedLabels[language]??""} onChange={e=>setLocalizedLabels({...localizedLabels,[language]:e.target.value})}/></label>)}
 {mutation.kind==="create_contact"&&fields.email.trim()?<label>{(locale === "ja" ? "既存の連絡先" : zh?"现有联系人":"Existing contact")}<select className="om-input" value={linkContactId} onChange={e=>setLinkContactId(e.target.value)}><option value="">{(locale === "ja" ? "新しい連絡先を作成" : zh?"创建新联系人":"Create a new contact")}</option>{manager.workspace.contacts.filter(c=>c.entityType!=="organization").map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>:null}
 <button disabled={busy || actionBusy} className="om-button om-button-primary">{(locale === "ja" ? "変更を保存" : zh?"保存修改":"Save changes")}</button><button type="button" disabled={busy} onClick={()=>setEditing(false)}>{(locale === "ja" ? "キャンセル" : zh?"取消":"Cancel")}</button>
 </form>:null}
 </section>;
}
