"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./journal.module.css";
/**
 * A dialog over the page. The browser's own dialog keeps focus inside, puts the
 * rest of the page out of reach, and stacks one dialog over another, so Escape
 * closes only the top one. Focus goes back where it was afterwards.
 */
export function Dialog({ label, labelledBy, className, onClose, children }: { label?: string; labelledBy?: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const before = document.activeElement;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={`${styles.dialog} ${className ?? ""}`} aria-modal="true" aria-label={label} aria-labelledby={labelledBy}
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose(); } }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); } }}
      // Only a press that starts and ends outside closes it, not a selection dragged past the edge.
      onPointerDown={(e) => { pressed.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (pressed.current && e.target === e.currentTarget) onClose(); }}>
      <div className={styles.dialogBody}>{children}</div>
    </dialog>
  );
}
