"use client";
import type { MouseEvent } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import type { InboxMessageListItem } from "@/lib/types";
import styles from "./email-aging.module.css";
export function EmailDeliveries({ message, onOpen }: {
  message: InboxMessageListItem;
  onOpen: (id: string, event: MouseEvent) => void;
}) {
  const locale = useLocale();
  const copies = message.deliveryCopies;
  if (!copies || copies.length < 2) return null;
  return <details className={styles.deliveries} onClick={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
    <summary>{localizedCopy(locale, `Received at ${copies.length} addresses`, `已送达 ${copies.length} 个邮箱`, `${copies.length} 件のアドレスで受信`)}</summary>
    <div>{copies.map(copy => <button key={copy.id} type="button" className="om-button om-button-quiet"
      onClick={event => { event.stopPropagation(); onOpen(copy.id, event); }}>
      <span>{copy.accountEmail || localizedCopy(locale, "Connected mailbox", "已连接邮箱", "接続済みメールボックス")}</span>
      <span>{copy.isUnread ? localizedCopy(locale, "Unread", "未读", "未読") : localizedCopy(locale, "Read", "已读", "既読")}</span>
    </button>)}</div>
  </details>;
}
