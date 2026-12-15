"use client";
import { localizedCopy } from "@/lib/preferences";
import { useLocale } from "next-intl";
import type { ReactNode } from "react";
import type { ChatMessage } from "@/lib/types";
import "./updates-highlight.css";
export function UpdatesSecurityDigest({ messages, renderItem }: { messages: ChatMessage[]; renderItem: (message: ChatMessage) => ReactNode }) {
  const locale = useLocale();
  const createdAt = messages.at(-1)?.createdAt;
  return <section className="updates-security-digest" aria-label={localizedCopy(locale, "Security updates", "安全通知", "セキュリティ通知")}>
    {createdAt ? <div className="updates-highlight-meta"><time dateTime={createdAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(createdAt))}</time></div> : null}
    <div className="updates-security-content">
      <p className="updates-security-heading">{localizedCopy(locale, `${messages.length} security updates to review:`, `有 ${messages.length} 条安全通知待查看：`, `確認が必要なセキュリティ通知が${messages.length}件あります。`)}</p>
      <ul>{messages.map(message => <li key={message.id}>{renderItem(message)}</li>)}</ul>
    </div>
  </section>;
}
