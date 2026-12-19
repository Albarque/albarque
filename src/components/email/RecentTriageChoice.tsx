"use client";
import { useLocale } from "next-intl";
import { isRecentTriageInProgress, RECENT_TRIAGE_DAYS, type RecentTriageDays, type RecentTriageStatus } from "@/lib/email-recent-triage";
function useText() {
  const locale = useLocale();
  return (en: string, cn: string, ja: string) => locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
}
/** Asked once whenever Automatic AI is turned on: how much mail from before that moment to sort. */
export function RecentTriageChoice({ value, onChange, disabled, confirming = false }: { confirming?: boolean; value: RecentTriageDays; onChange: (days: RecentTriageDays) => void; disabled?: boolean }) {
  const text = useText();
  const labels: Record<RecentTriageDays, string> = confirming ? {
    0: text("New mail only", "仅新邮件", "新着メールのみ"),
    3: text("Last 3 days and new mail", "最近 3 天和新邮件", "過去 3 日間と新着メール"),
    7: text("Last 7 days and new mail", "最近 7 天和新邮件", "過去 7 日間と新着メール"),
  } : {
    0: text("Don't sort older mail", "不整理之前的邮件", "以前のメールは整理しない"),
    3: text("Last 3 days", "最近 3 天", "過去 3 日間"),
    7: text("Last 7 days", "最近 7 天", "過去 7 日間"),
  };
  return (
    <div className="om-recent-triage-choice">
      <label>
        {confirming ? <span className="om-account-question">{text("Which emails should Alba sort?", "Alba 应整理哪些邮件？", "Alba が整理するメール")}</span>
          : text("Also sort recent mail", "同时整理近期邮件", "最近のメールも整理する")}
        <select
          autoFocus={confirming}
          name="recentTriageDays"
          value={value}
          disabled={disabled}
          onChange={event => onChange(Number(event.target.value) as RecentTriageDays)}
        >
          {RECENT_TRIAGE_DAYS.map(days => <option key={days} value={days}>{labels[days]}</option>)}
        </select>
      </label>
      <p className="om-hint">
        {confirming && !value ? text("Alba will only sort new mail.", "Alba 只会整理新邮件。", "新着メールだけを整理します。") : text(
          "Up to 200 messages are sorted in the background after new mail. Older mail stays searchable.",
          "最多 200 封，在新邮件之后于后台整理。更早的邮件仍可搜索。",
          "最大 200 件を、新着メールの後にバックグラウンドで整理します。それより前のメールも検索できます。",
        )}
      </p>
    </div>
  );
}
/** One line in the account disclosure while (or after) recent mail is sorted. */
export function RecentTriageProgress({ status, onCancel, busy }: { status: RecentTriageStatus; onCancel: () => void; busy?: boolean }) {
  const text = useText();
  const done = status.queued - status.remaining;
  const sortingLine = status.queued > 0
    ? text(`Sorting recent mail: ${done} of ${status.queued}`, `正在整理近期邮件：${done} / ${status.queued}`, `最近のメールを整理中：${done} / ${status.queued}`)
    : text("Sorting recent mail…", "正在整理近期邮件…", "最近のメールを整理中…");
  const line = {
    importing: text("Importing Gmail… Recent-mail sorting is in progress.", "正在导入 Gmail，近期邮件整理仍在进行。", "Gmail を取り込み中です。最近のメールの整理は進行中です。"),
    sorting: sortingLine,
    done: text(`Sorted ${status.sorted} recent emails`, `已整理 ${status.sorted} 封近期邮件`, `最近のメール ${status.sorted} 件を整理しました`),
    paused: text("Recent-mail sorting stopped because Automatic AI changed", "自动 AI 设置已变更，近期邮件整理已停止", "AI自動支援の設定が変わったため、最近のメールの整理が停止しました"),
    cancelled: text("Recent-mail sorting cancelled", "近期邮件整理已取消", "最近のメールの整理をキャンセルしました"),
  }[status.status];
  return (
    <p className="om-hint om-recent-triage-progress" role="status">
      {line}
      {isRecentTriageInProgress(status.status)
        ? <> <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={onCancel}>{text("Cancel", "取消", "キャンセル")}</button></>
        : null}
    </p>
  );
}
