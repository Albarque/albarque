"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import type { RestoredNote } from "@/lib/workspace-ops-client";
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
type Backup = {
  backupPath: string;
  backupTimestamp?: string;
  updatedAt?: string;
};
export function RestoreAgentNotesBackup({ onRestore }: { onRestore: (note: RestoredNote) => void }) {
  const { workspaceOps } = useProductTransport();
  const t = useTranslations("route.notes.backupRestore");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [selected, setSelected] = useState<Backup>();
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);

  async function openBackups() {
    setOpen(true);
    setSelected(undefined);
    setBackups([]);
    setError("");
    setRestored(false);
    setBusy(true);
    try {
      const response = await workspaceOps.notes.backups();
      if (!response.ok) throw new Error();
      const payload = response.value as { backups: Backup[] };
      setBackups(payload.backups);
    } catch {
      setError(t("errorLoad"));
    } finally {
      setBusy(false);
    }
  }

  async function restore(backup: Backup) {
    setError("");
    setBusy(true);
    try {
      const response = await workspaceOps.notes.restoreBackup(backup.backupPath);
      if (!response.ok) throw new Error();
      const payload = response.value;
      onRestore(payload.restoredNote);
      setOpen(false);
      setRestored(true);
    } catch {
      setError(t("errorRestore"));
    } finally {
      setBusy(false);
    }
  }

  function backupDate(backup: Backup) {
    const date = new Date(backup.updatedAt ?? backup.backupTimestamp ?? "");
    return Number.isNaN(date.getTime()) ? t("undated") : new Intl.DateTimeFormat(locale, {
      dateStyle: "medium", timeStyle: "short"
    }).format(date);
  }

  function backToBackups() {
    setSelected(undefined);
    setError("");
  }

  function close() {
    if (!busy) setOpen(false);
  }

  return <>
    <button className="om-button om-button-secondary" type="button" onClick={() => void openBackups()}>
      <RotateCcw size={16} aria-hidden />{t("title")}
    </button>
    {restored && <span className="quiet" role="status">{t("restoreSuccess")}</span>}
    <ConfirmDialog
      open={open}
      title={selected ? t("confirmTitle") : t("title")}
      onClose={close}
      actions={<>
        <button key={selected ? "back" : "close"} type="button" className="om-button om-button-quiet" disabled={busy}
          autoFocus={Boolean(selected)} onClick={selected ? backToBackups : close}>
          {t(selected ? "back" : "close")}
        </button>
        {selected && <button type="button" className="om-button om-button-danger" disabled={busy}
          onClick={() => void restore(selected)}>{t(busy ? "restoring" : "restoreButton")}</button>}
      </>}
    >
      {error && <p role="alert">{error}</p>}
      {selected ? <p>{t("confirmBody", { date: backupDate(selected) })}</p> : <>
        <p>{t("description")}</p>
        {busy && <p role="status">{t("loading")}</p>}
        {!busy && !error && backups.length === 0 && <p>{t("empty")}</p>}
        {backups.length > 0 && <div className="om-object-list">
          {backups.map(backup => <div className="om-object-row" key={backup.backupPath}>
            <button type="button" className="om-button om-button-secondary" onClick={() => setSelected(backup)}>
              {t("select", { date: backupDate(backup) })}
            </button>
          </div>)}
        </div>}
      </>}
    </ConfirmDialog>
  </>;
}
