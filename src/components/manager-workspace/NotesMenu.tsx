"use client";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
export type NotesMenuAnchor = { x: number; y: number; trigger: HTMLElement };
export type NotesMenuItem = { label: string; icon?: ReactNode; disabled?: boolean; danger?: boolean; run: () => void };
export function notesMenuAnchor(trigger: HTMLElement): NotesMenuAnchor {
  const rect = trigger.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom + 4, trigger };
}
export function NotesMenu({ anchor, label, groups, close }: {
  anchor: NotesMenuAnchor; label: string; groups: NotesMenuItem[][]; close: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const onClose = useRef(close);
  useLayoutEffect(() => { onClose.current = close; });
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    element.style.left = Math.max(8, Math.min(anchor.x, window.innerWidth - element.offsetWidth - 8)) + "px";
    element.style.top = Math.max(8, Math.min(anchor.y, window.innerHeight - element.offsetHeight - 8)) + "px";
    element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [anchor]);
  useEffect(() => {
    const dismiss = () => onClose.current();
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !anchor.trigger.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
    };
  }, [anchor]);
  return createPortal(<div className="om-notes-menu" ref={menu} role="menu" aria-label={label} onContextMenu={event => event.preventDefault()} onKeyDown={event => {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
      anchor.trigger.focus(); close(); return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }}>
    <div className="om-notes-menu-label" aria-hidden>{label}</div>
    {groups.filter(group => group.length).map((group, index) => <div role="group" key={index}>
      {group.map(item => <button key={item.label} type="button" role="menuitem" disabled={item.disabled} data-danger={item.danger}
        onClick={() => { anchor.trigger.focus(); close(); item.run(); }}>{item.icon}{item.label}</button>)}
    </div>)}
  </div>, document.body);
}
