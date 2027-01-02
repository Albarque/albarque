import { useState } from "react";
import { ACTIVITY_REVIEWS_PER_HOUR, NUTRITION, WORKOUT } from "@/lib/extensions/access";
import { useLocale } from "next-intl";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { text } from "./copy";
import type { ActivityReview, TrainingOverview } from "@/lib/server/extensions/training";
import type { Copy } from "./copy";
import { announceExtensionsChanged, extensionsApi, useGo } from "./extensions-client";
import styles from "./extensions.module.css";
/** `assistant`: whether this edition has one to ask for a review. */
export function TrainingReview({ data, nutrition, assistant = true, copy: c, reload }: {
  data: TrainingOverview; nutrition: boolean; assistant?: boolean; copy: Copy; reload: () => void;
}) {
  const locale = useLocale();
  const [result, setResult] = useState<ActivityReview>();
  const labels = nutritionExtension.collections.find(c => c.id === "profile")?.fields.find(f => f.name === "activity")?.optionLabels;
  const label = (key: string) => text(labels?.[key], locale) || key;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryTime, setRetryTime] = useState<string>();
  const go = useGo();
  const evidence = data.review?.revision;
  const proposal = result?.proposal;
  const review = async () => {
    if (!evidence || busy) return;
    setBusy(true);
    try { setResult(await extensionsApi.reviewActivity(evidence, locale)); }
    catch (error) {
      const failure = error as { status?: number; body?: { retryAfterSeconds?: number } };
      const seconds = failure?.body?.retryAfterSeconds;
      if (failure?.status === 429 && seconds && Number.isFinite(seconds)) {
        setRetryTime(new Date(Date.now() + seconds * 1000).toLocaleTimeString(locale));
      }
      setFailed(true);
    }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!proposal || !evidence || busy) return;
    setBusy(true);
    try {
      await extensionsApi.applyActivity(evidence, proposal.activity, proposal.revision);
      announceExtensionsChanged();
      reload();
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  return <section className={styles.panel}>
    <div className={styles.chartHead}>
      <h3 className={styles.panelTitle}>{c("Training and nutrition", "运动与营养", "運動と栄養")}</h3>
      <button className="om-button om-button-quiet" onClick={() => go(nutrition ? "/extensions/workout" : "/extensions/nutrition?view=goals")}>
        {nutrition ? c("Open Workout", "打开运动训练", "ワークアウトを開く") : c("Review in Nutrition", "在营养记录中查看", "栄養記録で確認")}
      </button>
    </div>
    <button type="button" className={styles.linkButton} onClick={() => go(`/extensions?tab=installed&manage=${nutrition ? NUTRITION : WORKOUT}`)}>
      {c("Manage connection", "管理连接", "連携を管理")}
    </button>
    {data.partial && <p role="status">{c("Partial history. No goal changes suggested.", "历史记录不完整，不建议调整目标。", "一部の履歴のみのため目標変更は提案しません。")}</p>}
    <details className={styles.detailDisclosure}>
      <summary>{c("Completed sessions over four weeks", "过去四周完成的训练", "過去4週間に完了した運動")}</summary>
      <p>{c("Sessions with the same date, name and duration in both logs count once.",
        "两处记录中日期、名称和时长均相同的训练只计一次。", "両方の記録で日付・名前・時間が一致する運動は1回として数えます。")}</p>
      {data.weeks.map(w => <p key={w.from}>{w.from} – {w.to} · {w.days ? c(`${w.days} days, ${w.minutes} min`, `${w.days} 天，${w.minutes} 分钟`, `${w.days}日、${w.minutes}分`) : c("No log", "无记录", "記録なし")}</p>)}
    </details>
    <details className={styles.detailDisclosure}>
      <summary>{c("Meal times and activity in the last seven days", "近七天用餐时间和运动", "直近7日の食事時刻と運動")}</summary>
      {data.days.map(d => <p key={d.date}>{d.date} · {d.minutes ?? "—"} min · {d.kcal ?? "—"} kcal · {d.mealTimes.join(", ") || "—"}</p>)}
      <p>{c("A dash means unlogged.", "横线表示未记录。", "横線は記録なしを示します。")}</p>
    </details>
    {assistant && nutrition && !data.partial && data.target != null && data.weeks.some(w => !w.days) && <p className={styles.muted}>{c(
      "To request a review, log at least one completed session in each of the four weeks shown above.",
      "上方列出的四周内，每周至少记录一次已完成的训练，才能请 Alba 复核。",
      "確認を依頼するには、上記の4週間にそれぞれ1回以上、完了した運動を記録してください。")}</p>}
    {assistant && nutrition && evidence && <div className={styles.note}>
      <strong>{c("Review activity level", "复核活动量", "活動量を見直す")}</strong>
      {result ? <p role="status">{result.reason}</p> : <p>{c(
        "If you ask, Alba sends weekly training totals and your activity setting to your AI provider. You decide whether to change it.",
        "仅在你请求时，Alba 会将每周训练汇总和活动量设置发送给 AI 服务。由你决定是否更改。",
        "依頼すると、Alba が週ごとの運動集計と活動量の設定を AI プロバイダーに送ります。変更するかは自分で決められます。")}</p>}
      {!result && !retryTime && <p>{c(
        `Your provider may charge for this request. You can request up to ${ACTIVITY_REVIEWS_PER_HOUR} reviews per hour.`,
        `AI 服务可能收费。每小时最多可请求 ${ACTIVITY_REVIEWS_PER_HOUR} 次复核。`,
        `プロバイダーの料金が発生する場合があります。確認の依頼は1時間に${ACTIVITY_REVIEWS_PER_HOUR}回までです。`)}</p>}
      {retryTime && <p role="alert">{c(`Hourly review limit reached. Try again at ${retryTime}.`,
        `已达到每小时复核上限，请在 ${retryTime} 后重试。`, `1時間の確認上限に達しました。${retryTime} 以降に再試行してください。`)}</p>}
      {failed ? <button className="om-button" onClick={() => { setFailed(false); setRetryTime(undefined); setResult(undefined); reload(); }}>{c("Refresh before retrying", "刷新后重试", "更新して再試行")}</button>
        : !result ? <button type="button" className="om-button" disabled={busy} onClick={review}>{busy
          ? c("Reviewing…", "复核中…", "確認中…") : c("Ask Alba to review", "请 Alba 复核", "Alba に確認を依頼")}</button>
        : proposal ? <>
          <p>{label(proposal.previous)} → {label(proposal.activity)} · {proposal.before} → {proposal.after} kcal</p>
          <div className={styles.convert}>
            <button type="button" className="om-button" disabled={busy} onClick={() => setResult(undefined)}>{c("Keep current", "维持现状", "変更しない")}</button>
            <button type="button" className="om-button om-button-primary" disabled={busy} onClick={apply}>{c("Apply activity change", "确认调整活动量", "活動量を変更")}</button>
          </div>
        </> : <p>{c("No change suggested.", "未建议更改。", "変更の提案はありません。")}</p>}
    </div>}
  </section>;
}
