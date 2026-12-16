"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, CheckCircle2 } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { DEFAULT_GOOGLE_EVENT_COLORS, validGoogleColor } from "@/lib/google-calendar-colors";
import { useProductTransport } from "@/lib/product-transport/context";
import { announceCalendarReviewDecision, announceCalendarReviewResolution, type CalendarReview as Review, type ColorDecision } from "@/lib/calendar-review-client";
import type { CalendarComparison } from "@/lib/manual-calendar-consistency";
import type { ChatMessage } from "@/lib/types";
type Entry = { id: string; preview?: CalendarComparison; review?: Review; error?: boolean; result?: string };
const paletteColor = (id?: string) => DEFAULT_GOOGLE_EVENT_COLORS.find(color => color.id === id)?.background;
/** Each finding is independently revalidated and decided by the existing color endpoint. */
export function TodayCalendarColorGroup({ messages: initialMessages, onReview, onDone }: { messages: ChatMessage[]; onReview?: (message: ChatMessage) => void; onDone?: () => void }) {
  // Keep the open review stable when the feed removes resolved findings.
  // The parent keys this component by group and each decision is revalidated server-side.
  const [messages] = useState(initialMessages);
  const locale = useLocale();
  const { calendarReview } = useProductTransport();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const ids = messages.map(message => message.updateFinding?.id).filter((id): id is string => Boolean(id));
  const key = ids.join("|");
  const lock = useRef(false);
  const previews = () => messages.flatMap(message => message.updateFinding?.id ? [{ id: message.updateFinding.id, preview: message.updateFinding.calendarComparison }] : []);
  const [entries, setEntries] = useState<Entry[]>(previews);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ action: "apply_color" | "keep_color"; completed: number; total: number; uncertain: number }>();
  const [activeId, setActiveId] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  if (useInputsChanged(key, attempt)) { setEntries(previews()); setSelected([]); setBusy(false); }
  useEffect(() => {
    const controller = new AbortController();
    for (const id of ids) {
      void (async () => {
        try {
          const review = await calendarReview.loadColor(id, controller.signal);
          if ((review.dismissed && review.resolution !== "color_no_change") || review.comparison.events.length !== 1) throw new Error();
          if (!controller.signal.aborted) setEntries(current => current.map(entry => entry.id === id ? { id, review } : entry));
        } catch {
          if (!controller.signal.aborted) setEntries(current => current.map(entry => entry.id === id ? { id, error: true } : entry));
        }
      })();
    }
    return () => controller.abort();
  // key captures the complete ordered list of finding IDs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  async function decide(action: ColorDecision) {
    if (lock.current || busy || !selected.length) return;
    lock.current = true;
    setBusy(true);
    const pending = entries.filter(item => selected.includes(item.id) && item.review);
    setProgress({ action, completed: 0, total: pending.length, uncertain: 0 });
    for (const entry of pending) {
      setActiveId(entry.id);
      let outcome = "unverified";
      try {
        outcome = await calendarReview.decideColor(entry.id, action, entry.review!.revision);
        announceCalendarReviewResolution(entry.id);
      } catch { /* The provider may have saved the change; never retry automatically. */ }
      const result = outcome;
      setEntries(current => current.map(item => item.id === entry.id ? { ...item, result } : item));
      setProgress(current => current && ({ ...current, completed: current.completed + 1, uncertain: current.uncertain + Number(result === "unverified") }));
    }
    setActiveId(undefined);
    setSelected([]); lock.current = false; setBusy(false);
    announceCalendarReviewDecision();
  }
  return <section className="om-color-group" aria-label={l("Review color changes", "审核颜色更改", "色の変更を確認")}>
    <p>{l("Select events after reviewing their suggested colors. Each event is checked again before a change.", "查看建议颜色后选择日程。更改前会再次检查每条日程。", "提案された色を確認して予定を選択してください。変更前に各予定を再確認します。")}</p>
    {!entries.length && !busy && !ids.length && <p role="status">{l("All dates have been reviewed.", "所有日期均已审核。", "すべての日付の確認が完了しました。")}</p>}
    {entries.some(entry => !entry.review && !entry.error) && <p role="status" className="om-color-group-loading">{l("Checking events…", "正在检查日程…", "予定を確認中…")}</p>}
    {entries.map(entry => {
      const comparison = entry.error ? undefined : entry.review?.comparison ?? entry.preview, event = comparison?.events[0];
      if (!comparison || !event) return entry.error ? <p key={entry.id} role="alert">{l("An event could not be checked.", "无法检查一条日程。", "予定を確認できませんでした。")}</p> : null;
      if (entry.review?.resolution === "color_no_change") {
        return <div key={entry.id} className="om-color-group-card">
          <strong>{event.title}</strong>
          <p role="status">{l("No scheme color change is needed for this event.", "此日程无需更改配色。", "この予定の色を変更する必要はありません。")}</p>
        </div>;
      }
      const date = new Date(event.allDay ? event.startsAt.slice(0, 10) + "T00:00:00" : event.startsAt);
      const end = event.endsAt && !event.allDay ? new Date(event.endsAt) : undefined;
      const currentColor = validGoogleColor(event.displayColor) ? event.displayColor : paletteColor(event.colorId);
      const suggestedColor = validGoogleColor(comparison.suggestedColor) ? comparison.suggestedColor : paletteColor(comparison.suggestedColorId);
      const message = messages.find(item => item.updateFinding?.id === entry.id);
      return <div key={entry.id} className="om-color-group-card">
        <label className="om-color-group-heading"><input type="checkbox" checked={selected.includes(entry.id)} disabled={busy || !entry.review || Boolean(entry.result) || !event.canEdit}
          onChange={e => setSelected(current => e.target.checked ? [...current, entry.id] : current.filter(id => id !== entry.id))} />
          <span className="om-color-group-title">{event.title}</span><span className="om-color-group-date">{Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(locale, {dateStyle:"medium", ...(!event.allDay ? {timeStyle:"short"} : {})}).format(date) : event.startsAt}{end && Number.isFinite(end.getTime()) ? " – " + new Intl.DateTimeFormat(locale, {timeStyle:"short"}).format(end) : ""}</span>
        </label>
        <div className="om-color-group-details">
          <span className="om-color-group-chip">{currentColor && <span aria-hidden="true" className="om-color-group-swatch" style={{backgroundColor:currentColor}} />}{l("Current", "当前", "現在")}: {event.displayColorName ?? event.displayColor ?? event.colorId ?? l("Calendar default", "日历默认", "カレンダーの既定色")}</span>
          <span aria-hidden="true">→</span>
          <span className="om-color-group-chip">{suggestedColor && <span aria-hidden="true" className="om-color-group-swatch" style={{backgroundColor:suggestedColor}} />}{l("Suggested", "建议", "提案")}: {comparison.suggestedColorName ?? comparison.suggestedColorId}</span>
          <span className="om-color-group-reason">{comparison.suggestedCategory} · “{comparison.matchedKeyword}”</span>
          {onReview && message && <button type="button" className="om-button om-button-quiet om-color-group-open" disabled={busy} onClick={() => onReview(message)}>{l("Event details", "日程详情", "予定の詳細")}</button>}
        </div>
        {!entry.review && <p role="status" className="om-color-group-loading">{l("Checking current calendar colors…", "正在检查当前日历颜色…", "現在のカレンダーの色を確認中…")}</p>}
        {!event.canEdit && <p>{l("Review this event in its original calendar.", "请在原日历中审核此日程。", "元のカレンダーでこの予定を確認してください。")}</p>}
        {busy && activeId === entry.id && <p className="om-color-group-loading">{l("Saving this event…", "正在保存此日程…", "この予定を保存中…")}</p>}
        {entry.result && <p role="status">{entry.result === "unverified" ? l("Result unconfirmed. Check the calendar before trying again.", "结果未确认。重试前请检查日历。", "結果を確認できませんでした。再試行前にカレンダーを確認してください。") : entry.result === "color_applied" ? l("Color applied.", "已应用颜色。", "色を適用しました。") : l("Existing color kept.", "已保留现有颜色。", "現在の色を保持しました。")}</p>}
      </div>;
    })}
    {entries.some(entry => entry.error) && <button type="button" disabled={busy} onClick={() => setAttempt(value => value + 1)}>{l("Reload review", "重新加载审核", "確認を再読み込み")}</button>}
    {progress && <div className="om-color-group-progress" role="status" aria-live="polite" aria-atomic="true">
      {busy ? <LoaderCircle size={18} aria-hidden="true" className="om-color-group-spinner" /> : !progress.uncertain ? <CheckCircle2 size={18} aria-hidden="true" /> : null}
      <div><strong>{busy
        ? progress.action === "apply_color" ? l("Applying colors…", "正在应用颜色…", "色を適用中…") : l("Keeping current colors…", "正在保留当前颜色…", "現在の色を保持中…")
        : progress.uncertain ? l("Some results need checking", "部分结果需要确认", "一部の結果を確認してください") : l("All selected events saved", "已保存所有选中的日程", "選択したすべての予定を保存しました")}</strong>
        <p>{busy ? l(`${progress.completed} of ${progress.total} events finished. Please keep this window open.`, `${progress.total} 条日程中已完成 ${progress.completed} 条。请保持此窗口打开。`, `${progress.total} 件中 ${progress.completed} 件が完了しました。このウィンドウを開いたままお待ちください。`)
          : progress.uncertain ? l(`${progress.total - progress.uncertain} saved; ${progress.uncertain} unconfirmed. Check the calendar before trying again.`, `已保存 ${progress.total - progress.uncertain} 条；${progress.uncertain} 条未确认。重试前请检查日历。`, `${progress.total - progress.uncertain} 件を保存、${progress.uncertain} 件は未確認です。再試行前にカレンダーを確認してください。`)
          : progress.action === "apply_color" ? l(`Colors applied to ${progress.total} ${progress.total === 1 ? "event" : "events"}.`, `已为 ${progress.total} 条日程应用颜色。`, `${progress.total} 件の予定に色を適用しました。`) : l(`Existing colors kept for ${progress.total} ${progress.total === 1 ? "event" : "events"}.`, `已为 ${progress.total} 条日程保留原有颜色。`, `${progress.total} 件の予定の色を保持しました。`)}</p>
      </div>
    </div>}
    <div className="om-actions-row"><button type="button" className="om-button om-button-secondary" disabled={busy || !selected.length} onClick={() => void decide("keep_color")}>{busy && progress?.action === "keep_color" ? l("Saving…", "正在保存…", "保存中…") : l("Keep selected colors", "保留所选颜色", "選択した色を保持")}</button>
      <button type="button" className="om-button om-button-primary" disabled={busy || !selected.length} onClick={() => void decide("apply_color")}>{busy && progress?.action === "apply_color" ? l("Applying…", "正在应用…", "適用中…") : l("Apply to selected events", "应用到所选日程", "選択した予定に適用")}</button>
      {progress && !busy && onDone && <button type="button" className="om-button om-button-secondary" onClick={onDone}>{l("Done", "完成", "完了")}</button>}</div>
  </section>;
}
