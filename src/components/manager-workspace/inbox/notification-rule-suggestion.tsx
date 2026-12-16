"use client";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Mail, Repeat2, X } from "lucide-react";
import { useLocale } from "next-intl";
import type { NotificationRuleProposal } from "@/lib/email-types";
import { notificationRuleTarget } from "@/lib/email-notification-rule";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCategoryManagerCache } from "@/components/email/category-manager-cache";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { EmailSourcePreviewSheet } from "../EmailSourcePreviewSheet";
import styles from "./notification-rule-suggestion.module.css";
const previewLimit = 3;

function SampleEmailButton({ subject, dateTime, dateLabel, disabled, onClick }: {
  subject: string;
  dateTime?: string;
  dateLabel?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const subjectId = useId();
  const dateId = useId();
  return (
    <button type="button" className={styles.emailRow} disabled={disabled} aria-labelledby={subjectId} aria-describedby={dateTime ? dateId : undefined} aria-haspopup="dialog" onClick={onClick}>
      <span id={subjectId} className={styles.subject}>{subject}</span>
      {dateTime && <time id={dateId} dateTime={dateTime}>{dateLabel}</time>}
      <ChevronRight className={styles.rowChevron} size={16} aria-hidden="true" />
    </button>
  );
}

export function NotificationRuleSuggestion({ proposal }: { proposal: NotificationRuleProposal }) {
  const locale = useLocale();
  const t = (en: string, zh: string, ja: string) => locale.startsWith("ja") ? ja : locale.startsWith("zh") ? zh : en;
  const { mailTriageRules } = useProductTransport();
  const { invalidate: invalidateCategoryManagerCache } = useCategoryManagerCache();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const previewTitleId = useId();
  const [previewId, setPreviewId] = useState<string>();
  const titleId = useId();
  const scopeId = useId();
  const effectId = useId();
  const matchesId = useId();
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const github = proposal.pattern === "github-pr";
  const title = t("Review suggested rule", "查看建议规则", "ルールの提案を確認");
  const noSubject = t("(No subject)", "（无主题）", "（件名なし）");
  const formatDate = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  const excluded = proposal.excluded;
  const matchCount = proposal.matches.length;
  const visibleMatches = expanded ? proposal.matches : proposal.matches.slice(0, previewLimit);

  function openReview() {
    dialog.current?.showModal();
    heading.current?.focus();
  }

  useLayoutEffect(() => {
    const preview = previewDialog.current;
    if (previewId && preview && !preview.open) preview.showModal();
  }, [previewId]);

  function closePreview() {
    previewDialog.current?.close();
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
        target: notificationRuleTarget,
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
      <button className="om-button om-button-secondary" type="button" aria-haspopup="dialog" onClick={openReview}>{title}</button>
    </div>
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={`${scopeId} ${effectId}`}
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
          <p id={effectId}>{github
            ? t(
              "Reuse the PR summary and preserve open reviews. Skip AI triage.",
              "复用 PR 摘要，保留待审状态并跳过 AI 分类。",
              "PR の要約を再利用し、レビューを未完了のままにして、AI 仕分けを省略します。",
            )
            : t(
              "Route to FYI and skip AI triage. Warnings and requests follow normal triage.",
              "归为知悉并跳过 AI 分类。警告和请求仍会正常分类。",
              "参考に分類し、AI 仕分けを省略します。警告や依頼は通常どおり仕分けされます。",
            )}</p>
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
                className="om-button om-button-quiet"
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
                <SampleEmailButton
                  subject={message.subject || noSubject}
                  dateTime={message.receivedAt}
                  dateLabel={formatDate.format(new Date(message.receivedAt))}
                  disabled={busy}
                  onClick={() => setPreviewId(message.id)}
                />
              </li>
            ))}
          </ul>
        </section>

        {excluded && (
          <section className={styles.excluded}>
            <h3>{t("Excluded example", "不匹配的示例", "対象外の例")}</h3>
            <SampleEmailButton
              subject={excluded.subject || noSubject}
              disabled={busy}
              onClick={() => setPreviewId(excluded.id)}
            />
          </section>
        )}
      </div>

      <footer className={styles.footer}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.footerRow}>
          <p className={styles.note} id={scopeId}>{t("Future mail only", "仅应用于今后的邮件", "今後のメールにのみ適用")}</p>
          <div className={styles.actions}>
            <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => dialog.current?.close()}>{t("Cancel", "取消", "キャンセル")}</button>
            <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void approve()}>
              {busy ? t("Approving…", "正在批准…", "承認中…") : t("Approve rule", "批准规则", "ルールを承認")}
            </button>
          </div>
        </div>
      </footer>
    </dialog>

    <DismissibleDialog
      ref={previewDialog}
      className={`${styles.dialog} ${styles.previewDialog}`}
      aria-labelledby={previewTitleId}
      onClose={event => { if (!event.currentTarget.open) setPreviewId(undefined); }}
      onDismiss={closePreview}
    >
      <header className={styles.previewBar}>
        <Mail size={18} aria-hidden="true" />
        <h2 id={previewTitleId}>{t("Email preview", "邮件预览", "メールのプレビュー")}</h2>
        <button type="button" className="om-button om-button-ghost" onClick={closePreview}>
          <X size={16} aria-hidden="true" />
          {t("Close", "关闭", "閉じる")}
        </button>
      </header>
      {previewId && (
        <div className={styles.previewContent}>
          <EmailSourcePreviewSheet key={previewId} emailId={previewId} embedded onBack={closePreview} />
        </div>
      )}
    </DismissibleDialog>
  </>;
}
