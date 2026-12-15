"use client";
import { useTranslations } from "next-intl";
import type { ChatMessage } from "@/lib/types";
import { SafeMessageMarkdown } from "./BriefingReport";
export function UpdatesMessageBody({ message }: { message: ChatMessage }) {
  const t = useTranslations("managerConversation.updates");
  return <>
    <SafeMessageMarkdown>{message.body}</SafeMessageMarkdown>
    {message.proactive?.details ? <details className="updates-details">
      <summary>{t("details")}</summary>
      <SafeMessageMarkdown>{message.proactive.details}</SafeMessageMarkdown>
    </details> : null}
  </>;
}
