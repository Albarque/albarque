"use client";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import "./today.css";
import { ArrowLeft, X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
export function TodayDetailWindow({ title, closeLabel, onClose, back, wide, managerName, children }: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  back?: { label: string; onClick: () => void };
  wide?: boolean;
  managerName?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    if (element && !element.open) element.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => { closeButton.current?.focus({ preventScroll: true }); }, [title]);

  return (
    <DismissibleDialog ref={dialog} className="om-today-detail" data-wide={wide || undefined} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}
    >
      <div className="om-today-detail-frame">
        <header className="om-today-detail-header">
          {back ? <button type="button" className="om-button om-button-secondary" onClick={back.onClick}>
            <ArrowLeft size={15} aria-hidden="true" />{back.label}
          </button> : null}
          {managerName && <span className="om-today-manager-avatar" aria-hidden="true">{Array.from(managerName)[0]}</span>}
          <div className={managerName ? "om-today-conversation-heading" : undefined}>
            <h2 id={titleId}>{title}</h2>
            {managerName && <span>{managerName}</span>}
          </div>
          <button type="button" className="om-button om-button-quiet om-today-detail-close"
            ref={closeButton} onClick={onClose} aria-label={closeLabel}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        {children}
      </div>
    </DismissibleDialog>
  );
}
