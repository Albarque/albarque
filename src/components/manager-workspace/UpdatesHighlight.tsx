"use client";
import { useEffect, useId, useRef, useState } from "react";
import { isTicketUpdate } from "@/lib/today-model";
import { localizedCopy } from "@/lib/preferences";
import { UpdateLinkedText } from "./UpdateLinkedText";
import { useMessageReplyMenu } from "./useMessageReplyMenu";
import { useLocale, useTranslations } from "next-intl";
import type { ChatMessage } from "@/lib/types";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./updates-highlight.css";
function SafeMessageMarkdown({ children }: { children: string }) { return <div className="manager-message-markdown"><ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{ a: ({ children }) => <span>{children}</span>, img: () => null }}>{children}</ReactMarkdown></div>; }
export function UpdatesHighlight({ message, busy, actions, onReply, onDraft, showDraftButton = true, dismissed = false, onAction }: { message: ChatMessage; busy: boolean; actions: React.ReactNode; onReply: () => void; onDraft: () => void; showDraftButton?: boolean; dismissed?: boolean; onAction?: (action: "dismiss" | "mute") => Promise<void> }) {
  const t = useTranslations("managerConversation.updates");
  const locale = useLocale();
  const publishedAt = message.createdAt && Number.isFinite(Date.parse(message.createdAt)) ? message.createdAt : undefined;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const detailsId = useId();
  const detailsRef = useRef<HTMLElement>(null);
  useEffect(() => { if (detailsOpen) detailsRef.current?.focus(); }, [detailsOpen]);
  async function act(action: "dismiss" | "mute") {
    setActionBusy(true);
    try { await onAction?.(action); } finally { setActionBusy(false); }
  }
  const replyMenu = useMessageReplyMenu(onReply, busy, { replyLabel: t("askAboutThis"), items: [
    { label: t("details"), expanded: detailsOpen, controls: detailsId, onSelect: () => setDetailsOpen(current => !current) },
    ...(!dismissed && onAction ? [
      { label: t("notImportant"), disabled: actionBusy, onSelect: () => void act("dismiss") },
      { label: t("muteSender"), disabled: actionBusy, onSelect: () => void act("mute") },
    ] : []),
  ] });
  const highlight = message.proactive?.highlight;
  const paragraphs = message.body.split(/\n\s*\n/).filter(Boolean);
  const summary = highlight?.summary ?? paragraphs[0] ?? "";
  const nextStep = highlight?.nextStep ?? (message.proactive?.details ? paragraphs.slice(1).join("\n\n") : undefined);
  return <article id={`update-${message.id}`} data-kind={highlight?.kind ?? "attention"} className="message assistant updates-highlight" onContextMenu={replyMenu.onContextMenu} onKeyDown={replyMenu.onKeyDown}>
    <div className="updates-highlight-meta">
      {isTicketUpdate(message) && <span className="om-today-priority">{localizedCopy(locale, "Important", "重要", "重要")}</span>}
      {publishedAt ? <time dateTime={publishedAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(publishedAt))}</time> : null}
    </div>
    <div className="updates-highlight-content">
    <div className="updates-highlight-header">
      <UpdateLinkedText text={summary} links={highlight?.relatedLinks} placement="summary"/>
      {replyMenu.controls}
    </div>
    {highlight?.relatedLinks?.some(link=>link.placement==="significance") && highlight.significance ? <UpdateLinkedText text={highlight.significance} links={highlight.relatedLinks} placement="significance"/> : null}
    {nextStep ? <UpdateLinkedText text={nextStep} links={highlight?.relatedLinks} placement="nextStep"/> : null}
    <section ref={detailsRef} id={detailsId} tabIndex={-1} hidden={!detailsOpen} className="updates-evidence" aria-label={t("details")}>
      <p className="updates-source-sender">{message.proactive?.sender}</p>
      <SafeMessageMarkdown>{highlight?.significance ?? [message.body, message.proactive?.details].filter(Boolean).join("\n\n")}</SafeMessageMarkdown>
      {highlight?.confirmedFacts?.length ? <><p>{t("confirmedFacts")}</p><ul>{highlight.confirmedFacts.map((fact,index)=><li key={index}><SafeMessageMarkdown>{fact.text}</SafeMessageMarkdown></li>)}</ul></>:null}
      {highlight?.unresolvedFacts?.length ? <><p>{t("unresolvedFacts")}</p><ul>{highlight.unresolvedFacts.map((fact,index)=><li key={index}><SafeMessageMarkdown>{fact}</SafeMessageMarkdown></li>)}</ul></>:null}
      {highlight?.evidenceCoverage ? <p>{t("boundedHistory")}</p>:null}
      {highlight?.relevanceEvidence?.map((e, index) => <blockquote key={`context-${index}`}>{e.quote}</blockquote>)}
      {highlight?.attachmentCoverage?.some(d => d.status !== "read" || d.truncated) ? <p>{t("attachmentCoverage")} {highlight.attachmentCoverage.filter(d => d.status !== "read" || d.truncated).map(d => d.filename).join(", ")}</p> : null}
      {highlight?.attachmentEvidence?.map((e, index) => <blockquote key={`attachment-${index}`}><a href={`/api/email/messages/${encodeURIComponent(e.messageId)}/attachments/${encodeURIComponent(e.attachmentId)}?disposition=inline`} target="_blank" rel="noopener noreferrer">{e.filename}</a> · {e.location}<br/><span>{e.quote}</span></blockquote>)}
      {highlight?.evidence.map((e, index) => <blockquote key={index}>{e.quote}</blockquote>)}
    </section>
    {showDraftButton && highlight?.replyAppropriate ? <div className="updates-highlight-primary">
      <button type="button" disabled={busy} onClick={onDraft}>{t("makeDraft")}</button>
    </div> : null}
    {actions}
    </div>
  </article>;
}
