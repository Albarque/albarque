"use client";
import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
export function CalendarDeleteAction({ eventId, title, locale, onDelete, onDeleted }: {
  eventId: string;
  title: string;
  locale: string;
  onDelete: (eventId: string) => Promise<unknown>;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const zh = locale === "zh-CN", ja = locale === "ja";
  const close = useCallback(() => { if (!pending.current) setOpen(false); }, []);

  async function confirmDelete() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onDelete(eventId);
      setOpen(false);
      onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function trapFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    const first = buttons[0], last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  return <>
    <button type="button" className="om-button om-button-secondary" onClick={() => { setError(null); setOpen(true); }}>
      {(locale === "ja" ? "イベントを削除" : zh ? "删除活动" : "Delete event")}
    </button>
    {open && createPortal(<div onKeyDown={trapFocus}>
      <ConfirmDialog open title={(locale === "ja" ? "カレンダーイベントを削除しますか？" : zh ? "删除日历活动？" : "Delete calendar event?")} onClose={close} actions={<>
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={close}>{(locale === "ja" ? "キャンセル" : zh ? "取消" : "Cancel")}</button>
        <button type="button" className="om-button om-button-danger" disabled={busy} onClick={() => void confirmDelete()}>
          {busy ? ((locale === "ja" ? "削除中…" : zh ? "正在删除…" : "Deleting…")) : ((locale === "ja" ? "イベントを削除" : zh ? "删除活动" : "Delete event"))}
        </button>
      </>}>
        <p style={{ overflowWrap: "anywhere" }}>{title}</p>
        <p>{(locale === "ja" ? "この操作は、Googleカレンダーに同期されている場合、そのイベントも削除します。" : zh ? "这也会删除已同步到 Google 日历的活动。" : "This also deletes the event from Google Calendar if it is synced.")}</p>
        {error && <p role="alert">{error}</p>}
      </ConfirmDialog>
    </div>, document.body)}
  </>;
}
