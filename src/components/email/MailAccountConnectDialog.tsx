"use client";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useEffect, useId, useRef, useState, type ComponentProps, type RefObject } from "react";
import { useLocale } from "next-intl";
import { MailAccountConnectForm } from "./MailAccountConnectForm";
export function MailAccountConnectDialog({ onClose, returnFocusRef, ...formProps }: ComponentProps<typeof MailAccountConnectForm> & {
  onClose: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = returnFocusRef.current;
    dialog.showModal();
    return () => {
      dialog.close();
      trigger?.focus();
    };
  }, [returnFocusRef]);
  return (
    <DismissibleDialog ref={dialogRef} className="om-mail-connect-dialog" aria-labelledby={titleId} aria-busy={busy} tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]',
        )).filter(node => node.tabIndex >= 0 && node.getClientRects().length > 0);
        const first = controls[0], last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); event.currentTarget.focus(); }
        else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className="om-mail-connect-dialog-header">
        <h3 id={titleId}>{(interfaceLocale === "ja" ? "アカウントを追加" : zh ? "添加邮箱" : "Add account")}</h3>
        <button type="button" className="om-mail-connect-close" aria-label={(interfaceLocale === "ja" ? "アカウント追加を閉じる" : zh ? "关闭添加邮箱" : "Close add account")}
          disabled={busy} onClick={onClose} autoFocus>×</button>
      </div>
      <div className="om-mail-connect-dialog-body">
        <MailAccountConnectForm {...formProps} inAddAccountDialog onBusyChange={setBusy} />
      </div>
    </DismissibleDialog>
  );
}
