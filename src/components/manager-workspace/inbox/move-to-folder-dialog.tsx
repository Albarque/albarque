"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useOptionalToast } from "@/components/primitives/Toast";
import { announceChange } from "@/lib/change-events";
import { folderPath, moveMessagesToFolder, useMailFolders, type MailFolderSummary } from "@/lib/mail-folders-client";
/** The folders a set of messages can move to: those of their one account. */
export function moveTargets(folders: MailFolderSummary[], accountIds: Array<string | undefined>) {
  const accounts = new Set(accountIds.filter(Boolean));
  return accounts.size === 1 ? folders.filter(folder => accounts.has(folder.accountId)) : [];
}
/**
 * Asks which of the account's folders or labels to move messages to, then moves them in the
 * mailbox. They leave the Inbox here as after Archive.
 */
export function MoveToFolderDialog({ open, accountId, messageIds, onClose, onMoved }: {
  open: boolean;
  accountId: string | undefined;
  messageIds: string[];
  onClose: () => void;
  onMoved?: (count: number) => void;
}) {
  const copy = useTranslations("inboxFilters");
  const common = useTranslations("snooze");
  const { toast } = useOptionalToast();
  const folders = useMailFolders();
  const targets = useMemo(() => moveTargets(folders, [accountId]), [accountId, folders]);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [folderId, setFolderId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setError("");
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    } else if (!open && element.open) {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
    }
  }, [open]);
  const chosen = targets.some(folder => folder.id === folderId) ? folderId : targets[0]?.id ?? "";

  async function submit() {
    if (!chosen || busy) return;
    setBusy(true);
    setError("");
    const outcome = await moveMessagesToFolder(chosen, messageIds);
    setBusy(false);
    if (!outcome.ok) {
      setError(outcome.error ?? copy("moveFailed"));
      return;
    }
    toast({ tone: "success", body: copy("movedToFolder", { count: outcome.value.moved, name: outcome.value.folder.name }), durationMs: 4000 });
    announceChange("emailConversation");
    onMoved?.(outcome.value.moved);
    onClose();
  }

  return <DismissibleDialog ref={dialog} className="om-snooze-dialog om-move-folder-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onDismiss={() => { if (!busy) onClose(); }}>
    {open ? <form method="dialog" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <h2 id={titleId}>{copy("moveToFolder")}</h2>
      <div className="om-snooze-dialog-fields">
        <select aria-label={copy("folderSearch")} value={chosen} disabled={busy} onChange={event => setFolderId(event.target.value)}>
          {targets.map(folder => <option key={folder.id} value={folder.id}>{folderPath(folder)}</option>)}
        </select>
      </div>
      {error ? <p role="alert" className="om-snooze-dialog-error">{error}</p> : null}
      <div className="om-snooze-dialog-actions">
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onClose}>{common("cancel")}</button>
        <button type="submit" className="om-button om-button-primary" disabled={busy || !chosen} aria-busy={busy}>{copy("moveToFolder")}</button>
      </div>
    </form> : null}
  </DismissibleDialog>;
}
