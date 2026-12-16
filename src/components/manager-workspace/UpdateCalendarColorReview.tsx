"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { DEFAULT_GOOGLE_EVENT_COLORS } from "@/lib/google-calendar-colors";
import { useProductTransport } from "@/lib/product-transport/context";
import { announceCalendarReviewDecision, announceCalendarReviewResolution, type CalendarReview as Review, type ColorDecision } from "@/lib/calendar-review-client";
export function UpdateCalendarColorReview({ id, disabled, onComplete }: {
  id: string; disabled: boolean; onComplete?: (status: "color_applied" | "color_kept") => void;
}) {
  const locale = useLocale(), l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const { calendarReview } = useProductTransport();
  const [review, setReview] = useState<Review>(), [busy, setBusy] = useState(true), [failed, setFailed] = useState(false);
  const [outcome, setOutcome] = useState<string>(), [attempt, setAttempt] = useState(0);
  const mounted = useRef(true), lock = useRef(false);
  if (useInputsChanged(id, attempt, calendarReview)) {
    setReview(undefined); setOutcome(undefined); setFailed(false); setBusy(true);
  }
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const value = await calendarReview.loadColor(id, controller.signal);
        if (!controller.signal.aborted) { setReview(value); if (value.dismissed) setOutcome(value.resolution ?? "resolved"); }
      } catch { if (!controller.signal.aborted) setFailed(true); }
      finally { if (!controller.signal.aborted) setBusy(false); }
    })();
    return () => { mounted.current = false; controller.abort(); };
  }, [id, attempt, calendarReview]);
  async function decide(action: ColorDecision) {
    if (!review || lock.current || disabled) return;
    lock.current = true; setBusy(true); setFailed(false);
    try {
      const status = await calendarReview.decideColor(id, action, review.revision);
      announceCalendarReviewResolution(id);
      announceCalendarReviewDecision();
      if (mounted.current) {
        setOutcome(status); onComplete?.(status);
      }
    } catch { if (mounted.current) { setFailed(true); setReview(undefined); } }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  if (outcome === "color_no_change") return <p role="status">{l("No scheme color change is needed for this event.", "此日程无需更改配色。", "この予定の色を変更する必要はありません。")}</p>;
  if (outcome) return <p role="status">{outcome === "color_applied" ? l("Scheme color applied.", "已应用配色方案的颜色。", "配色ルールの色を適用しました。") : outcome === "color_kept" ? l("Existing color kept.", "已保留现有颜色。", "現在の色を保持しました。") : l("This color proposal is resolved.", "此颜色建议已处理。", "この色の提案は解決済みです。")}</p>;
  const event = review?.comparison.events[0];
  const start = event?.startsAt && new Date(event.allDay ? event.startsAt.slice(0, 10) + "T00:00:00" : event.startsAt);
  const current = DEFAULT_GOOGLE_EVENT_COLORS.find(color => color.id === event?.colorId);
  const currentName = event?.displayColorName ?? (event?.displayColor && event.displayColor.toLowerCase() !== current?.background.toLowerCase() ? event.displayColor : current?.name) ?? event?.displayColor;
  const suggested = DEFAULT_GOOGLE_EVENT_COLORS.find(color => color.id === review?.comparison.suggestedColorId);
  return <section className="om-calendar-color-review" aria-label={l("Review calendar color", "审核日程颜色", "予定の色を確認")} aria-busy={busy}>
    {busy && !review && <p role="status">{l("Checking the event and color scheme…", "正在检查日程和配色方案…", "予定と配色ルールを確認中…")}</p>}
    {event && suggested && <>
      <h4>{event.title}</h4>
      {start && Number.isFinite(start.getTime()) && <p><time dateTime={event.startsAt}>
        {new Intl.DateTimeFormat(locale, { dateStyle: "medium", ...(!event.allDay ? { timeStyle: "short" } : {}) }).format(start)}
      </time></p>}
      <p>{l("Matched category", "匹配类别", "一致したカテゴリ")}: <strong>{review.comparison.suggestedCategory}</strong> · “{review.comparison.matchedKeyword}”</p>
      <div className="om-calendar-color-comparison">
        <p><span className="om-calendar-color-dot" style={{ backgroundColor: event.displayColor ?? current?.background }} /><span>{l("Current", "当前", "現在")}: {currentName}</span></p>
        <span aria-hidden="true">→</span>
        <p><span className="om-calendar-color-dot" style={{ backgroundColor: review.comparison.suggestedColor ?? suggested.background }} /><span>{l("Scheme", "方案", "ルール")}: {review.comparison.suggestedColorName ?? suggested.name}</span></p>
      </div>
      {event.canEdit ? <p>{l("The existing color may be intentional. Choose whether to use the scheme color or keep the existing color.", "现有颜色可能是有意设置的。请选择应用方案颜色，或保留现有颜色。", "現在の色は意図的に設定された可能性があります。配色ルールの色を使うか、現在の色を保持するか選べます。")}</p>
        : <p>{l("Albarque can’t change the color of this event. You can keep it or change it in the original calendar.", "Albarque 无法更改此日程的颜色。你可以保留当前颜色，或在原日历中更改。", "Albarque ではこの予定の色を変更できません。現在の色を保持するか、元のカレンダーで変更してください。")}</p>}
      {!event.canEdit && event.htmlLink && /^https:\/\/(?:www\.)?(?:google\.com|calendar\.google\.com)\//i.test(event.htmlLink) && <a href={event.htmlLink} target="_blank" rel="noreferrer">{l("Open original calendar", "打开原日历", "元のカレンダーを開く")}</a>}
      <div className="om-actions-row">
        <button className="om-button om-button-secondary" disabled={disabled || busy} onClick={() => void decide("keep_color")}>{l("Keep existing color", "保留现有颜色", "現在の色を保持")}</button>
        <button className="om-button om-button-primary" disabled={disabled || busy || !event.canEdit} onClick={() => void decide("apply_color")}>{l("Apply scheme color", "应用方案颜色", "ルールの色を適用")}</button>
      </div>
    </>}
    {failed && <div role="alert"><p>{l("The color change could not be confirmed. Reload the current event and scheme before deciding again.", "未能确认颜色更改。请重新加载日程和配色方案后再决定。", "色の変更を確認できませんでした。予定と配色ルールを再読み込みしてから確認してください。")}</p><button className="om-button" disabled={busy || disabled} onClick={() => setAttempt(value => value + 1)}>{l("Reload proposal", "重新加载建议", "提案を再読み込み")}</button></div>}
  </section>;
}
