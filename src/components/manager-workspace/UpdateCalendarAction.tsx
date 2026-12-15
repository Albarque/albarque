"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { announceCalendarReviewDecision } from "@/lib/calendar-review-client";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { CalendarPlus } from "lucide-react";
import { localizedCopy } from "@/lib/preferences";
import { calendarReviewFallbackMs } from "@/lib/manual-calendar-review-reply";
import { zonedDateTimeISO } from "@/lib/proactive-actions";
import type { CalendarGapSuggestion } from "@/lib/server/calendar-gap-evidence";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
type Review = { suggestion?: CalendarGapSuggestion; revision?: string; exists?: boolean };
/** A button click is action authority, never a user-authored chat turn. */
export function UpdateCalendarAction({ id, kind, disabled }: {
  id: string; kind: "email" | "finding" | "event"; disabled: boolean;
}) {
  const { workspaceOps } = useProductTransport();
  const locale = useLocale(), manager = useManagerWorkspace();
  const { updateActions } = useProductTransport();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [review, setReview] = useState<Review>();
  const [confirming, setConfirming] = useState(false), [end, setEnd] = useState("");
  const [saved, setSaved] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const locked = useRef(false), mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void updateActions.ticketCalendar.read(id, kind, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error();
      const result = response.value as Review;
      if (!controller.signal.aborted) { setReview(result); setSaved(Boolean(result.exists)); }
    }).catch(() => {
      if (!controller.signal.aborted) setError(localizedCopy(locale, "Calendar could not be checked. Try again.", "无法检查日历，请重试。", "カレンダーを確認できませんでした。再試行してください。"));
    });
    return () => { mounted.current = false; controller.abort(); };
  }, [id, kind, locale, updateActions]);

  async function add(confirmation?: "end" | "tentative") {
    if (locked.current || disabled) return;
    locked.current = true; setBusy(true); setError("");
    try {
      // Recheck the source and duplicates at click time; the server fences this revision again on save.
      const response = await updateActions.ticketCalendar.read(id, kind);
      if (!response.ok) throw new Error();
      const current = response.value as Review;
      if (!mounted.current) return;
      if (current.exists) { setSaved(true); return; }
      setReview(current);
      const event = current.suggestion;
      if (!event?.startsAt || !current.revision || !event.title || !Number.isFinite(Date.parse(event.startsAt))) {
        setConfirming(true);
        setError(l("The event date or time could not be confirmed. Check the source before adding it.", "无法确认活动日期或时间，请先核对来源。", "予定の日時を確認できませんでした。追加する前に元の情報を確認してください。"));
        return;
      }
      if (review?.revision && (review.revision !== current.revision || review?.suggestion?.startsAt !== event.startsAt || review?.suggestion?.endsAt !== event.endsAt)) {
        setConfirming(true);
        setError(l("The event details changed. Please check them again.", "活动信息已变化，请重新核对。", "予定の情報が変わりました。もう一度確認してください。"));
        return;
      }
      // A placeholder has a date but no confirmed time: it is added as an all-day entry with no end.
      const allDay = event.allDay === true;
      if ((allDay || !event.endsAt) && !confirmation) { setConfirming(true); return; }
      const tentative = !allDay && confirmation === "tentative" && !event.endsAt;
      const endsAt = allDay ? undefined : confirmation === "end" && !event.endsAt ? zonedDateTimeISO(end, event.timeZone)
        : event.endsAt || new Date(Date.parse(event.startsAt) + calendarReviewFallbackMs).toISOString();
      if (!allDay && (!endsAt || !Number.isFinite(Date.parse(endsAt)) || Date.parse(endsAt) <= Date.parse(event.startsAt))) {
        setError(l("Enter an end time after the event starts.", "请输入晚于开始时间的结束时间。", "開始より後の終了時刻を入力してください。")); return;
      }
      const result = await updateActions.ticketCalendar.save(id, kind, { ...(endsAt ? { endsAt } : {}), revision: current.revision, ...(tentative || allDay ? { ...(tentative ? { tentative: true as const } : {}), locale } : {}) });
      const outcome = (result.ok ? result.value : result.body) as { proposalId?: string; saved?: boolean; exists?: boolean; syncFailed?: boolean };
      if (result.status===409&&outcome.proposalId)notifyContextualReviewChanged();
      if (!result.ok || !(outcome.saved || outcome.exists)) throw new Error();
      if (!mounted.current) return;
      setSaved(true); setConfirming(false);
      if (outcome.syncFailed) setError(l("Saved in Albarque. Google Calendar sync failed.", "已保存至 Albarque，但 Google 日历同步失败。", "Albarque に保存しました。Google カレンダーへの同期に失敗しました。"));
      void workspaceOps.workspace.get<typeof manager.workspace>().then(({ workspace }) => {
        if (workspace && mounted.current) manager.updateWorkspaceState(currentWorkspace => ({ ...currentWorkspace, calendarItems: workspace.calendarItems }));
      }).catch(() => {});
      announceCalendarReviewDecision();
    } catch {
      if (mounted.current) setError(l("Could not add the event. Check the source and try again.", "无法添加日程，请核对来源后重试。", "予定を追加できませんでした。元の情報を確認して再試行してください。"));
    } finally { locked.current = false; if (mounted.current) setBusy(false); }
  }

  if (saved) return <div><p role="status">{l("On your calendar", "已在日历中", "カレンダーに登録済み")}</p>{error && <p role="alert">{error}</p>}</div>;
  if (!review && !error) return null;
  const event = review?.suggestion;
  return <div aria-busy={busy}>
    {(!confirming || !event) && <button type="button" className="om-button om-button-secondary" disabled={disabled || busy} onClick={() => void add()}>
      <CalendarPlus size={15} aria-hidden="true" />
      {l("Add to calendar", "添加到日历", "カレンダーに追加")}</button>}
    {confirming && event && <div>
      {event.allDay ? <>
        <p>{event.title} · {new Intl.DateTimeFormat(locale, {dateStyle:"medium",timeZone:"UTC"}).format(new Date(event.startsAt))} · {l("All day", "全天", "終日")}</p>
        <p>{l("The email gives a date but no confirmed time. Reply to Alba here with the time, or add it as an all-day placeholder now and update the time once it is settled.", "邮件只给出了日期，尚未确认时间。可以直接在这里回复 Alba 告诉它时间，或先添加为全天占位日程，确定时间后再更新。", "メールには日付のみで、時刻は未確定です。ここでAlbaに時刻を返信するか、まず終日の仮予定として追加し、時刻が決まったら更新してください。")}</p>
        <button type="button" className="om-button om-button-primary" disabled={busy || disabled} onClick={() => void add("end")}>{l("Add as all-day placeholder", "添加为全天占位日程", "終日の仮予定として追加")}</button>
      </> : <>
      <p>{event.title} · {new Intl.DateTimeFormat(locale, {dateStyle:"medium",timeStyle:"short",timeZone:event.timeZone}).format(new Date(event.startsAt))} · {event.timeZone}</p>
      {!event.endsAt && <><p>{l("The source has no end time. Enter it below, or confirm a tentative one-hour duration.", "来源未注明结束时间。请填写结束时间，或确认暂定一小时。", "元の情報に終了時刻がありません。終了時刻を入力するか、仮の1時間を確認してください。")}</p>
      <form onSubmit={e => { e.preventDefault(); void add("end"); }}>
        <label>{l("End time", "结束时间", "終了時刻")}<input type="datetime-local" className="om-input" required value={end} disabled={busy || disabled} onChange={e => setEnd(e.target.value)} /></label>
        <button type="submit" className="om-button om-button-primary" disabled={busy || disabled || !end}>{l("Confirm and add", "确认并添加", "確認して追加")}</button>
      </form></>}
      {event.endsAt && <button type="button" className="om-button om-button-primary" disabled={busy || disabled} onClick={() => void add("end")}>{l("Confirm and add", "确认并添加", "確認して追加")}</button>}
      {!event.endsAt && <button type="button" className="om-button om-button-secondary" disabled={busy || disabled} onClick={() => void add("tentative")}>{l("Add with tentative end", "按暂定结束时间添加", "仮の終了時刻で追加")}</button>}
      </>}
      <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => { setConfirming(false); setError(""); }}>{l("Cancel", "取消", "キャンセル")}</button>
    </div>}
    {busy && <p role="status">{l("Adding to your calendar…", "正在添加到日历…", "カレンダーに追加中…")}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
