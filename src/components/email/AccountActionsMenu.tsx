"use client";
import { useEffect, useRef, useState } from "react";
export function AccountActionsMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  function items() { return [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])') ?? [])]; }
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    function outside(event: PointerEvent) { if (!root.current?.contains(event.target as Node)) setOpen(false); }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return <div className="om-account-actions" ref={root} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button type="button" ref={trigger} aria-label={label} aria-haspopup="menu" aria-expanded={open} className="om-account-more" onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); } }}>…</button>
    {open ? <div role="menu" aria-label={label} className="om-account-menu" onClick={event => { if ((event.target as HTMLElement).closest('[role="menuitem"]')) { setOpen(false); trigger.current?.focus(); } }} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
      const all = items(), index = all.indexOf(document.activeElement as HTMLElement);
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) { event.preventDefault(); all[event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus(); }
    }}>{children}</div> : null}
  </div>;
}
