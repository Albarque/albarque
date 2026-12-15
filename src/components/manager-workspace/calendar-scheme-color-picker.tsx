"use client";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_GOOGLE_EVENT_COLORS, type GoogleCalendarColorOption } from "@/lib/google-calendar-colors";
export function CalendarSchemeColorPicker({ id, label, value, colors: supplied, disabled, onChange }: {
  id: string; label: string; value: string; colors: GoogleCalendarColorOption[]; disabled: boolean; onChange: (value: string) => void;
}) {
  const colors = supplied.length ? supplied : DEFAULT_GOOGLE_EVENT_COLORS;
  const selected = colors.find((color) => color.id === value) ?? DEFAULT_GOOGLE_EVENT_COLORS.find((color) => color.id === value) ?? colors[0];
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), choices = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = Math.max(0, colors.findIndex((color) => color.id === value));
  function close() { setOpen(false); trigger.current?.focus(); }
  useEffect(() => {
    if (!open) return;
    choices.current[selectedIndex]?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, selectedIndex]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  return <div ref={root} className="om-scheme-color-picker" onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={(event) => {
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <span className="om-label" id={id + "-label"}>{label}</span>
    <button ref={trigger} id={id} type="button" className="om-scheme-color-trigger" disabled={disabled}
      aria-labelledby={id + "-label " + id + "-value"} aria-expanded={open} aria-controls={id + "-choices"}
      onClick={() => setOpen(!open)}>
      <span className="om-scheme-swatch" style={{ backgroundColor: selected.background }} aria-hidden="true" />
      <span id={id + "-value"}>{selected.name}</span><span aria-hidden="true">⌄</span>
    </button>
    {open && <div className="om-scheme-color-choices" id={id + "-choices"} role="radiogroup" aria-label={label}>
      {colors.map((color, index) => <button key={color.id} ref={(element) => { choices.current[index] = element; }}
        type="button" role="radio" disabled={disabled} aria-checked={color.id === value} tabIndex={index === selectedIndex ? 0 : -1}
        className="om-scheme-color-option" onClick={() => { onChange(color.id); close(); }}
        onKeyDown={(event) => {
          let next = index;
          if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % colors.length;
          else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index + colors.length - 1) % colors.length;
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = colors.length - 1;
          else return;
          event.preventDefault(); onChange(colors[next].id); choices.current[next]?.focus();
        }}>
        <span className="om-scheme-swatch" style={{ backgroundColor: color.background }} aria-hidden="true" />
        <span>{color.name}</span><span className="om-scheme-color-check" aria-hidden="true">{color.id === value ? "✓" : ""}</span>
      </button>)}
    </div>}
  </div>;
}
