"use client";
import { useRef, useState } from "react";
import { Repeat2 } from "lucide-react";
import { useLocale } from "next-intl";
import type { NotificationRuleProposal } from "@/lib/email-types";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCategoryManagerCache } from "@/components/email/category-manager-cache";
import styles from "./notification-rule-suggestion.module.css";
export function NotificationRuleSuggestion({ proposal }: { proposal: NotificationRuleProposal }) {
  const locale = useLocale();
  const t = (en: string, zh: string, ja: string) => locale.startsWith("ja") ? ja : locale.startsWith("zh") ? zh : en;
  const { mailTriageRules } = useProductTransport();
  const { invalidate: invalidateCategoryManagerCache } = useCategoryManagerCache();
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const github = proposal.pattern === "github-pr";
  const title = t("Review suggested rule", "查看建议规则", "ルールの提案を確認");
  const formatDate = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });

  async function approve() {
    if (saving.current) return;
    const errorMessage = t("Could not approve the rule.", "无法批准规则。", "ルールを承認できませんでした。");
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await mailTriageRules.saveTriageRuleSet({
        groups: proposal.groups,
        target: { kind: "workflow", view: "fyi" },
      }, undefined, errorMessage);
      if (!response.ruleSet) throw new Error(errorMessage);
      invalidateCategoryManagerCache();
      dialog.current?.close();
      setApproved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : errorMessage);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (approved) return <div className={styles.suggestion} role="status">{t("Rule approved for future mail.", "规则已批准，将应用于未来的邮件。", "承認しました。今後のメールに適用されます。")}</div>;

  return <>
    <div className={styles.suggestion}>
      <Repeat2 size={18} aria-hidden="true" />
      <span>{t(proposal.matches.length + " similar notifications in 24 hours", "24 小时内有 " + proposal.matches.length + " 封类似通知", "24時間以内に同様の通知が " + proposal.matches.length + " 件")}</span>
      <button className="om-button om-button-secondary" type="button" onClick={() => dialog.current?.showModal()}>{title}</button>
    </div>
    <dialog ref={dialog} className={styles.dialog} aria-label={title} onCancel={event => { if (busy) event.preventDefault(); }}>
      <h2>{title}</h2>
      <p className={styles.mailbox}>{proposal.mailbox}</p>
      <h3>{t("Match all of these", "满足所有这些条件", "すべての条件に一致")}</h3>
      <dl className={styles.conditions}>
        <dt>{t("Sender is", "发件人为", "送信者")}</dt><dd>{proposal.sender}</dd>
        <dt>{github ? t("Notification type", "通知类型", "通知の種類") : t("Subject starts with", "主题开头", "件名の先頭")}</dt>
        <dd>{github ? t("Routine GitHub PR update", "GitHub PR 常规更新", "GitHub PR の定型通知") : proposal.pattern}</dd>
      </dl>
      {!github ? <p className={styles.mailbox}>{t("Warnings and requests stay in normal triage.", "警告和请求仍会正常分类。", "警告や依頼は通常どおり仕分けされます。")}</p> : null}
      <h3>{t("Future matches", "未来匹配的邮件", "今後一致するメール")}</h3>
      <p>{github
        ? t("Reuse PR summary and keep open review status · Skip AI triage", "复用 PR 摘要并保留待审状态 · 跳过 AI 分类", "PR 要約と未完了のレビュー状態を保持 · AI 仕分けを省略")
        : t("Route to FYI · Skip AI triage", "归为知悉 · 跳过 AI 分类", "参考に分類 · AI 仕分けを省略")}</p>
      <h3>{t(proposal.matches.length + " recent emails match", "最近有 " + proposal.matches.length + " 封邮件匹配", "最近の一致メール " + proposal.matches.length + " 件")}</h3>
      <ul className={styles.matches}>
        {(expanded ? proposal.matches : proposal.matches.slice(0, 3)).map(message => <li key={message.id}>
          <a href={"?message=" + encodeURIComponent(message.id)}>{message.subject}</a>
          <time dateTime={message.receivedAt}>{formatDate.format(new Date(message.receivedAt))}</time>
        </li>)}
      </ul>
      {!expanded && proposal.matches.length > 3 ? <button type="button" className="om-button om-button-ghost" onClick={() => setExpanded(true)}>{t("View all " + proposal.matches.length, "查看全部 " + proposal.matches.length + " 封", "全 " + proposal.matches.length + " 件を表示")}</button> : null}
      {proposal.excluded ? <p className={styles.excluded}>{t("Excluded", "不匹配", "対象外")} · <a href={"?message=" + encodeURIComponent(proposal.excluded.id)}>{proposal.excluded.subject}</a></p> : null}
      <p className={styles.mailbox}>{t("Applies to future mail after approval.", "批准后仅应用于未来邮件。", "承認後、今後のメールに適用されます。")}</p>
      {error ? <p role="alert">{error}</p> : null}
      <div className={styles.actions}>
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => dialog.current?.close()}>{t("Cancel", "取消", "キャンセル")}</button>
        <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void approve()}>{t("Approve rule", "批准规则", "ルールを承認")}</button>
      </div>
    </dialog>
  </>;
}
