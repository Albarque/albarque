"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { onManagerComposerKeyDown } from "@/lib/manager-composer-keyboard";
import { useLayoutEffect, useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocale } from "next-intl";
import { ArrowUp, Paperclip, FileText, X, CalendarDays, Clock3, MapPin } from "lucide-react";
import { calendarAttachmentAccept, prepareCalendarAttachment, type CalendarReviewAttachment } from "@/lib/calendar-intake-attachments";
import { useAssistantIdentity } from "@/components/primitives/assistant-identity";
import floatingStyles from "@/components/primitives/floating-manager-chat.module.css";
import styles from "./calendar-chat.module.css";
import { calendarDraftItem, calendarDraftReady, CALENDAR_INTAKE_MAX_IMAGES, type CalendarIntakeDraft, type CalendarIntakeMessage } from "@/lib/calendar-intake";
import { resolveAlbarqueCalendarColor, type CalendarScheme } from "@/lib/calendar-scheme";
import { DEFAULT_GOOGLE_EVENT_COLORS, type GoogleCalendarColorOption } from "@/lib/google-calendar-colors";
import type { WorkspaceCalendarItemDraft } from "@/lib/types";
import { CalendarEventEditor, type CalendarEventFormValue } from "./work-calendar-surface";
const copy = {
  en: { title: "Add event", chat: "Chat with Albarque", manual: "Manual", welcome: "What would you like to add?", intro: "Describe events, paste a picture, or attach a schedule, invitation, or document.", placeholder: "Describe an event or drop a picture here…", message: "Message Albarque", attach: "Attach files", remove: "Remove attachment", send: "Send message", thinking: "Reading your request…", saving: "Saving events…", preparing: "Preparing attachments…", you: "You", assistant: "Albarque", review: "Review events", add: "Add event", addMany: "Add {count} events", edit: "Edit", discard: "Remove event", type: "Event type", automatic: "Automatic", other: "Other / match title", color: "Color", missing: "Date or time needed", details: "Complete the missing details in chat or Edit.", saved: "Events added to your calendar.", partial: "Some events were added. Review the remaining drafts before retrying.", failed: "Could not save the event. Check your calendar before retrying.", done: "Update draft", cancel: "Back to chat", reset: "New request", max: "Attach up to three PNG/JPEG/WebP images (10 MB each) or PDF, DOCX, XLSX, TXT, Markdown, CSV or ICS files (900 KB each).", long: "Start a new request to continue.", duplicate: "Possible duplicate", conflict: "Overlaps an existing event", allDay: "All day", empty: "Enter a message or attach a picture.", confirm: "Drafts are saved only when you choose Add event.", invalid: "Complete the title, start and end. The end must follow the start.", edited: "Draft updated.", defaultPhoto: "Prepare event drafts from these attachments." },
  "zh-CN": { title: "添加日程", chat: "与 Albarque 对话", manual: "手动", welcome: "你想添加什么日程？", intro: "描述日程、粘贴图片，或附加日程表、邀请函或文档。", placeholder: "描述日程，或将图片拖到这里…", message: "给 Albarque 发消息", attach: "附加文件", remove: "移除附件", send: "发送消息", thinking: "正在阅读你的请求…", saving: "正在保存日程…", preparing: "正在准备附件…", you: "你", assistant: "Albarque", review: "核对日程", add: "添加日程", addMany: "添加 {count} 项日程", edit: "编辑", discard: "移除日程", type: "日程类型", automatic: "自动", other: "其他 / 按标题匹配", color: "颜色", missing: "需要日期或时间", details: "请在对话中补充，或点击编辑。", saved: "日程已添加到日历。", partial: "部分日程已添加，请核对剩余草稿后重试。", failed: "日程保存失败，请先检查日历再重试。", done: "更新草稿", cancel: "返回对话", reset: "新请求", max: "最多三个附件：PNG/JPEG/WebP 图片每张不超过 10 MB；PDF、DOCX、XLSX、TXT、Markdown、CSV、ICS 每个不超过 900 KB。", long: "请开始新请求以继续。", duplicate: "可能重复", conflict: "与已有日程时间重叠", allDay: "全天", empty: "请输入消息或附加文件。", confirm: "仅在点击添加日程后保存草稿。", invalid: "请补全标题、开始和结束时间，结束时间必须晚于开始时间。", edited: "草稿已更新。", defaultPhoto: "根据这些附件准备日程草稿。" },
  ja: {
    title: "予定を追加", chat: "Albarqueに相談", manual: "手入力", welcome: "どの予定を追加しますか？",
    intro: "予定を入力し、画像を貼り付けるか、日程表・招待状・文書を添付してください。",
    placeholder: "予定を入力するか、画像をここにドロップ…", message: "Albarqueにメッセージを送る",
    attach: "ファイルを添付", remove: "添付を削除", send: "メッセージを送信", thinking: "内容を確認中…",
    saving: "予定を保存中…", preparing: "添付を準備中…", you: "あなた", assistant: "Albarque",
    review: "予定を確認", add: "予定を追加", addMany: "{count}件の予定を追加", edit: "編集", discard: "予定を削除",
    type: "予定の種類", automatic: "自動", other: "その他／タイトルで判定", color: "色",
    missing: "日付または時刻が必要です", details: "チャットで不足している情報を伝えるか、編集してください。",
    saved: "カレンダーに予定を追加しました。", partial: "一部の予定を追加しました。残りの下書きを確認してから再試行してください。",
    failed: "予定を保存できませんでした。再試行する前にカレンダーをご確認ください。",
    done: "下書きを更新", cancel: "チャットに戻る", reset: "新しい依頼",
    max: "添付は3個まで。PNG・JPEG・WebP画像は各10 MB、PDF・DOCX・XLSX・TXT・Markdown・CSV・ICSは各900 KBまでです。",
    long: "続けるには新しい依頼を作成してください。", duplicate: "重複の可能性があります",
    conflict: "既存の予定と重複しています", allDay: "終日", empty: "メッセージを入力するか、ファイルを添付してください。",
    confirm: "「予定を追加」を選ぶと保存されます。", invalid: "タイトル、開始、終了を入力してください。終了は開始より後にしてください。",
    edited: "下書きを更新しました。", defaultPhoto: "この添付ファイルから予定の下書きを作成してください。",
  }
};
type Draft = { id: string; value: CalendarIntakeDraft; colorId: string };
export type CalendarEventIntakeProps = {
  scheme: CalendarScheme; eventColors: GoogleCalendarColorOption[];
  existing: Array<{ title: string; startsAt: string; endsAt?: string; allDay?: boolean }>;
  active?: boolean;
  onActivity?: (value: { busy: boolean; messages: number; drafts: number; status: string; error: string }) => void;
  onSave?: (item: WorkspaceCalendarItemDraft) => Promise<void>;
};
export function CalendarEventIntake({ scheme, eventColors, existing, onSave, active = true, onActivity }: CalendarEventIntakeProps) {
  const { workspaceOps } = useProductTransport();
  const locale = useLocale(), assistant = useAssistantIdentity(locale);
  const c = { ...copy[locale === "ja" ? "ja" : locale === "zh-CN" ? "zh-CN" : "en"], chat: assistant.chat, message: assistant.message, assistant: assistant.name };
  const [messages, setMessages] = useState<CalendarIntakeMessage[]>([]), [message, setMessage] = useState("");
  const [attachments, setAttachments] = useState<CalendarReviewAttachment[]>([]), [drafts, setDrafts] = useState<Draft[]>([]);
  const [activity, setActivity] = useState<"thinking" | "saving" | "preparing">("thinking");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [status, setStatus] = useState("");
  const [editing, setEditing] = useState<{ id: string; form: CalendarEventFormValue } | null>(null);
  const input = useRef<HTMLInputElement>(null), composer = useRef<HTMLTextAreaElement>(null);
  const locked = useRef(false), controller = useRef<AbortController | null>(null), mounted = useRef(true);
  const attachmentCount = useRef(0), nextDraftId = useRef(0);
  const visible = useRef(active);
  useLayoutEffect(() => { visible.current = active; });
  const activityCallback = useRef(onActivity);
  useLayoutEffect(() => { activityCallback.current = onActivity; });
  useEffect(() => { activityCallback.current?.({ busy, messages: messages.length, drafts: drafts.length, status, error }); }, [busy, messages.length, drafts.length, status, error]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); }; }, []);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const categories = scheme.categories.filter(cat => cat.enabled && (!cat.parentId || scheme.categories.some(parent => parent.id === cat.parentId && parent.enabled)));
  function color(draft: Draft) {
    const inferred = categories.find(cat => cat.id === draft.value.categoryId);
    const automatic = resolveAlbarqueCalendarColor({ id: draft.id, title: draft.value.title }, scheme, eventColors);
    const colorId = draft.colorId || inferred?.colorId || automatic.colorId;
    return (eventColors.find(c => c.id === colorId) ?? DEFAULT_GOOGLE_EVENT_COLORS.find(c => c.id === colorId))!;
  }
  async function attach(files: File[]) {
    if (locked.current) return;
    if (attachmentCount.current + files.length > CALENDAR_INTAKE_MAX_IMAGES) { setError(c.max); return; }
    attachmentCount.current += files.length; setActivity("preparing");
    locked.current = true; setBusy(true); setError("");
    try {
      const prepared = await Promise.all(files.map(prepareCalendarAttachment));
      if (mounted.current) setAttachments(old => [...old, ...prepared]);
    } catch { attachmentCount.current -= files.length; if (mounted.current) setError(c.max); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  async function send() {
    if (locked.current) return;
    if (!message.trim() && !attachments.length) { setError(c.empty); return; }
    if (messages.length >= 16) { setError(c.long); return; }
    locked.current = true; setBusy(true); setActivity("thinking"); setError(""); setStatus("");
    const next: CalendarIntakeMessage[] = [...messages, { role: "user", content: message.trim() || c.defaultPhoto }];
    const abort = new AbortController(); controller.current = abort;
    try {
      const result = await workspaceOps.calendar.intake({ messages: next, images: attachments.filter(file => file.contentType.startsWith("image/")).map(({ name, dataUrl }) => ({ name, dataUrl })), documents: attachments.filter(file => !file.contentType.startsWith("image/")), drafts: drafts.map(d => d.value), timeZone, locale }, abort.signal);
      if (!mounted.current) return;
      setMessages([...next, { role: "assistant", content: result.reply }]);
      setDrafts(result.drafts.map(value => ({ id: `calendar-draft-${++nextDraftId.current}`, value, colorId: drafts.find(d => d.value.title === value.title)?.colorId ?? "" })));
      setMessage(""); if (visible.current) composer.current?.focus();
    } catch (e) { if (mounted.current && !abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  async function save() {
    if (locked.current || !onSave || !drafts.length || drafts.some(d => !calendarDraftReady(d.value))) return;
    locked.current = true; setBusy(true); setError(""); setStatus("");
    setActivity("saving");
    let completed = 0;
    try {
      for (const draft of drafts) {
        await onSave(calendarDraftItem(draft.value, color(draft).id));
        completed++;
        if (!mounted.current) return;
        setDrafts(current => current.filter(d => d.id !== draft.id));
      }
      setStatus(c.saved); setMessages([]); setAttachments([]); attachmentCount.current = 0;
    } catch { if (mounted.current) setError(completed ? c.partial : c.failed); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  function edit(draft: Draft) {
    const item = draft.value;
    setEditing({ id: draft.id, form: { title: item.title, startsAt: item.startsAt ? (item.allDay ? item.startsAt + "T12:00:00.000Z" : item.startsAt) : "", endsAt: item.endsAt ? (item.allDay ? item.endsAt + "T12:00:00.000Z" : item.endsAt) : "", allDay: item.allDay, location: item.location, notes: item.notes, colorId: draft.colorId, reminderMinutes: item.reminderMinutes === undefined ? "" : String(item.reminderMinutes) } });
  }
  function updateDraft() {
    if (!editing) return;
    const f = editing.form;
    if (!f.title.trim() || !f.startsAt || !f.endsAt || !Number.isFinite(Date.parse(f.startsAt)) || !Number.isFinite(Date.parse(f.endsAt)) || (f.allDay ? f.endsAt.slice(0,10) < f.startsAt.slice(0,10) : Date.parse(f.endsAt) <= Date.parse(f.startsAt))) { setError(c.invalid); return; }
    setDrafts(old => old.map(d => d.id === editing.id ? { ...d, colorId: f.colorId, value: { ...d.value, title: f.title.trim(), startsAt: f.allDay ? f.startsAt.slice(0,10) : f.startsAt, endsAt: f.allDay ? f.endsAt.slice(0,10) : f.endsAt, allDay: f.allDay, location: f.location, notes: f.notes, reminderMinutes: f.reminderMinutes === "" ? undefined : Number(f.reminderMinutes) } } : d));
    setEditing(null); setError(""); setStatus(c.edited);
  }
  function warning(draft: CalendarIntakeDraft) {
    if (!draft.startsAt || !draft.endsAt) return c.missing;
    const start = Date.parse(draft.startsAt), end = Date.parse(draft.endsAt);
    const sameDate = (item: CalendarEventIntakeProps["existing"][number]) => draft.allDay || item.allDay ? item.startsAt.slice(0,10) === draft.startsAt!.slice(0,10) : Date.parse(item.startsAt) === start;
    if (existing.some(item => item.title.trim().toLocaleLowerCase() === draft.title.trim().toLocaleLowerCase() && sameDate(item))) return c.duplicate;
    if (existing.some(item => {
      if (draft.allDay || item.allDay) return item.startsAt.slice(0,10) <= draft.endsAt!.slice(0,10) && (item.endsAt ?? item.startsAt).slice(0,10) >= draft.startsAt!.slice(0,10);
      return Date.parse(item.startsAt) < end && Date.parse(item.endsAt ?? item.startsAt) > start;
    })) return c.conflict;
    return null;
  }
  return <section className={"om-calendar-intake " + styles.intake} aria-label={c.chat} aria-busy={busy}>
    <div className={styles.content}>
      {editing ? <div className="om-calendar-intake-edit"><button type="button" className="om-button om-button-secondary" onClick={() => { setEditing(null); setError(""); }}>{c.cancel}</button><CalendarEventEditor value={editing.form} onChange={(field, value) => setEditing(current => current ? { ...current, form: { ...current.form, [field]: value } } : null)} onSubmit={updateDraft} editing eventColors={eventColors} submitLabel={c.done} /></div> : <>
        <div className={"om-calendar-conversation " + styles.conversation} aria-live="polite">
          {!messages.length && <div className="om-calendar-welcome"><h4>{c.welcome}</h4><p className="quiet">{c.intro}</p></div>}
          {messages.map((m, index) => <div className={"om-calendar-message is-" + m.role} key={index}><strong>{m.role === "user" ? c.you : c.assistant}</strong><p>{m.content}</p></div>)}
          {drafts.length > 0 && <div className="om-calendar-drafts" aria-label={c.review}>{drafts.map(draft => {
            const d = draft.value, eventColor = color(draft), note = warning(d);
            return <article className="om-calendar-intake-draft" key={draft.id} style={{ "--om-calendar-event-color": eventColor.background } as CSSProperties}>
              <h4>{d.title || c.details}</h4>
              <p><CalendarDays size={15} />{d.startsAt ? formatDraftDate(d.startsAt, d.allDay, locale) : c.missing}{d.startsAt && d.endsAt && formatDraftDate(d.startsAt, d.allDay, locale) !== formatDraftDate(d.endsAt, d.allDay, locale) ? " – " + formatDraftDate(d.endsAt, d.allDay, locale) : ""}</p>
              <p><Clock3 size={15} />{d.allDay ? c.allDay : d.startsAt && d.endsAt ? formatDraftDate(d.startsAt, false, locale, true) + " – " + formatDraftDate(d.endsAt, false, locale, true) : c.details}</p>
              {d.location && <p><MapPin size={15} />{d.location}</p>}
              {d.notes && <p className="quiet">{d.notes}</p>}
              <label className="om-field"><span className="om-label">{c.type}</span><select className="om-select" disabled={busy} value={d.categoryId ?? ""} onChange={e => setDrafts(old => old.map(item => item.id === draft.id ? { ...item, colorId: "", value: { ...item.value, categoryId: e.target.value || null } } : item))}><option value="">{c.other}</option>{categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></label>
              <p className="quiet"><span className="om-calendar-color-dot" style={{ backgroundColor: eventColor.background }} />{draft.colorId ? c.color : c.automatic} · {eventColor.name}</p>
              {note && <p className="om-calendar-intake-warning">{note}</p>}
              <div className="om-actions-row"><button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => edit(draft)}>{c.edit}</button><button type="button" className="om-button om-button-ghost" disabled={busy} onClick={() => setDrafts(old => old.filter(d => d.id !== draft.id))}>{c.discard}</button></div>
            </article>;
          })}<button type="button" className="om-button om-button-primary" disabled={busy || !onSave || drafts.some(d => !calendarDraftReady(d.value))} onClick={() => void save()}>{drafts.length === 1 ? c.add : c.addMany.replace("{count}", String(drafts.length))}</button><p className="quiet">{c.confirm}</p></div>}
        </div>
        <form className={floatingStyles.composer} onSubmit={event => { event.preventDefault(); void send(); }} onPaste={e => { const files = Array.from(e.clipboardData.files); if (files.length) { e.preventDefault(); void attach(files); } }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void attach(Array.from(e.dataTransfer.files)); }}>
          {attachments.length > 0 && <ul className="om-calendar-intake-images">{attachments.map((image, index) => <li key={index}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {image.contentType.startsWith("image/") ? <img src={image.dataUrl} alt={image.name} /> : <FileText size={26} aria-hidden />}<span>{image.name}</span><button type="button" className="om-button om-button-ghost" disabled={busy} aria-label={c.remove + " " + image.name} onClick={() => { setAttachments(old => old.filter((_, i) => i !== index)); attachmentCount.current--; }}><X size={14} /></button>
          </li>)}</ul>}
          <label htmlFor="calendar-intake-message" className={floatingStyles.inputLabel}>{c.message}</label>
          <textarea onKeyDown={onManagerComposerKeyDown} ref={composer} id="calendar-intake-message" className="om-input" value={message} disabled={busy} maxLength={8000} placeholder={c.placeholder} rows={3} onChange={e => setMessage(e.target.value)} />
          <div className={floatingStyles.tools}><button type="button" className="om-button om-button-secondary" disabled={busy || attachments.length >= CALENDAR_INTAKE_MAX_IMAGES} onClick={() => input.current?.click()}><Paperclip size={16} aria-hidden />{c.attach}</button><button type="submit" className="om-button om-button-primary" disabled={busy || (!message.trim() && !attachments.length)} aria-label={c.send}><ArrowUp size={16} /></button></div>
          <input ref={input} type="file" accept={calendarAttachmentAccept} multiple hidden onChange={e => { void attach(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          {busy && <p role="status">{c[activity]}</p>}
          {(messages.length > 0 || drafts.length > 0) && <button type="button" className="om-button om-button-ghost" disabled={busy} onClick={() => { setMessages([]); setDrafts([]); setAttachments([]); setMessage(""); attachmentCount.current = 0; setError(""); setStatus(""); composer.current?.focus(); }}>{c.reset}</button>}
        </form>
      </>}
      {error && <p className="om-calendar-intake-feedback" role="alert">{error}</p>}{status && <p className="om-calendar-intake-feedback" role="status">{status}</p>}
    </div>
  </section>;
}
function formatDraftDate(value: string, allDay: boolean, locale: string, withTime = false) {
  const date = new Date(allDay ? value + "T12:00:00Z" : value);
  return new Intl.DateTimeFormat(locale, allDay ? { dateStyle: "medium", timeZone: "UTC" } : withTime ? { timeStyle: "short" } : { weekday: "short", year: "numeric", month: "short", day: "numeric" }).format(date);
}
