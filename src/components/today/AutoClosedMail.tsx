"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import type { InboxMessageListItem } from "@/lib/types";
import { reopenEmailsInInbox, type RequestQueue } from "./today-mail-sync";
/**
 * Mail the system closed for the User: archived in Gmail, expired, long overdue
 * or answered by a later email. Closing is automatic, so this is where the
 * User sees what was closed and why, and puts back anything that should stay
 * open. It lists Done mail that carries the system's reason; it changes
 * nothing until the User restores a row.
 */

const SHOWN = 50;
const closedBySystem = /^(?:Closed automatically|Archived in Gmail)/;
/** What the User reads: the reason without the system's prefix. */
export function closeReason(message: Pick<InboxMessageListItem, "triage">) {
  const reason = message.triage.reason ?? "";
  if (reason.startsWith("Archived in Gmail")) return "Archived in Gmail.";
  const text = reason.replace(/^Closed automatically:\s*/, "").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : reason;
}
export function isClosedBySystem(message: Pick<InboxMessageListItem, "triage">) {
  return !message.triage.confirmedRequest && closedBySystem.test(message.triage.reason ?? "");
}
export function AutoClosedMail({ onOpen }: { onOpen: (emailId: string) => void }) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [rows, setRows] = useState<InboxMessageListItem[] | null>(null);
  const [error, setError] = useState(false);
  const [restoring, setRestoring] = useState<string[]>([]);
  const [failed, setFailed] = useState<string>();
  const { mailMessages } = useProductTransport();

  const load = useCallback((signal?: AbortSignal) => {
    mailMessages.listDoneEmailConversations(SHOWN * 2, "Could not load closed mail.", { signal })
      .then(payload => { if (!signal?.aborted) { setRows((payload.messages ?? []).filter(isClosedBySystem).slice(0, SHOWN)); setError(false); } })
      .catch(() => { if (!signal?.aborted) setError(true); });
  }, [mailMessages]);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function restore(message: InboxMessageListItem) {
    setRestoring(current => [...current, message.id]);
    setFailed(undefined);
    const queue: RequestQueue = message.triage.queue === "needs_reply" ? "needs_reply" : "to_do";
    const ok = await reopenEmailsInInbox(mailMessages, [message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)], queue);
    setRestoring(current => current.filter(id => id !== message.id));
    if (ok) setRows(current => current?.filter(row => row.id !== message.id) ?? current);
    else setFailed(message.id);
  }

  return <section className="om-today-dismissed-list" aria-label={l("Closed for you", "已为你关闭", "自動で閉じたもの")}>
    <header className="om-today-closed-header">
      <h2>{l("Closed for you", "已为你关闭", "自動で閉じたもの")}</h2>
      <p>{l(
        "Requests closed because they were archived in Gmail, expired, long overdue or answered by a later email. Restore anything that should stay open.",
        "因在 Gmail 中已归档、已过期、长期逾期或已有后续邮件答复而关闭的请求。需要保持打开的请随时恢复。",
        "Gmailでアーカイブされた、期限切れ、大幅に過ぎた、または後続のメールで対応済みのため閉じた依頼です。開いたままにしたいものは復元してください。")}</p>
    </header>
    {rows === null && !error && <p className="om-today-status" role="status">{l("Loading…", "正在加载…", "読み込み中…")}</p>}
    {error && <p role="alert">{l("Could not load closed mail.", "无法加载已关闭的邮件。", "閉じたメールを読み込めませんでした。")}{" "}
      <button type="button" className="om-button om-button-secondary" onClick={() => load()}>{l("Retry", "重试", "再試行")}</button></p>}
    {rows?.length === 0 && <p className="om-today-status">{l("Nothing has been closed for you yet.", "还没有为你关闭任何内容。", "まだ自動で閉じたものはありません。")}</p>}
    {rows?.map(message => <article key={message.id}>
      <button type="button" className="om-today-archive-open" aria-label={message.subject} onClick={() => onOpen(message.id)}>
        <strong>{message.subject || l("(No subject)", "（无主题）", "（件名なし）")}</strong>
        <span>{closeReason(message)}</span>
      </button>
      <button type="button" className="om-button om-button-secondary" disabled={restoring.includes(message.id)} onClick={() => void restore(message)}>
        {l("Restore", "恢复", "復元")}
      </button>
      {failed === message.id && <span role="alert">{l("Could not restore it. Try again.", "无法恢复，请重试。", "復元できませんでした。もう一度お試しください。")}</span>}
    </article>)}
  </section>;
}
