"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import "./message-reply-menu.css";
const openEvent = "manager-message-menu-open";
type MenuOptions = { replyLabel?: string; items?: Array<{ label: string; onSelect: () => void; disabled?: boolean; expanded?: boolean; controls?: string }> };
export function useMessageReplyMenu(onReply: (() => void) | undefined, busy: boolean, options: MenuOptions = {}) {
  const t = useTranslations("managerConversation.updates");
  const id = useId();
  const [anchor, setAnchor] = useState<{ x: number; y: number }>();
  const [position, setPosition] = useState({ left: 8, top: 8 });
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  function open(x: number, y: number) {
    document.dispatchEvent(new CustomEvent(openEvent, { detail: id }));
    setAnchor({ x, y });
  }
  function openFromTrigger() {
    const rect = trigger.current?.getBoundingClientRect();
    if (rect) open(rect.left, rect.bottom + 4);
  }
  useLayoutEffect(() => {
    if (!anchor || !menu.current) return;
    const rect = menu.current.getBoundingClientRect();
    setPosition({ left: Math.max(8, Math.min(anchor.x, window.innerWidth - rect.width - 8)), top: Math.max(8, Math.min(anchor.y, window.innerHeight - rect.height - 8)) });
    menu.current.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [anchor]);
  useEffect(() => {
    if (!anchor) return;
    const dismiss = () => setAnchor(undefined);
    const closeOther = (event: Event) => { if ((event as CustomEvent).detail !== id) dismiss(); };
    document.addEventListener(openEvent, closeOther);
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) dismiss();
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); trigger.current?.focus(); }
      if (event.key === "Tab") dismiss();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener(openEvent, closeOther);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [anchor, id]);
  const onContextMenu = onReply ? (event: MouseEvent<HTMLElement>) => {
    event.preventDefault(); event.stopPropagation();
    if (event.clientX === 0 && event.clientY === 0) openFromTrigger();
    else open(event.clientX, event.clientY);
  } : undefined;
  const onKeyDown = onReply ? (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); event.stopPropagation(); openFromTrigger(); }
  } : undefined;
  const controls = onReply ? <>
    <button ref={trigger} type="button" aria-label={t("messageActions")} aria-haspopup="menu" aria-expanded={!!anchor} aria-controls={anchor ? id : undefined} onClick={() => anchor ? setAnchor(undefined) : openFromTrigger()}>•••</button>
    {anchor ? createPortal(<div ref={menu} id={id} className="manager-message-reply-menu" role="menu" style={position} onContextMenu={event => event.preventDefault()} onKeyDown={event => {
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const buttons = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
        buttons[index]?.focus();
      }
    }}><button type="button" role="menuitem" disabled={busy} onClick={() => { setAnchor(undefined); onReply(); }}>{options.replyLabel ?? t("reply")}</button>{options.items?.map(item => <button key={item.label} type="button" role="menuitem" aria-expanded={item.expanded} aria-controls={item.controls} disabled={item.disabled} onClick={() => { setAnchor(undefined); trigger.current?.focus(); item.onSelect(); }}>{item.label}</button>)}</div>, document.body) : null}
  </> : null;
  return { controls, onContextMenu, onKeyDown };
}
