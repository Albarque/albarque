"use client";
import { useLocale } from "next-intl";
import { emailActivity, emailAging, emailNeedsOlderReview, emailPresentationKey } from "@/lib/email-attention";
import { localizedCopy } from "@/lib/preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import type { InboxMessageListItem } from "@/lib/types";
import { EmailDeliveries } from "../manager-workspace/inbox/email-deliveries";
import { useTodayState } from "./today-state";
import { applyTodayTransition, dismissTodayItem, finishTodayItem, finishTodayItems, pinTodayItem, type FinishOptions, type TodayItem } from "./today-item-lifecycle";
import { emailIdsOf, requestQueueOf, runTodayInboxChange } from "./today-mail-sync";
import styles from "./older-email-review.module.css";
// Unlike Today's own rows, finishing a row here leaves its New acknowledgment on the mail card as it is.
const review: FinishOptions = { acknowledge: false };
const itemOf = (message: InboxMessageListItem): TodayItem => ({
  key: emailPresentationKey(message), card: "mail", title: message.subject,
  emailId: message.id, emailIds: emailIdsOf(message), queue: requestQueueOf(message),
});
export function OlderEmailReview({ owner, messages, now, loading, error, onRetry, onOpen }: {
  owner: string;
  messages: InboxMessageListItem[];
  now: Date;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpen: (id: string) => void;
}) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [today, changeToday] = useTodayState(owner);
  const { mailMessages } = useProductTransport();
  const rows = today ? messages.filter(message => emailNeedsOlderReview(message, now, today)) : [];
  function bringBack(message: InboxMessageListItem) {
    changeToday(state => pinTodayItem(state, emailPresentationKey(message), message).state);
  }
  function finish(message: InboxMessageListItem, kind: "done" | "dismissed") {
    const item = itemOf(message);
    const at = new Date().toISOString();
    void runTodayInboxChange(mailMessages, applyTodayTransition(changeToday, state => kind === "done"
      ? finishTodayItem(state, item, at, review) : dismissTodayItem(state, item, at, review)));
  }
  // One answer for everything that went quiet: these were handled elsewhere, or no longer matter.
  function finishAll() {
    const at = new Date().toISOString();
    const items = rows.map(itemOf);
    void runTodayInboxChange(mailMessages, applyTodayTransition(changeToday, state => finishTodayItems(state, items, at, review)));
  }
  return <section className={styles.panel} aria-label={l("Older Needs action items", "较早的待处理项目", "以前の対応が必要な項目")}>
    <p className={styles.note}>{l(
      "These emails have left today's shortlist. They stay in Needs action in Inbox, with their read status unchanged.",
      "这些邮件已移出今天的精选列表，仍保留在收件箱的需要处理中，已读状态不变。",
      "今日の候補から外れたメールです。受信トレイの「対応が必要」に残り、既読状態は変わりません。")}</p>
    <details className={styles.limits}><summary>{l("How long items stay here", "项目会保留多久", "ここに表示される期間")}</summary>
      <p>{l("No recent activity: after 7 days for replies and urgent mail, 5 days for other requests. Overdue: after a 3-day grace period. Review lasts 14 days, or 7 days for a previously confirmed expiry. After that, find the email in Inbox.",
        "无新动态：回复请求和紧急邮件 7 天后，其他请求 5 天后。逾期：3 天宽限期后。核对窗口为 14 天，先前已确认失效的项目为 7 天。之后仍可在收件箱找到邮件。",
        "更新なしは、返信依頼と緊急メールが7日後、その他の依頼が5日後に表示されます。期限超過は3日の猶予期間後です。確認期間は14日、以前に期限切れを確認した項目は7日です。その後も受信トレイで確認できます。")}</p>
    </details>
    {(loading || !today) && <p role="status">{l("Loading older items…", "正在加载较早的项目…", "以前の項目を読み込み中…")}</p>}
    {error && <p role="alert">{error} <button type="button" className="om-button om-button-secondary" onClick={onRetry}>{l("Retry", "重试", "再試行")}</button></p>}
    {!loading && !error && today && rows.length === 0 && <p>{l("No older items to review. You can still find all mail in Inbox.", "没有需要核对的较早项目，所有邮件仍可在收件箱找到。", "確認する以前の項目はありません。すべてのメールは受信トレイで確認できます。")}</p>}
    {!loading && !error && rows.length > 1 && <p className={styles.note}>
      <button type="button" className="om-button om-button-secondary" onClick={finishAll}>
        {l(`Mark all ${rows.length} done`, `全部 ${rows.length} 项标为完成`, `${rows.length} 件すべて完了にする`)}
      </button>
      {" "}{l("Use this when they were handled elsewhere or no longer matter. Each moves to Done in Inbox, where you can restore it.",
        "如果这些已在别处处理或不再需要，请使用此项。每封邮件会移到收件箱的已完成，可随时恢复。",
        "他で対応済み、または不要になった場合に使います。受信トレイの「完了」に移り、あとから戻せます。")}
    </p>}
    {!loading && !error && <div>{rows.map(message => {
      const aging = emailAging(message, now, today)!;
      const reason = aging.kind === "deadline" ? l("Deadline passed", "截止日期已过", "期限超過")
        : aging.kind === "expired" ? l("Expiry confirmed", "已确认失效", "期限切れ確認済み")
        : l("No recent activity", "近期无新动态", "最近の更新なし");
      return <article key={emailPresentationKey(message)} className={styles.row}>
        <span className={styles.reason}>{reason}</span>
        <button type="button" className={styles.title} onClick={() => onOpen(message.id)}>{message.subject || l("(No subject)", "（无主题）", "（件名なし）")}</button>
        {message.triage.suggestedAction && message.triage.suggestedAction !== message.subject &&
          <div>{message.triage.suggestedAction}</div>}
        {!message.triage.dueAt && /deadline|締切|期限|截止/i.test(message.triage.suggestedAction) &&
          <div className={styles.meta}>{l("No exact deadline recorded", "未记录具体截止日期", "具体的な期限は未記録")}</div>}
        <div className={styles.meta}>{message.sender || message.fromEmail} · <time dateTime={emailActivity(message)}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(emailActivity(message)))}</time></div>
        <EmailDeliveries message={message} onOpen={id => onOpen(id)} />
        <div className={styles.actions}>
          <button type="button" className="om-button om-button-secondary" onClick={() => bringBack(message)}>{l("Bring back to Today", "重新放回今天", "今日に戻す")}</button>
          <button type="button" className="om-button om-button-quiet" onClick={() => finish(message, "done")}>{l("Done", "已完成", "完了")}</button>
          <button type="button" className="om-button om-button-quiet" onClick={() => finish(message, "dismissed")}>{l("Dismiss", "移除", "非表示")}</button>
        </div>
      </article>;
    })}</div>}
  </section>;
}
