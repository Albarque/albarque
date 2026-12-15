"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
export function ConfirmDialog({
  actions,
  children,
  onClose,
  open,
  title
}: {
  actions: ReactNode;
  children: ReactNode;
  onClose: () => void;
  open: boolean;
  title: string;
}) {
  const t = useTranslations("common");
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  // Keep dismissal current without restarting the open/close focus lifecycle.
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="om-dialog-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCloseRef.current();
        }
      }}
    >
      <section className="om-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
        <div className="om-dialog-head">
          <h3 id="confirm-dialog-title" className="om-dialog-title">{title}</h3>
          <button ref={closeRef} type="button" className="om-icon-button" aria-label={t("closeDialog")} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="om-dialog-body">{children}</div>
        <div className="om-dialog-actions">{actions}</div>
      </section>
    </div>
  );
}
