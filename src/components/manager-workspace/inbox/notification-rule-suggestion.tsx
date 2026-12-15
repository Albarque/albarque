"use client";
import { useId, useRef, useState } from "react";
import { ChevronDown, Repeat2 } from "lucide-react";
import { useLocale } from "next-intl";
import type { NotificationRuleProposal } from "@/lib/email-types";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCategoryManagerCache } from "@/components/email/category-manager-cache";
import styles from "./notification-rule-suggestion.module.css";
const previewLimit = 3;

export function NotificationRuleSuggestion({ proposal }: { proposal: NotificationRuleProposal }) {
  const locale = useLocale();
  const t = (en: string, zh: string, ja: string) => locale.startsWith("ja") ? ja : locale.startsWith("zh") ? zh : en;
  const { mailTriageRules } = useProductTransport();
  const { invalidate: invalidateCategoryManagerCache } = useCategoryManagerCache();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const scopeId = useId();
  const matchesId = useId();
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const github = proposal.pattern === "github-pr";
  const title = t("Review suggested rule", "查看建议规则", "ルールの提案を確認");
  const formatDate = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });

  const matchCount = proposal.matches.length;
  const visibleMatches = expanded ? proposal.matches : proposal.matches.slice(0, previewLimit);

  function openReview() {
    dialog.current?.showModal();
    heading.current?.focus();
  }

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
      <span>{t(matchCount + " similar notifications in 24 hours", "24 小时内有 " + matchCount + " 封类似通知", "24時間以内に同様の通知が " + matchCount + " 件")}</span>
      <button className="om-button om-button-secondary" type="button" onClick={openReview}>{title}</button>
    </div>
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={scopeId}
      onCancel={event => { if (busy) event.preventDefault(); }}
    >
      <header className={styles.header}>
        <span className={styles.ruleIcon}><Repeat2 size={20} aria-hidden="true" /></span>
        <div>
          <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
          <p className={styles.mailbox}>{proposal.mailbox}</p>
        </div>
      </header>

      <div className={styles.body}>
        <section>
          <h3>{t("Match all of these", "满足所有这些条件", "すべての条件に一致")}</h3>
          <dl className={styles.conditions}>
            <dt>{t("Sender is", "发件人为", "送信者")}</dt>
            <dd>{proposal.sender}</dd>
            <dt>{github ? t("Notification type", "通知类型", "通知の種類") : t("Subject starts with", "主题开头", "件名の先頭")}</dt>
            <dd>{github ? t("Routine GitHub PR update", "GitHub PR 常规更新", "GitHub PR の定型通知") : proposal.pattern}</dd>
          </dl>
        </section>

        <section className={styles.effect}>
          <h3>{t("Future matches", "未来匹配的邮件", "今後一致するメール")}</h3>
          <p>{github
            ? t("Reuse the PR summary and keep open review status.", "复用 PR 摘要并保留待审状态。", "PR の要約を再利用し、未完了のレビュー状態を保持します。")
            : t("Route to FYI.", "归为知悉。", "参考に分類します。")}</p>
          <p>{t("Skip AI triage.", "跳过 AI 分类。", "AI 仕分けを省略します。")}</p>
          {!github && <p className={styles.note}>{t("Warnings and requests stay in normal triage.", "警告和请求仍会正常分类。", "警告や依頼は通常どおり仕分けされます。")}</p>}
        </section>

        <section>
          <div className={styles.previewHeader}>
            <h3>{t(
              `${matchCount} recent emails match`,
              `最近有 ${matchCount} 封邮件匹配`,
              `最近の一致メール ${matchCount} 件`,
            )}</h3>
            {matchCount > previewLimit && (
              <button
                type="button"
                className="om-button om-button-secondary"
                aria-expanded={expanded}
                aria-controls={matchesId}
                onClick={() => setExpanded(value => !value)}
              >
                {expanded
                  ? t("Show fewer", "收起", "一部を表示")
                  : t(`View all ${matchCount}`, `查看全部 ${matchCount} 封`, `全 ${matchCount} 件を表示`)}
                <ChevronDown className={styles.chevron} size={15} aria-hidden="true" />
              </button>
            )}
          </div>
          <ul id={matchesId} className={styles.matches}>
            {visibleMatches.map(message => (
              <li key={message.id}>
                <a href={"?message=" + encodeURIComponent(message.id)}>{message.subject}</a>
                <time dateTime={message.receivedAt}>{formatDate.format(new Date(message.receivedAt))}</time>
              </li>
            ))}
          </ul>
        </section>

        {proposal.excluded && (
          <section className={styles.excluded}>
            <h3>{t("Excluded example", "不匹配的示例", "対象外の例")}</h3>
            <a href={"?message=" + encodeURIComponent(proposal.excluded.id)}>{proposal.excluded.subject}</a>
          </section>
        )}
      </div>

      <footer className={styles.footer}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.footerRow}>
          <p className={styles.note} id={scopeId}>{t("Applies to future mail only.", "仅应用于未来的邮件。", "今後のメールのみに適用されます。")}</p>
          <div className={styles.actions}>
            <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => dialog.current?.close()}>{t("Cancel", "取消", "キャンセル")}</button>
            <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void approve()}>
              {busy ? t("Approving…", "正在批准…", "承認中…") : t("Approve rule", "批准规则", "ルールを承認")}
            </button>
          </div>
        </div>
      </footer>
    </dialog>
  </>;
}
