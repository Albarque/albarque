"use client";
import { startBackoffPolling } from "@/lib/visible-polling";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { ChevronDown, Mail, RefreshCw, Settings } from "lucide-react";
import type { MailAccount } from "@/lib/email-accounts";
import { mailProviderSetup } from "@/lib/email-provider-setup";
import styles from "./mail-account-picker.module.css";
type Props = {
  accounts: MailAccount[];
  selectedIds: string[];
  primaryAccountId: string | null;
  onApply: (ids: string[], primaryAccountId: string | null) => Promise<void>;
  onSync?: () => Promise<void>;
  onRefresh?: (signal?: AbortSignal) => Promise<void>;
  emptyState?: ReactNode;
  legacySyncStatus?: ReactNode;
};
function getAccountStatusText(account: MailAccount, locale: string, zh: boolean) {
  const ja = locale.startsWith("ja");
  if (account.status !== "connected") {
    return locale === "ja" ? " · 再接続が必要" : zh ? " · 需重新连接" : " · Reconnect required";
  }
  if (account.enabled === false) {
    return locale === "ja" ? " · 一時停止中" : zh ? " · 已暂停" : " · Paused";
  }
  if (account.last_error) {
    return locale === "ja" ? " · 確認失敗（再試行中）" : zh ? " · 检查失败（等待重试）" : " · Check failed (retrying)";
  }
  if (account.last_sync_at) {
    return locale === "ja" ? " · 確認済み" : zh ? " · 已检查" : " · Synced";
  }
  return locale === "ja" ? " · 初回同期待機中" : zh ? " · 等待首次同步" : " · Awaiting sync";
}
export function MailAccountPicker({ accounts, selectedIds, primaryAccountId, onApply, onSync, onRefresh, emptyState, legacySyncStatus }: Props) {
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const allInput = useRef<HTMLInputElement>(null);
  const restoreTriggerFocus = useRef(false);
  const savingFocus = useRef<HTMLElement | null>(null);
  const panelId = useId();
  const all = ids.length === accounts.length && accounts.every(account => ids.includes(account.id));
  const activeAccounts = accounts.filter(a => a.enabled !== false && a.status === "connected");
  const label = selectedIds.length === 0
    ? ((interfaceLocale === "ja" ? "すべてのアカウント" : zh ? "全部邮箱" : "All accounts"))
    : selectedIds.length === 1
      ? accounts.find(account => account.id === selectedIds[0])?.email ?? ((interfaceLocale === "ja" ? "選択したアカウント" : zh ? "所选邮箱" : "Selected account"))
      : (interfaceLocale === "ja" ? `${selectedIds.length} アカウント` : zh ? `${selectedIds.length} 个邮箱` : `${selectedIds.length} accounts`);

  useEffect(() => {
    if (!onRefresh) return;
    const abort = new AbortController();
    const wake = () => {
      if (!document.hidden) void onRefresh(abort.signal);
    };
    const stopPolling = startBackoffPolling(60000, wake);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      abort.abort();
      stopPolling();
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [onRefresh]);

  useEffect(() => {
    if (allInput.current) allInput.current.indeterminate = !all && ids.length > 0;
  }, [all, ids.length, open]);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!busy && !syncing && !root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open, busy, syncing]);
  useEffect(() => {
    if (open) allInput.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open && !busy && restoreTriggerFocus.current) {
      restoreTriggerFocus.current = false;
      trigger.current?.focus();
    }
  }, [open, busy]);

  useEffect(() => {
    if (busy || !savingFocus.current) return;
    const element = savingFocus.current;
    savingFocus.current = null;
    if (root.current?.contains(element) && (document.activeElement === document.body || document.activeElement === element)) {
      if (element instanceof HTMLButtonElement && element.disabled) allInput.current?.focus();
      else element.focus();
    }
  }, [busy]);

  function show() {
    setIds(selectedIds.length ? [...selectedIds] : accounts.map(account => account.id));
    setError(null);
    setOpen(true);
  }
  function close() { restoreTriggerFocus.current = true; setOpen(false); }
  async function apply(nextIds: string[]) {
    if (busy || syncing) return;
    if (!nextIds.length) {
      setError((ja ? "アカウントを1つ以上選択してください。" : zh ? "请至少选择一个邮箱。" : "Select at least one account."));
      return;
    }
    const previousIds = ids;
    const nextAll = nextIds.length === accounts.length && accounts.every(account => nextIds.includes(account.id));
    setIds(nextIds);
    savingFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true);
    setError(null);
    try { await onApply(nextAll ? [] : nextIds, primaryAccountId); }
    catch (failure) {
      setIds(previousIds);
      setError(failure instanceof Error ? failure.message : ((ja ? "保存できませんでした。もう一度お試しください。" : zh ? "无法保存，请重试。" : "Unable to save. Try again.")));
    }
    finally { setBusy(false); }
  }

  async function handleSync() {
    if (!onSync || syncing || busy) return;
    setSyncing(true);
    setError(null);
    try {
      await onSync();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : ((ja ? "同期に失敗しました。もう一度お試しください。" : zh ? "同步失败，请重试。" : "Sync failed. Try again.")));
    } finally {
      setSyncing(false);
    }
  }

  return <div className={`om-mail-account-picker ${styles.root}`} ref={root} onKeyDown={event => {
    if (event.key === "Escape" && open && !busy && !syncing) { event.preventDefault(); close(); }
  }}>
    <button type="button" ref={trigger} className={`om-button ${styles.trigger}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={panelId}
      title={label} onClick={() => open ? close() : show()} disabled={busy}>
      {syncing ? <RefreshCw size={15} className={styles.spinning} aria-hidden="true" /> : <Mail size={16} aria-hidden="true" />}
      <span className={styles.label}>{label}</span>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {open ? <section id={panelId} role="dialog" aria-busy={busy || syncing} aria-label={(interfaceLocale === "ja" ? "メールアカウントの絞り込み" : zh ? "邮箱筛选" : "Filter email accounts")} className={styles.panel}>
      <h3>{(interfaceLocale === "ja" ? "メールを表示するアカウント" : zh ? "显示哪些邮箱" : "Show mail from")}</h3>
      <p className={styles.hint}>{interfaceLocale === "ja" ? "複数選択するか、「のみ」を選んでください。" : zh ? "勾选多个邮箱，或点击“仅此邮箱”。" : "Select several accounts, or choose Only."}</p>
      <label className={styles.all}>
        <input ref={allInput} type="checkbox" checked={all} disabled={busy || syncing || !accounts.length} onChange={() => { if (!all) void apply(accounts.map(account => account.id)); }} />
        <span>{(interfaceLocale === "ja" ? "すべてのアカウント" : zh ? "全部邮箱" : "All accounts")}</span>
      </label>
      <div className={styles.accounts}>
        {accounts.map(account => <div key={account.id} className={`${styles.row} ${!all && ids.includes(account.id) ? styles.selected : ""}`}>
          <label className={styles.account}>
            <input type="checkbox" disabled={busy || syncing} checked={ids.includes(account.id)} onChange={() => void apply(ids.includes(account.id) ? ids.filter(id => id !== account.id) : [...ids, account.id])} />
            <span className={styles.address}>
              {account.email}
              <small className={account.last_error ? styles.statusError : undefined} title={account.last_error ?? undefined}>
                {mailProviderSetup(account.provider, zh).name}
                {getAccountStatusText(account, interfaceLocale, zh)}
              </small>
              {primaryAccountId === account.id ? <span className={styles.badge}>{interfaceLocale === "ja" ? "既定" : zh ? "主邮箱" : "Primary"}</span> : null}
            </span>
          </label>
          <button type="button" className={`om-button ${styles.only}`} disabled={busy || syncing || (ids.length === 1 && ids[0] === account.id)}
            aria-label={interfaceLocale === "ja" ? `${account.email} のみ表示` : zh ? `仅显示 ${account.email}` : `Show only ${account.email}`}
            onClick={() => void apply([account.id])}>{interfaceLocale === "ja" ? "のみ" : zh ? "仅此邮箱" : "Only"}</button>
        </div>)}
      </div>
      {!accounts.length ? emptyState ?? <p>{(interfaceLocale === "ja" ? "設定でメールアカウントを追加" : zh ? "请先在设置中连接邮箱。" : "Connect an email account in Settings.")}</p> : null}
      {legacySyncStatus}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <footer className={styles.footer}>
        {/* Leave the client-routed workspace through a full settings navigation. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Full navigation intentionally resets workspace route state. */}
        <a href="/settings/email" className={styles.manage}><Settings size={15} aria-hidden="true" />{(interfaceLocale === "ja" ? "アカウント管理" : zh ? "管理邮箱" : "Manage accounts")}</a>
        {onSync ? (
          <button
            type="button"
            className={`om-button om-button-secondary ${styles.syncButton}`}
            disabled={busy || syncing || !activeAccounts.length}
            onClick={() => void handleSync()}
          >
            <RefreshCw size={13} className={syncing ? styles.spinning : undefined} aria-hidden="true" />
            <span>{syncing ? (zh ? "正在同步…" : interfaceLocale === "ja" ? "同期中…" : "Syncing…") : (zh ? "立即同步" : interfaceLocale === "ja" ? "今すぐ同期" : "Sync now")}</span>
          </button>
        ) : null}
      </footer>
    </section> : null}
  </div>;
}
