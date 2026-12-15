"use client";
import { useEffect, useId, useRef } from "react";
import { useTranslations } from "next-intl";
import { Keyboard, X } from "lucide-react";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import type { INBOX_SHORTCUTS } from "./inbox-shortcuts";
import styles from "./inbox-shortcuts.module.css";
type ShortcutRow = (typeof INBOX_SHORTCUTS)[number];
/** The toolbar's keyboard icon. */
export function InboxShortcutsButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("inbox.shortcuts");
  return <button type="button" className="om-button om-button-secondary om-inbox-quick-action om-inbox-shortcuts-button" title={t("open")} aria-label={t("open")} onClick={onClick}>
    <Keyboard size={16} aria-hidden />
  </button>;
}
function Keys({ keys }: { keys: readonly string[] }) {
  const t = useTranslations("inbox.shortcuts");
  return <>{keys.map((key, index) => <span key={key}>
    {index > 0 ? <span className={styles.or}>{t("or")}</span> : null}
    {key.split("+").map((part, partIndex) => <span key={part}>
      {partIndex > 0 ? " + " : null}<kbd>{part === "Shift" ? t("shift") : part === "Enter" ? t("enter") : part}</kbd>
    </span>)}
  </span>)}</>;
}
/** Lists the shortcuts this inbox can run, following the Notes shortcut dialog. */
export function InboxShortcutHelp({ open, rows, onClose }: { open: boolean; rows: readonly ShortcutRow[]; onClose: () => void }) {
  const t = useTranslations("inbox.shortcuts");
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    } else if (!open && element.open) {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
    }
  }, [open]);

  return <DismissibleDialog ref={dialog} className={styles.dialog} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }} onDismiss={onClose}>
    {open ? <>
      <button type="button" className={styles.close} aria-label={t("close")} onClick={onClose}><X size={18} aria-hidden /></button>
      <h2 id={titleId}>{t("title")}</h2>
      <p className="quiet">{t("intro")}</p>
      <table className={styles.table}><tbody>
        {rows.map(row => <tr key={row.action}><td>{t(`actions.${row.action}`)}</td><td><Keys keys={row.keys} /></td></tr>)}
      </tbody></table>
      <p className="quiet">{t("settingHint")}</p>
    </> : null}
  </DismissibleDialog>;
}
