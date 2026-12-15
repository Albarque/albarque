"use client";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { mailStatusFor } from "@/lib/manual-triage-decision";
import type { EmailTriagePriority, RoutedEmailMessage } from "@/lib/types";
const priorityLabels = {
 en: { high: "High priority", medium: "Medium priority", low: "Low priority" },
 zh: { high: "高优先级", medium: "中优先级", low: "低优先级" },
 ja: { high: "高い優先度", medium: "中程度の優先度", low: "低い優先度" },
};
export function ConversationStatus({ message, priority, children, explainOnDemand = false }: {
 message: Pick<RoutedEmailMessage, "triage">;
 priority?: EmailTriagePriority;
 children?: ReactNode;
 explainOnDemand?: boolean;
}) {
 const interfaceLocale = useLocale(), zh = interfaceLocale === "zh-CN", ja = interfaceLocale === "ja";
 const { reason } = message.triage;
 const status = mailStatusFor(message.triage);
 const tStatus = useTranslations("inbox.classification.workflows");
 const label = tStatus(status === "waiting" ? "fyi" : status);
 const explanation = reason.replace(/^Automatic conversation:\s*(?:waiting|resolved|review|check due)\s*[—:-]?\s*/i, "").trim();
 const displayExplanation = children && explanation === "The expected response has not arrived. Review whether to follow up."
  ? ((interfaceLocale === "ja" ? "まだ返信はありません。フォローアップを検討してください。" : zh ? "尚未收到回复，可以考虑跟进。" : "No response yet. Consider following up."))
  : explanation;
 return <div className="om-conversation-status" data-priority={priority} aria-label={(interfaceLocale === "ja" ? "会話状況" : zh ? "会话状态" : "Conversation status")}>
  {priority ? (
   <div className="om-conversation-status-line">
    <strong>{label}</strong>
    <small className="om-conversation-status-priority">{priorityLabels[interfaceLocale === "ja" ? "ja" : zh ? "zh" : "en"][priority]}</small>
    {children}
   </div>
  ) : <strong className="om-outcome-status">{label}</strong>}
  {status !== "waiting" && displayExplanation && (explainOnDemand ? (
   <details className="om-reader-routing-explanation">
    <summary>{interfaceLocale === "ja" ? "振り分けの理由" : zh ? "分流原因" : "Routing explanation"}</summary>
    <p className="quiet">{displayExplanation}</p>
   </details>
  ) : <p className="quiet">{displayExplanation}</p>)}
 </div>;
}
