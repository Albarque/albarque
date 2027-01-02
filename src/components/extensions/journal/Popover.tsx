"use client";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { MoreHorizontal } from "lucide-react";
import styles from "./journal.module.css";
const stops = (root: HTMLElement | null) => [...(root?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled):not([hidden])") ?? [])].filter((e) => !e.closest("[data-popover]") || root?.hasAttribute("data-popover"));
/** Moves focus among the buttons of a group with the arrow keys. */
function arrow(event: KeyboardEvent, root: HTMLElement | null) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const all = stops(root);
  const at = all.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  all[event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : (at + step! + all.length) % all.length]?.focus();
}
/** A toolbar is one Tab stop; the arrow keys move between its buttons. */
export function useToolbar(ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const all = stops(ref.current);
    const current = all.find((e) => e.dataset.current !== undefined) ?? all[0];
    for (const element of all) element.tabIndex = element === current ? 0 : -1;
  });
  return {
    onKeyDown: (event: KeyboardEvent) => { if (!(event.target as HTMLElement).closest("[data-popover]")) arrow(event, ref.current); },
    onFocus: (event: { target: EventTarget }) => {
      const all = stops(ref.current);
      if (!all.includes(event.target as HTMLElement)) return;
      for (const element of all) {
        element.tabIndex = element === event.target ? 0 : -1;
        if (element === event.target) element.dataset.current = ""; else delete element.dataset.current;
      }
    },
  };
}
/** A button that opens a small panel next to it. The panel closes on Escape, on a press elsewhere, or by calling `close`. */
export function Popover({ label, shown, className, disabled, icon, kind = "dialog", keepFocus, children }: {
  label: string;
  /** Written on the button itself, next to its icon. It has to contain the label. */
  shown?: string;
  className?: string; disabled?: boolean; icon: ReactNode; kind?: "dialog" | "menu";
  /** Leave the focus, and the caret, in the page being written. */
  keepFocus?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useLayoutEffect(() => {
    const element = panel.current, button = trigger.current;
    if (!open || !element || !button) return;
    element.showPopover?.();
    const from = button.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = element;
    const above = from.bottom + height + 8 > window.innerHeight && from.top - height - 8 > 0;
    element.style.left = `${Math.max(8, Math.min(from.left, window.innerWidth - width - 8))}px`;
    element.style.top = `${above ? from.top - height - 4 : Math.max(8, Math.min(from.bottom + 4, window.innerHeight - height - 8))}px`;
    if (!keepFocus || document.activeElement === button) (element.querySelector<HTMLElement>("[aria-pressed=true]") ?? stops(element)[0])?.focus();
    const outside = (event: PointerEvent) => {
      if (!element.contains(event.target as Node) && !button.contains(event.target as Node)) setOpen(false);
    };
    const away = () => setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", away);
      // The focus was in the panel, which is gone now.
      if (!document.activeElement || document.activeElement === document.body) button.focus();
    };
  }, [open, keepFocus]);
  return (
    <span className={styles.popoverHost}>
      <button ref={trigger} type="button" className={className ?? styles.tool} disabled={disabled} data-wide={shown ? "" : undefined} aria-label={shown ?? label} title={label} aria-expanded={open} aria-haspopup={kind}
        onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined} onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => { if (open && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}>{icon}{shown ? <span>{shown}</span> : null}</button>
      {open ? (
        <div ref={panel} popover="manual" data-popover="" className={styles.popover} role={kind} aria-label={label}
          onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
            if (kind === "menu" && e.key === "Tab") { close(); return; }
            arrow(e, panel.current);
          }}>{children(close)}</div>
      ) : null}
    </span>
  );
}
export type MenuItem = { label: string; icon?: ReactNode; danger?: boolean; run: () => void };
/** The "…" menu of an entry. */
export function MoreMenu({ label, items, className }: { label: string; items: MenuItem[]; className?: string }) {
  return (
    <Popover label={label} kind="menu" className={className} icon={<MoreHorizontal size={16} aria-hidden="true" />}>
      {(close) => items.map((item) => (
        <button key={item.label} type="button" role="menuitem" tabIndex={-1} className={styles.menuItem} data-danger={item.danger ? "true" : undefined}
          onClick={() => { close(); item.run(); }}>{item.icon}{item.label}</button>
      ))}
    </Popover>
  );
}
