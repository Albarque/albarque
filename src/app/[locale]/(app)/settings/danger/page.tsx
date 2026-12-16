"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { ContextHelp } from "@/components/primitives/ContextHelp";
import { useDownload } from "@/components/downloads/DownloadProvider";
import { useEffect, useState } from "react";
import { AlertTriangle, Download, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
import { useToast } from "@/components/primitives/Toast";
import { isLocalMode } from "@/lib/local-user";
import { desktopBridge } from "@/components/settings/DesktopAppSettings";
export default function DangerSettingsPage() {
  const { app } = useProductTransport();
  const t = useTranslations("settings.danger");
  const locale = useLocale();
  // A local install has no account to delete; Reset clears its data.
  const local = isLocalMode();
  const text = (en: string, cn: string, ja: string) =>
    locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
  const { toast } = useToast();
  const download = useDownload();
  const [confirm, setConfirm] = useState<"reset" | "export" | "deleteAccount" | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [canDeleteLocalData, setCanDeleteLocalData] = useState(false);
  const [deletingLocalData, setDeletingLocalData] = useState(false);

  useEffect(() => {
    const bridge = desktopBridge();
    if (!local || !bridge?.deleteLocalData) return;
    let active = true;
    void bridge.getSettings().then((settings) => {
      if (active) setCanDeleteLocalData(settings.canDeleteLocalData === true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [local]);

  async function doDeleteLocalData() {
    const bridge = desktopBridge();
    if (!canDeleteLocalData || !bridge?.deleteLocalData) return;
    setDeletingLocalData(true);
    try {
      await bridge.deleteLocalData();
    } catch {
      toast({ tone: "error", body: t("deleteLocalData.error") });
    } finally {
      setDeletingLocalData(false);
    }
  }

  async function doReset() {
    if (typed !== "DELETE") return;
    setBusy(true);
    try {
      const response = await app.danger.resetWorkspace({ confirm: typed });
      const payload = (await response.json().catch(() => ({}))) as { workspace?: unknown; error?: string };
      if (!response.ok || !payload.workspace) {
        throw new Error(payload.error ?? t("reset.error"));
      }
      toast({ tone: "success", body: t("reset.success") });
      // Discard the previous workspace and its in-memory caches.
      window.location.replace(new URL("/chat", window.location.origin));
    } catch (error) {
      toast({ tone: "error", body: error instanceof Error ? error.message : t("reset.error") });
    } finally {
      setBusy(false);
      setConfirm(null);
      setTyped("");
    }
  }

  async function doDeleteAccount() {
    if (typed !== "DELETE ACCOUNT") return;
    setBusy(true);
    try {
      const response = await app.danger.deleteAccount({ confirm: typed });
      const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? text("Unable to delete account.", "无法删除账号。", "アカウントを削除できませんでした。"));
      }
      toast({ tone: "success", body: text("Account deleted.", "账号已永久删除。", "アカウントを削除しました。") });
      window.location.replace(new URL("/login", window.location.origin));
    } catch (error) {
      toast({ tone: "error", body: error instanceof Error ? error.message : text("Unable to delete account.", "无法删除账号。", "アカウントを削除できませんでした。") });
    } finally {
      setBusy(false);
      setConfirm(null);
      setTyped("");
    }
  }

  async function doExport() {
    setBusy(true);
    try {
      if (download) { download("/api/workspace/export", "albarque-workspace-export.zip"); return; }
      const response = await app.danger.exportWorkspace();
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? t("export.error"));
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "albarque-workspace-export.zip";
      anchor.click();
      URL.revokeObjectURL(url);
      // The global download notification reports transfer/save status.
    } catch (error) {
      toast({ tone: "error", body: error instanceof Error ? error.message : t("export.error") });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  return (
    <div>
      <h2 className="om-section-title" style={{ color: "var(--red)" }}>{local ? t("localTitle") : t("title")}</h2>
      <p className="om-hint" style={{ marginBottom: "var(--space-4)" }}>
        {local ? t("localDescription") : t("description")}
      </p>

      <div className="om-card" style={{ marginBottom: "var(--space-3)" }}>
        <div className="om-settings-card-head">
          <Download size={20} aria-hidden="true" style={{ color: "var(--blue)" }} />
          <div className="om-object-row-body">
            <div className="om-object-row-title">{t("export.title")}</div>
            <div className="om-object-row-meta">{t("export.description")}</div>
          </div>
          <button type="button" className="om-button om-button-secondary" onClick={() => setConfirm("export")}>
            {t("export.button")}
          </button>
        </div>
      </div>

      <ContextHelp topic="danger" />
      <div className="om-card" style={{ marginBottom: "var(--space-3)" }}>
        <div className="om-settings-card-head">
          <AlertTriangle size={20} aria-hidden="true" style={{ color: "var(--amber)" }} />
          <div className="om-object-row-body">
            <div className="om-object-row-title">{t("reset.title")}</div>
            <div className="om-object-row-meta">{local ? t("reset.localDescription") : t("reset.description")}</div>
          </div>
          <button type="button" className="om-button om-button-danger" onClick={() => setConfirm("reset")}>
            <Trash2 size={14} />
            {t("reset.button")}
          </button>
        </div>
      </div>

      {canDeleteLocalData && <div className="om-card" style={{ marginBottom: "var(--space-3)" }}>
        <div className="om-settings-card-head">
          <AlertTriangle size={20} aria-hidden="true" style={{ color: "var(--red)" }} />
          <div className="om-object-row-body">
            <div className="om-object-row-title">{t("deleteLocalData.title")}</div>
            <div className="om-object-row-meta">{t("deleteLocalData.description")}</div>
          </div>
          <button type="button" className="om-button om-button-danger" disabled={deletingLocalData} onClick={() => void doDeleteLocalData()}>
            <Trash2 size={14} />
            {t("deleteLocalData.button")}
          </button>
        </div>
      </div>}

      {local ? null : <div className="om-card">
        <div className="om-settings-card-head">
          <AlertTriangle size={20} aria-hidden="true" style={{ color: "var(--red)" }} />
          <div className="om-object-row-body">
            <div className="om-object-row-title">{text("Delete account", "永久删除账号", "アカウントを削除")}</div>
            <div className="om-object-row-meta">
              {text(
                "Revoke connected Gmail/Calendar tokens, purge all imported emails, attachments, notes, and permanently delete your Albarque account.",
                "撤销已连接的 Gmail/日历授权，清除所有导入的邮件、附件与笔记，并永久删除您的 Albarque 账号。",
                "連携済みのGmail・カレンダー権限を取り消し、取り込んだメール・添付ファイル・ノートとAlbarqueアカウントを完全に削除します。",
              )}
            </div>
          </div>
          <button type="button" className="om-button om-button-danger" onClick={() => { setTyped(""); setConfirm("deleteAccount"); }}>
            <Trash2 size={14} />
            {text("Delete account", "删除账号", "アカウントを削除")}
          </button>
        </div>
      </div>}

      <ConfirmDialog
        open={confirm === "reset"}
        title={t("reset.confirmTitle")}
        onClose={() => { setConfirm(null); setTyped(""); }}
        actions={
          <>
            <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => { setConfirm(null); setTyped(""); }}>
              {t("cancel")}
            </button>
            <button type="button" className="om-button om-button-danger" disabled={busy || typed !== "DELETE"} onClick={() => void doReset()}>
              {t("reset.confirmButton")}
            </button>
          </>
        }
      >
        <p>{t.rich("reset.confirmBody", { code: (chunks) => <code>{chunks}</code> })}</p>
        <label className="om-field" style={{ marginTop: "var(--space-3)" }}>
          <span className="om-label">{t("reset.confirmationLabel")}</span>
          <input className="om-input" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="DELETE" />
        </label>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirm === "deleteAccount"}
        title={text("Permanently delete account?", "确认永久删除账号？", "アカウントを完全に削除しますか？")}
        onClose={() => { setConfirm(null); setTyped(""); }}
        actions={
          <>
            <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => { setConfirm(null); setTyped(""); }}>
              {t("cancel")}
            </button>
            <button type="button" className="om-button om-button-danger" disabled={busy || typed !== "DELETE ACCOUNT"} onClick={() => void doDeleteAccount()}>
              {text("Delete account permanently", "永久删除账号", "アカウントを完全に削除")}
            </button>
          </>
        }
      >
        <p>
          {text(
            "This cannot be undone. Type DELETE ACCOUNT to revoke all OAuth tokens and permanently erase your account and data.",
            "此操作无法撤销。请输入 DELETE ACCOUNT 以撤销所有授权并永久清除您的账号及数据。",
            "この操作は取り消せません。すべてのOAuth権限を取り消し、アカウントとデータを完全に削除するには DELETE ACCOUNT と入力してください。",
          )}
        </p>
        <label className="om-field" style={{ marginTop: "var(--space-3)" }}>
          <span className="om-label">{text("Confirmation", "确认输入", "確認")}</span>
          <input className="om-input" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="DELETE ACCOUNT" />
        </label>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirm === "export"}
        title={t("export.confirmTitle")}
        onClose={() => setConfirm(null)}
        actions={
          <>
            <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => setConfirm(null)}>
              {t("cancel")}
            </button>
            <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void doExport()}>
              {t("export.confirmButton")}
            </button>
          </>
        }
      >
        <p>{t("export.confirmBody")}</p>
      </ConfirmDialog>
    </div>
  );
}
