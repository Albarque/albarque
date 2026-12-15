"use client";
import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { EmailSourcePreviewSheet } from "./EmailSourcePreviewSheet";
import { UpdatesContextActions } from "./UpdatesContextActions";
import type { ChatMessage } from "@/lib/types";
export function UpdatesMessageActions({ message, dismissed, onOpen }: { message: ChatMessage; dismissed: boolean; onOpen?: () => void }) {
  const t = useTranslations("managerConversation.updates");
  const [previewId, setPreviewId] = useState<string>();
  const sourceTrigger = useRef<HTMLButtonElement | null>(null);
  const closePreview = useCallback(() => { setPreviewId(undefined); sourceTrigger.current?.focus(); }, []);
  if (!message.proactive) return null;
  const highlight = message.proactive.highlight;
  const references = highlight?.sourceReferences?.filter((ref, index, all) =>
    typeof ref.label === "string" && ref.label.trim() && ref.label.length <= 100 &&
    highlight.evidence.some(e => e.messageId === ref.messageId) && all.findIndex(other => other.messageId === ref.messageId) === index
  ) ?? [];
  const sources = references.length ? references : [{ messageId: message.proactive.sourceMessageId, label: t("viewEmail") }];
  return <>
    <div className="updates-message-actions" aria-label={message.proactive.sender}>
      {onOpen ? <button type="button" className="updates-source-link" onClick={onOpen}>{t("viewEmail")}</button> : sources.map(source => <button key={source.messageId} className="updates-source-link" type="button" onClick={event => { sourceTrigger.current = event.currentTarget; setPreviewId(source.messageId); }}>{source.label}</button>)}
      {dismissed ? <span>{t("dismissed")}</span> : null}
    </div>
    {!dismissed && !onOpen ? <UpdatesContextActions eventId={message.proactive.eventId}/> : null}
    {previewId ? createPortal(<EmailSourcePreviewSheet emailId={previewId} onBack={closePreview} closeLabel={t("closeEmail")} />, document.body) : null}
  </>;
}
