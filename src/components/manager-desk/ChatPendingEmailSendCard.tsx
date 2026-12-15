"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Send } from "lucide-react";
import type { ChatMessage } from "@/lib/types";
import { localizedCopy } from "@/lib/preferences";
type Props = {
  pending: NonNullable<ChatMessage["pendingEmailSend"]>;
  locale: string;
};
export function ChatPendingEmailSendCard({ pending, locale }: Props) {
  const { desk } = useProductTransport();
  const t = useTranslations("chat");
  const { expectedUpdatedAt } = pending;
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "queued" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function confirmSend() {
    if (!expectedUpdatedAt) return;
    setStatus("sending");
    setError(null);
    try {
      const response = await desk.emailSetup.drafts.send(pending.draftId, { expectedUpdatedAt });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? localizedCopy(locale, "Could not send email.", "无法发送邮件。", "メールを送信できませんでした。"));
      }
      setStatus(response.status === 202 ? "queued" : "sent");
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : localizedCopy(locale, "Could not send email.", "无法发送邮件。", "メールを送信できませんでした。"));
    }
  }

  return (
    <article className="om-chat-saved-card" aria-label={localizedCopy(locale, "Confirm email send", "确认发送邮件", "メール送信の確認")}>
      <div style={{ display: "grid", gap: "0.25rem", fontSize: "0.875rem" }}>
        {pending.fromEmail ? (
          <div><strong>{localizedCopy(locale, "From:", "发件人：", "差出人：")}</strong> {pending.fromEmail}</div>
        ) : null}
        {pending.toEmails.length > 0 ? (
          <div><strong>{localizedCopy(locale, "To:", "收件人：", "宛先：")}</strong> {pending.toEmails.join(", ")}</div>
        ) : null}
        {pending.ccEmails?.length ? (
          <div><strong>Cc:</strong> {pending.ccEmails.join(", ")}</div>
        ) : null}
        {pending.bccEmails?.length ? (
          <div><strong>Bcc:</strong> {pending.bccEmails.join(", ")}</div>
        ) : null}
        {pending.subject ? (
          <div><strong>{localizedCopy(locale, "Subject:", "主题：", "件名：")}</strong> {pending.subject}</div>
        ) : null}
        {pending.externalDomains.length > 0 ? (
          <div className="om-hint" style={{ display: "flex", alignItems: "center", gap: "0.35rem", color: "var(--amber)" }}>
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {localizedCopy(
                locale,
                `External recipients: ${pending.externalDomains.join(", ")}`,
                `包含外部域名收件人：${pending.externalDomains.join(", ")}`,
                `外部ドメインの宛先が含まれます：${pending.externalDomains.join(", ")}`,
              )}
            </span>
          </div>
        ) : null}
      </div>
      {status === "sent" ? (
        <span className="om-hint">{localizedCopy(locale, "Email sent.", "邮件已发送。", "メールを送信しました。")}</span>
      ) : status === "queued" ? (
        <span className="om-hint">{localizedCopy(locale, "Email queued for delivery.", "邮件已加入发送队列。", "メールを送信キューに入れました。")}</span>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem" }}>
          <button
            type="button"
            className="om-button om-button-primary"
            disabled={!expectedUpdatedAt || status === "sending"}
            onClick={() => void confirmSend()}
          >
            <Send size={14} aria-hidden="true" />
            {status === "sending"
              ? localizedCopy(locale, "Sending...", "正在发送...", "送信中...")
              : localizedCopy(locale, "Confirm & send", "确认并发送", "確認して送信")}
          </button>
          {!expectedUpdatedAt ? <span className="om-hint">{t("emailSendReviewUnavailable")}</span> : null}
          {error ? <span className="om-hint" role="alert">{error}</span> : null}
        </div>
      )}
    </article>
  );
}
