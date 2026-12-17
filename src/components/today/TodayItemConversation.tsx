"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import type { ChatMessage, InboxMessageListItem } from "@/lib/types";
import { updateCitesEmail, updateMessageText } from "@/lib/update-message";
import { localizedCopy } from "@/lib/preferences";
import { suggestsWritingEmail, type TodayReviewConversation, type TodayReviewTarget } from "@/lib/today-review-conversation";
import { emailPrimaryAction } from "@/lib/today-activity";
import { TodayComposeEmail } from "./TodayComposeEmail";
import { useTodayThread } from "./use-today-thread";
import { useManagerWorkspace } from "../manager-workspace/ManagerWorkspaceProvider";
import { UpdateItemDetail } from "../manager-workspace/UpdateItemDetail";
export type TodayDetailPreview = {proposalKind?:string;title:string; summary:string; sources:Array<{id:string;title:string}>};
export function TodayItemConversation({target,readerMessages=[],preview,selectedUpdate,updateProposalKind,onSaveTask}:{target:TodayReviewTarget;readerMessages?:InboxMessageListItem[];preview?:TodayDetailPreview;selectedUpdate?:ChatMessage;updateProposalKind?:string;onSaveTask?:(message:ChatMessage)=>Promise<void>}) {
  const { todayActions } = useProductTransport();
 const {userId}=useManagerWorkspace(),locale=useLocale();
 const l=(en:string,zh:string,ja:string)=>localizedCopy(locale,en,zh,ja);
 const [result,setResult]=useState<{scope:string;value:TodayReviewConversation}>();
 const saving = useRef(false);
 const [saveState, setSaveState] = useState<"saving" | "failed">();
 const [error,setError]=useState(false),[attempt,setAttempt]=useState(0);
 const {kind,id}=target,scope=userId+":"+kind+":"+id;
 const thread = useTodayThread(target, userId);
  if (useInputsChanged(scope, locale, attempt, todayActions)) { setError(false); }
  useEffect(() => {
    let live = true;
  void todayActions.conversation({kind,id},locale).then(value=>{if(live)setResult({scope,value});}).catch(()=>{if(live)setError(true);});
  return()=>{live=false;};
 },[scope,kind,id,locale,attempt,todayActions]);
 const ready=result?.scope===scope?result.value:undefined;
 async function saveTask() {
  if (!onSaveTask || !ready || saving.current) return;
  saving.current = true;
  setSaveState("saving");
  try {
   await onSaveTask(ready.message);
   setSaveState(undefined);
  } catch {
   setSaveState("failed");
  } finally {
   saving.current = false;
  }
 }
 const retry = () => setAttempt(value => value + 1);
 if (kind === "original") {
  if (ready) return <blockquote className="om-today-original-message">{updateMessageText(ready.message) || ready.message.body}</blockquote>;
  return <div className="om-today-detail-copy" role={error ? "alert" : "status"}>
   <p>{error ? l("Could not load the original note.", "无法加载原始备注。", "元のメモを読み込めませんでした。")
    : l("Loading the original note…", "正在加载原始备注…", "元のメモを読み込んでいます…")}</p>
   {error && <button type="button" className="om-button om-button-secondary" onClick={retry}>{l("Retry","重试","再試行")}</button>}
  </div>;
 }

 const sources = preview?.sources ?? [];
 const sourceMail = kind === "email" ? readerMessages.find(mail => mail.id === id) : undefined;
 const note = selectedUpdate ?? ready?.message;
 const citedEmail = Boolean(sources.length || updateCitesEmail(note));
 const canCompose = citedEmail && ((sourceMail && emailPrimaryAction(sourceMail) === "reply") ||
  note?.proactive?.highlight?.replyAppropriate ||
  suggestsWritingEmail([preview?.summary, sourceMail?.triage.suggestedAction, note && updateMessageText(note)].filter(Boolean).join("\n")));
 const message: ChatMessage = selectedUpdate ?? ready?.message ?? {
  id, role: "assistant", body: [...new Set([preview?.summary, sourceMail?.triage.suggestedAction].filter(Boolean))].join("\n\n"),
 };
 return <UpdateItemDetail key={scope} message={message} conversationId={ready?.conversationId ?? ""}
  anchorMessageId={ready?.message.id} standalone={ready?.standalone ?? !selectedUpdate}
  readMessageId={kind === "update" ? id : undefined}
  initialProposalId={ready?.proposalId} initialProposalKind={updateProposalKind ?? preview?.proposalKind}
  thread={thread} threadEmailId={kind === "email" ? id : undefined}
  latestFirst opening={ready ? undefined : { failed: error, retry }}
  reviewOnly readerMessages={readerMessages} itemSources={sources} noteActions={(canCompose || (ready && onSaveTask)) ? <>
   {canCompose && <TodayComposeEmail key={scope} target={target} />}
   {ready && onSaveTask && <>
   <button type="button" className="om-button om-button-secondary" disabled={saveState === "saving"} onClick={() => void saveTask()}>
    {saveState === "saving" ? l("Saving…","正在保存…","保存中…") : l("Save to Do next","保存到下一步","次にやることに保存")}
   </button>
   {saveState === "failed" && <p role="alert">{l("Could not save the to-do. Try again.","无法保存待办事项，请重试。","ToDoを保存できませんでした。もう一度お試しください。")}</p>}
   </>}
  </> : undefined} />;
}
