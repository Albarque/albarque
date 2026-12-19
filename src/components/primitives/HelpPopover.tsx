"use client";
import { CircleHelp } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
/** Shared read-only help: hover/focus to preview, click/tap to pin. */
export function HelpPopover({ label, children, inline = false }: {
  label: string;
  children: ReactNode;
  inline?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const anchor = useRef<DOMRect | null>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState<CSSProperties>();
  function show() {
    if (inline && trigger.current) {
      const rect = trigger.current.getBoundingClientRect();
      anchor.current = rect;
      setPosition({ position: "fixed", left: Math.max(12, Math.min(rect.left, window.innerWidth - 282)),
        top: Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 190)), right: "auto", bottom: "auto",
        width: "min(270px, calc(100vw - 24px))", maxHeight: "min(178px, calc(100vh - 24px))", overflowY: "auto" });
    }
    setOpen(true);
  }
  function close() { setOpen(false); setPinned(false); }
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && root.current?.contains(event.target)) return;
      // A scroll that brought the help button into view can fire after the click.
      // Dismiss inline help only if that scroll actually moved the anchor.
      if (event.type === "scroll" && anchor.current && trigger.current) {
        const { left, bottom } = trigger.current.getBoundingClientRect();
        if (left === anchor.current.left && bottom === anchor.current.bottom) return;
      }
      close();
    };
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [open]);
  return <span ref={root} className={inline ? "om-page-help om-account-help" : "om-page-help"}
    onPointerEnter={event => { if (event.pointerType !== "touch") show(); }}
    onPointerLeave={() => { if (!pinned) setOpen(false); }}
    onBlur={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) close(); }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); close(); } }}>
    <button ref={trigger} type="button" className="om-page-help-trigger" aria-label={label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onFocus={show} onClick={() => { if (pinned) close(); else { show(); setPinned(true); } }}>
      <CircleHelp size={16} aria-hidden="true" />
    </button>
    {open ? <section id={id} role="dialog" aria-label={label} className="om-page-help-panel" style={inline ? position : undefined}>
      {children}
    </section> : null}
  </span>;
}
