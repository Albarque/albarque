"use client";
import { useEffect, useRef, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { AlarmClock, AlarmClockOff, AlertCircle, BellOff, Flag, Inbox, Paperclip, Pin } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { isSnoozed } from "@/lib/snooze";
import type { EmailMessageCommand, InboxMessageListItem } from "@/lib/types";
import { isCompactInboxViewport, canPinInboxMessage, formatInboxSender, inboxAccountBadgeLabel, formatShortDate, priorityClassName } from "./inbox-format";
import { getMessageTriage } from "./inbox-fallback-projection";
import { EmailDeliveries } from "./email-deliveries";
import { inboxRowDomId } from "./inbox-shortcuts";
export function InboxMessageListRow({
  message,
  checked,
  selected,
  pinBusy,
  showReceivingAccount = false,
  processingLabel,
  needsAction,
  onMarkerCommand,
  onLongPress,
  onSelect,
  onOpenDelivery,
  snoozeChip,
  unsnoozeLabel = "Unsnooze",
  onUnsnooze,
  mutedChip,
  onDragStart,
}: {
  message: InboxMessageListItem;
  checked: boolean;
  selected: boolean;
  pinBusy: boolean;
  showReceivingAccount?: boolean;
  processingLabel?: string;
  /** The label says why the conversation needs action, so it keeps its room. */
  needsAction?: boolean;
  onMarkerCommand: (
    command: Extract<EmailMessageCommand, "flag" | "unflag" | "pin" | "unpin">,
  ) => void;
  onLongPress: (
    message: InboxMessageListItem,
    sourceElement: HTMLElement,
    position?: { x: number; y: number },
  ) => void;
  onSelect: (event: ReactMouseEvent) => void;
  onOpenDelivery?: (id: string, event: ReactMouseEvent) => void;
  /** Localized snooze text, such as "Returns Tue 09:00" in the Snoozed view or "Snoozed until …" in search. */
  snoozeChip?: string;
  unsnoozeLabel?: string;
  onUnsnooze?: () => void;
  /** Localized "Muted" text, shown while the conversation is muted. */
  mutedChip?: string;
  /** Lets the row be dragged onto a category in the sidebar. */
  onDragStart?: (event: ReactDragEvent<HTMLElement>) => void;
}) {
  const locale = useLocale();
  const noSubject = localizedCopy(locale, "(no subject)", "（无主题）", "（件名なし）");
  const snoozed = isSnoozed(message.snoozedUntil);
  const snoozeText = snoozed ? snoozeChip ?? "" : "";
  const mutedText = message.mutedAt ? mutedChip ?? "" : "";
  const triage = getMessageTriage(message);
  const senderLabel = formatInboxSender(message);
  const openRequest = message.openRequest;
  // The newest message stays on the row; an earlier request it did not close is named here.
  const actionLine = openRequest
    ? `${localizedCopy(locale, "Still open: ", "仍未处理：", "未対応：")}${openRequest.suggestedAction || openRequest.summary || openRequest.subject}`
    : message.workflowState === "suggestions" && message.replyState === "none" && triage.source === "agent" ? triage.suggestedAction : undefined;
  const informationLine = actionLine || (triage.source === "agent" && triage.summary !== message.subject ? triage.summary : undefined) || message.cardPreview || message.preview;
  const accountSeparator = message.accountEmail?.lastIndexOf("@") ?? -1;
  const accountLocalPart = message.accountEmail && accountSeparator > 0
    ? message.accountEmail.slice(0, accountSeparator)
    : message.accountEmail;
  const accountDomain = message.accountEmail && accountSeparator > 0
    ? message.accountEmail.slice(accountSeparator)
    : "";
  const attachmentCount = message.attachments?.length ?? 0;
  const attachmentLabel = localizedCopy(locale, `${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}`, `${attachmentCount} 个附件`, `添付ファイル ${attachmentCount} 件`);
  const rowClassName = [
    "om-inbox-list-row",
    selected || checked ? "selected" : "",
    message.isUnread ? "unread" : "",
    priorityClassName(triage.priority),
  ]
    .filter(Boolean)
    .join(" ");
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  function clearLongPress() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }

  useEffect(() => clearLongPress, []);

  function excludesLongPress(target: EventTarget | null) {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest(
        "input, select, textarea, a, details, .om-inbox-row-markers button",
      ),
    );
  }

  function startLongPress(event: ReactPointerEvent<HTMLElement>) {
    if (
      (event.pointerType && event.pointerType !== "touch") ||
      !isCompactInboxViewport() ||
      excludesLongPress(event.target)
    )
      return;
    clearLongPress();
    const sourceElement = event.currentTarget;
    longPressStartRef.current = { x: event.clientX, y: event.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      if (!longPressStartRef.current) return;
      longPressStartRef.current = null;
      suppressNextClickRef.current = true;
      onLongPress(message, sourceElement);
    }, 500);
  }

  function moveLongPress(event: ReactPointerEvent<HTMLElement>) {
    const start = longPressStartRef.current;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12)
      clearLongPress();
  }

  function consumeLongPressClick(event: ReactMouseEvent) {
    if (!suppressNextClickRef.current) return false;
    suppressNextClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  const readStateLabel = message.isUnread ? localizedCopy(locale, "Unread", "未读", "未読") : localizedCopy(locale, "Read", "已读", "既読");

  return (
    <article
      id={inboxRowDomId(message.id)}
      role="option"
      aria-label={`${readStateLabel} ${senderLabel} ${message.subject || noSubject} ${message.cardPreview || message.preview}${snoozeText ? ` ${snoozeText}` : ""}${mutedText ? ` ${mutedText}` : ""}${processingLabel ? ` ${processingLabel}` : ""}${showReceivingAccount && message.accountEmail ? ` ${inboxAccountBadgeLabel(message)}` : ""}`}
      aria-selected={selected || checked}
      aria-busy={pinBusy}
      className={rowClassName}
      data-inbox-layout-key={`inbox-message-${message.id}`}
      draggable={onDragStart ? true : undefined}
      onDragStart={onDragStart}
      onClick={(event) => {
        if (!consumeLongPressClick(event)) onSelect(event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onLongPress(message, event.currentTarget, { x: event.clientX, y: event.clientY });
      }}
      onPointerCancel={clearLongPress}
      onPointerDown={startLongPress}
      onPointerLeave={clearLongPress}
      onPointerMove={moveLongPress}
      onPointerUp={clearLongPress}
    >
      <button
        type="button"
        className="om-inbox-list-row-button"
        onClick={(event) => {
          event.stopPropagation();
          if (consumeLongPressClick(event)) return;
          onSelect(event);
        }}
      >
        <span className="om-inbox-list-row-meta">
          <span className="om-inbox-list-row-sender">
            <span className="om-inbox-unread-marker-slot" aria-hidden="true">
              {message.isUnread ? (
                <span className="om-inbox-unread-marker" />
              ) : null}
            </span>
            <span className="om-inbox-list-row-sender-text" title={senderLabel}>
              {senderLabel}
            </span>
          </span>
          <time
            className="om-inbox-list-row-date"
            dateTime={message.receivedAt}
            title={new Date(message.receivedAt).toLocaleString()}
          >
            {formatShortDate(message.receivedAt)}
          </time>
        </span>
        <span
          className="om-inbox-list-row-subject"
          title={message.subject || noSubject}
        >
          {message.subject || noSubject}
        </span>
        <span className="om-inbox-list-row-preview-line">
          {snoozeText ? (
            <span className="om-snooze-chip" title={message.snoozedUntil ? new Date(message.snoozedUntil).toLocaleString() : undefined}>
              <AlarmClock size={11} aria-hidden="true" />{snoozeText}
            </span>
          ) : null}
          {mutedText ? (
            <span className="om-snooze-chip om-muted-chip">
              <BellOff size={11} aria-hidden="true" />{mutedText}
            </span>
          ) : null}
          {processingLabel ? <span className="om-inbox-processing-step" data-needs-action={needsAction || undefined} data-delivery-problem={message.replyState === "delivery_problem" || message.replyState === "failed"} title={needsAction ? processingLabel : triage.reason || processingLabel}>{processingLabel}</span> : null}
          {showReceivingAccount && message.accountEmail ? (
            <span
              className="om-inbox-account-badge"
              title={inboxAccountBadgeLabel(message)}
              aria-label={inboxAccountBadgeLabel(message)}
            >
              <Inbox size={11} aria-hidden="true" />
              <span className="om-inbox-account-badge-text">
                <span className="om-inbox-account-badge-local">{accountLocalPart}</span>
                {accountDomain ? <span className="om-inbox-account-badge-domain">{accountDomain}</span> : null}
              </span>
            </span>
          ) : null}
          {attachmentCount > 0 ? (
            <span
              className="om-inbox-list-row-attachment"
              role="img"
              aria-label={attachmentLabel}
              title={attachmentLabel}
            >
              <Paperclip size={13} aria-hidden="true" />
            </span>
          ) : null}
          {message.triage.reviewState === "delayed" ? (
            <span
              className="om-inbox-triage-retry"
              role="status"
              aria-label={localizedCopy(locale, "Triage delayed", "分类延迟", "仕分けが遅れています")}
              title={localizedCopy(locale, "Albarque could not finish triage for this email. Open it to reanalyze.", "Albarque 未能完成这封邮件的分类。打开邮件即可重新分析。", "Albarque はこのメールの仕分けを完了できませんでした。開くと再分析できます。")}
            >
              <AlertCircle size={13} aria-hidden="true" />
            </span>
          ) : null}
          <span className="om-inbox-list-row-preview">
            {informationLine}
          </span>
        </span>
      </button>
      <span
        className="om-inbox-row-markers"
        aria-label={`Markers for ${message.subject || "email"}`}
      >
        <button
          type="button"
          className={
            message.isFlagged
              ? "om-inbox-marker-button active"
              : "om-inbox-marker-button"
          }
          aria-label={`${message.isFlagged ? "Unflag" : "Flag"} ${message.subject || "email"}`}
          aria-pressed={message.isFlagged === true}
          title={message.isFlagged ? "Unflag" : "Flag"}
          onClick={(event) => {
            event.stopPropagation();
            onMarkerCommand(message.isFlagged ? "unflag" : "flag");
          }}
        >
          <Flag size={15} fill={message.isFlagged ? "currentColor" : "none"} />
        </button>
        {canPinInboxMessage(message) ? (
          <button
            type="button"
            className={
              message.isPinned
                ? "om-inbox-marker-button active"
                : "om-inbox-marker-button"
            }
            aria-pressed={message.isPinned === true}
            aria-label={
              pinBusy
                ? `Saving pin for ${message.subject || "email"}`
                : `${message.isPinned ? "Unpin" : "Pin"} ${message.subject || "email"}`
            }
            disabled={pinBusy}
            title={pinBusy ? "Saving pin" : message.isPinned ? "Unpin" : "Pin"}
            onClick={(event) => {
              event.stopPropagation();
              onMarkerCommand(message.isPinned ? "unpin" : "pin");
            }}
          >
            <Pin
              size={15}
              fill={message.isPinned ? "currentColor" : "none"}
            />
          </button>
        ) : null}
        {snoozed && onUnsnooze ? (
          <button
            type="button"
            className="om-inbox-marker-button"
            aria-label={`${unsnoozeLabel} ${message.subject || "email"}`}
            title={unsnoozeLabel}
            onClick={(event) => {
              event.stopPropagation();
              onUnsnooze();
            }}
          >
            <AlarmClockOff size={15} />
          </button>
        ) : null}
      </span>
      {onOpenDelivery && <EmailDeliveries message={message} onOpen={onOpenDelivery} />}
    </article>
  );
}
