"use client";
import { SharedUpdateActionStatus } from "./SharedUpdateActionStatus";
import { updateNewsPreview, type SharedUpdateAction } from "@/lib/shared-update-actions";
import { ChevronRight } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { todayUpdateHeadline } from "@/lib/today-model";
import { updateMessageParts, updateMessageText } from "@/lib/update-message";
import type { ChatMessage } from "@/lib/types";
export function UpdateMessageCard({
  message,
  unread,
  compact = false,
  actions = [],
  onOpen,
}: {
  message: ChatMessage;
  actions?: SharedUpdateAction[];
  unread?: boolean;
  compact?: boolean;
  onOpen: () => void;
}) {
  const locale = useLocale();
  const summary = todayUpdateHeadline(updateNewsPreview(updateMessageParts(message)[0]?.text ?? "",Boolean(message.calendarGap))).replace(/\s+/g, " ").trim();
  const updateCount = message.updateThread?.unreadUpdateCount ?? message.updateThread?.unreadCount ?? 0;
  const updated = Boolean(message.updateThread?.updateCount && updateCount);
  const isUnread = unread === false ? false : message.updateThread ? !message.updateThread.read : unread;
  const badge = updated ? localizedCopy(locale, "Updated", "有更新", "更新あり") + " · " + updateCount : localizedCopy(locale, "New", "新", "新着");


  if (compact) {
    return (
      <button
        type="button"
        id={"update-" + message.id}
        className="om-update-message-card om-update-message-card-compact"
        onClick={onOpen}
      >
        <span className="om-update-message-content">
          <span className="om-update-message-prose">{summary}</span>
          <SharedUpdateActionStatus actions={actions} />
        </span>
        {isUnread && (
          <span
            className={updated ? "om-today-unread om-update-thread-updated" : "om-today-unread"}
            aria-label={localizedCopy(locale, "Unread", "未读", "未読")}
          >
            {badge}
          </span>
        )}
        <ChevronRight size={17} className="om-update-chevron" aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      id={"update-" + message.id}
      className="om-update-message-card"
      onClick={onOpen}
    >
      <span className="om-update-message-prose">{todayUpdateHeadline(updateNewsPreview(updateMessageText(message),Boolean(message.calendarGap)))}</span>
      <SharedUpdateActionStatus actions={actions} />
      <span className="om-update-message-meta">
        {isUnread && <span className={updated ? "om-today-unread om-update-thread-updated" : "om-today-unread"}>{badge}</span>}
        {message.createdAt && (
          <time dateTime={message.createdAt}>
            {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(message.createdAt))}
          </time>
        )}
      </span>
    </button>
  );
}
