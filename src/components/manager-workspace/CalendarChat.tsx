"use client";
import { useCallback, useId, useRef, useState, type ComponentProps } from "react";
import { useLocale } from "next-intl";
import { LockKeyhole, MessageCircle } from "lucide-react";
import { localizedCopy } from "@/lib/preferences";
import { FloatingManagerChat } from "@/components/primitives/FloatingManagerChat";
import { useAssistantIdentity } from "@/components/primitives/assistant-identity";
import floatingStyles from "@/components/primitives/floating-manager-chat.module.css";
import { CalendarEventIntake } from "./calendar-event-intake";
type Props = Omit<ComponentProps<typeof CalendarEventIntake>, "active" | "onActivity">;
export function CalendarChat(props: Props) {
  const locale = useLocale(), copy = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const assistant = useAssistantIdentity(locale);
  const [open, setOpen] = useState(false), [started, setStarted] = useState(false), [busy, setBusy] = useState(false), [unread, setUnread] = useState(false);
  const button = useRef<HTMLButtonElement>(null), openRef = useRef(false), previousBusy = useRef(false), id = useId();
  const close = useCallback((returnFocus = false) => { openRef.current = false; setOpen(false); if (returnFocus) button.current?.focus(); }, []);
  const previousMessages = useRef(0);
  const activity = useCallback((value: { busy: boolean; messages: number; status: string; error: string }) => {
    if (previousBusy.current && !value.busy && !openRef.current && (value.messages !== previousMessages.current || value.status || value.error)) setUnread(true);
    previousBusy.current = value.busy; previousMessages.current = value.messages; setBusy(value.busy);
  }, []);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <>
    <button ref={button} type="button" className="om-button om-button-primary" aria-expanded={open} aria-controls={id} onClick={() => { const next = !open; openRef.current = next; setOpen(next); setStarted(true); if (next) setUnread(false); }}>
      <MessageCircle size={16} aria-hidden />{assistant.chat}{busy ? <span role="status">{copy("Working", "处理中", "処理中")}</span> : unread ? <span className={floatingStyles.unread} aria-label={copy("New response", "新回复", "新しい返信")}>1</span> : null}
    </button>
    <FloatingManagerChat id={id} open={open} title={assistant.name} subtitle={copy("Calendar", "日历", "カレンダー") + " · " + zone} triggerRef={button} onClose={close}>
      {started && <CalendarEventIntake {...props} active={open} onActivity={activity} />}
      <footer className={floatingStyles.footer}><LockKeyhole size={12} aria-hidden />{copy("Private to you · Review before adding events", "仅你可见 · 核对后再添加日程", "あなた専用 · 内容を確認してから予定を追加")}</footer>
    </FloatingManagerChat>
  </>;
}
