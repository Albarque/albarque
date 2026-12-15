"use client";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
const TABBABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])"
].join(",");
type SlideOverProps = {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  closeLabel?: string;
  keepMounted?: boolean;
};
export function SlideOver({
  open,
  title,
  description,
  onClose,
  children,
  closeLabel,
  keepMounted = false
}: SlideOverProps) {
  const t = useTranslations("common");
  const headingId = useId();
  const effectiveCloseLabel = closeLabel ?? t("close");
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleKey = (event: KeyboardEvent) => {
      // A nested review or editor owns its own keyboard handling.
      const activeDialog = document.activeElement?.closest('[role="dialog"]');
      if (event.defaultPrevented || (activeDialog && activeDialog !== panelRef.current)) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR))
        .filter((node) => !node.closest('[hidden], [inert], [aria-hidden="true"]') &&
          getComputedStyle(node).visibility !== "hidden" &&
          (typeof node.checkVisibility !== "function" || node.checkVisibility()) &&
          (!node.closest("details:not([open])") || node.matches("details > summary") && node.parentElement === node.closest("details:not([open])")));
      if (focusables.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      // Focus on the panel itself or anywhere outside it must re-enter the panel.
      if (!active || !panel.contains(active) || active === panel) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const previousActive = typeof document !== "undefined" ? document.activeElement : null;
    document.addEventListener("keydown", handleKey);
    panelRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", handleKey);
      if (previousActive instanceof HTMLElement) previousActive.focus();
    };
  }, [open, onClose]);

  if ((!open && !keepMounted) || typeof document === "undefined") return null;

  return createPortal(
    <div className="om-slide-over" role="presentation" hidden={!open} inert={!open}>
      <div
        className="om-slide-over-backdrop"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="om-slide-over-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="om-slide-over-header">
          <div>
            <h2 id={headingId} className="om-slide-over-title">{title}</h2>
            {description ? (
              <p id={descriptionId} className="om-slide-over-description">{description}</p>
            ) : null}
          </div>
          <button
            type="button"
            className="om-icon-button"
            aria-label={effectiveCloseLabel}
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="om-slide-over-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}
