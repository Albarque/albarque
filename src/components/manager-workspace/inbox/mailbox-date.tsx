import { useLocale } from "next-intl";
import type { PendingEmailDraft } from "@/lib/types";
import styles from "./mailbox-panel.module.css";
export function MailboxDate({ item, mailbox, full = false }: { item: PendingEmailDraft; mailbox: "drafts" | "sent"; full?: boolean }) {
  const locale = useLocale();
  const zh = locale.startsWith("zh"), ja = locale.startsWith("ja");
  const value = mailbox === "drafts" ? item.createdAt : item.sentAt;
  const date = value ? new Date(value) : null;
  const confirmed = mailbox === "drafts" || item.state !== "delivery_unknown";
  if (!date || !Number.isFinite(date.getTime()) || !confirmed) return <span className={styles.date}>{mailbox === "drafts" ? ((locale === "ja" ? "作成日時不明" : zh ? "创建日期未知" : "Creation date unavailable")) : ((locale === "ja" ? "送信日時不明" : zh ? "发送日期未知" : "Send date unavailable"))}</span>;
  const label = mailbox === "drafts" ? ((locale === "ja" ? "作成日" : zh ? "创建于" : "Created")) : ((locale === "ja" ? "送信日" : zh ? "发送于" : "Sent"));
  const detail = `${label} ${new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date)}`;
  const short = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" as const } : {}) }).format(date);
  return <span className={styles.dateWrap}>
    <time className={styles.date} dateTime={value} aria-label={detail} title={detail}>{full ? detail : short}</time>
    {!full ? <span className={styles.dateTooltip} role="tooltip">{detail}</span> : null}
  </span>;
}
