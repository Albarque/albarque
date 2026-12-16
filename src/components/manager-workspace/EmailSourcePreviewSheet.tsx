"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { RenderAttachmentDownload } from "@/components/email/EmailAttachments";
import { EmailConversationReader } from "@/components/email/EmailConversationReader";
import { formatRelativeDate } from "@/components/manager-desk/helpers";
import { NestedBackButton } from "@/components/primitives/NestedBack";
import type { InboxMessageDetail } from "@/lib/types";
import type { ReviewPacketSummary } from "@/lib/types";
export function EmailSourcePreviewSheet({
  packet,
  emailId,
  onBack,
  onSelectEmail,
  closeLabel,
  embedded = false,
  renderAttachmentDownload,
}: {
  packet?: ReviewPacketSummary;
  emailId: string;
  onBack: () => void;
  onSelectEmail?: (emailId: string) => void;
  closeLabel?: string;
  embedded?: boolean;
  renderAttachmentDownload?: RenderAttachmentDownload;
}) {
  const t = useTranslations("route.proposals");
  const { email } = useProductTransport();
  const sheetRef = useRef<HTMLElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const [result, setResult] = useState<{ emailId: string; message: InboxMessageDetail | null; error: string }>();
  const message = result?.emailId === emailId ? result.message : null;
  const loadError = result?.emailId === emailId ? result.error : "";
  const sources = packet?.sources?.length
    ? packet.sources
    : packet?.source?.email
      ? [packet.source.email]
      : [];
  const source =
    sources.find((item) => item.id === emailId);

  useEffect(() => {
    if (embedded) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    backButtonRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onBack();
        return;
      }
      if (event.key !== "Tab" || !sheetRef.current) return;
      const focusable = Array.from(
        sheetRef.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onBack, embedded]);

  if (useInputsChanged(emailId, t, email)) { setResult({ emailId, message: null, error: "" }); }
  useEffect(() => {
    const controller = new AbortController();
    void email.message(
      emailId,
      { request: t("loadEmailError"), missingMessage: t("loadEmailError") },
      { signal: controller.signal },
    )
      .then((message) => {
        if (!controller.signal.aborted) setResult({ emailId, message, error: "" });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ emailId, message: null, error: error instanceof Error ? error.message : t("loadEmailError") });
      });
    return () => controller.abort();
  }, [emailId, t, email]);

  const sender = message?.sender || source?.sender || t("proposalSource");
  const senderAddress = message?.fromEmail;
  const fullSender = senderAddress && !sender.toLowerCase().includes(senderAddress.toLowerCase())
    ? `${sender} <${senderAddress}>` : sender;

  return (
    <>
      {!embedded ? <div className="om-sheet-overlay om-proposal-sheet-overlay" aria-hidden="true" onClick={onBack} /> : null}
      <aside
        ref={sheetRef}
        className={`om-sheet om-proposal-sheet om-proposal-email-sheet${embedded ? " om-embedded-review" : ""}`}
        role={embedded ? undefined : "dialog"}
        aria-modal={embedded ? undefined : true}
        aria-labelledby={`proposal-source-title-${packet?.id ?? emailId}`}
      >
        <header className="om-sheet-header om-proposal-sheet-header">
          <div>
            <span className="om-proposal-board-kicker">{t("sourceEmail")}</span>
            <h2 id={`proposal-source-title-${packet?.id ?? emailId}`}>
              {message?.subject || source?.subject || t("emailSource")}
            </h2>
            <p className="quiet">
              {fullSender}
              {message?.receivedAt || source?.receivedAt
                ? ` | ${formatRelativeDate(message?.receivedAt || source?.receivedAt || "")}`
                : ""}
            </p>
          </div>
          {embedded ? null : closeLabel ? <button ref={backButtonRef} type="button" className="om-button om-button-secondary" onClick={onBack}><X size={16} aria-hidden="true" />{closeLabel}</button> : <NestedBackButton
            destination="proposalSourceEmail"
            buttonRef={backButtonRef}
            onBack={onBack}
            className="om-button om-button-secondary"
            iconSize={16}
          />}
        </header>
        <div className="om-sheet-body om-proposal-sheet-body om-proposal-email-sheet-body">
          {sources.length > 1 && onSelectEmail ? (
            <label className="om-proposal-source-picker">
              {t("sourceEmailPicker", { current: sources.findIndex((item) => item.id === emailId) + 1, total: sources.length })}
              <select
                className="om-input"
                value={emailId}
                onChange={(event) => onSelectEmail(event.target.value)}
              >
                {sources.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatRelativeDate(item.receivedAt)} | {item.subject}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {loadError ? (
            <p className="om-proposal-email-error" role="alert">
              {loadError}
            </p>
          ) : null}
          {!message && !loadError ? (
            <p className="quiet" role="status">
              {t("loadingEmail")}
            </p>
          ) : null}
          {message ? (
            <article className="om-proposal-email-content">
              <EmailConversationReader renderAttachmentDownload={renderAttachmentDownload} selectedMessageId={message.id} hostMetadata={{ messageId: message.id, fields: ["from", "date", "subject"] }} conversation={message.conversation} items={(message.thread?.length ? message.thread : [{ id: message.id, kind: "inbound" as const, fromLabel: message.sender, fromEmail: message.fromEmail || message.sender, toEmails: message.recipients ?? [], ccEmails: message.cc, bccEmails: message.bcc, subject: message.subject, bodyText: message.bodyText ?? message.preview, bodyHtml: message.bodyHtml, occurredAt: message.receivedAt }]).map(item => item.id === message.id ? { ...item, attachments: message.attachments } : item)} />
            </article>
          ) : null}
        </div>
      </aside>
    </>
  );
}
